import {
    CliFileEntry,
    CliFileStat,
    CliFileSystemError,
    CliFileWriteOptions,
    ICliFileSystem,
    isCliFileSystemError,
} from '../interfaces/file-system';
import { normalizePath } from './file-system';

interface MemNode {
    kind: 'file' | 'directory';
    bytes: Uint8Array;
    children: Map<string, MemNode>;
    modified: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * A file system in memory, for tests and hosts without the files plugin. Obeys the {@link ICliFileSystem}
 * contract; `files` seeds it (`{ '/a/b.txt': 'text' }`, directories are created as needed).
 */
export class CliMemoryFileSystem implements ICliFileSystem {
    private readonly root: MemNode = directory();
    private dir = '/';
    private readonly homeDir: string;

    constructor(files: Record<string, string | Uint8Array> = {}, cwd = '/', home = '/') {
        this.homeDir = normalizePath(home);
        for (const [path, content] of Object.entries(files)) {
            const resolved = normalizePath(path);
            this.mkdirSync(resolved.slice(0, resolved.lastIndexOf('/')) || '/', true);
            this.putNode(resolved, typeof content === 'string' ? encoder.encode(content) : content, 'overwrite');
        }
        this.dir = normalizePath(cwd);
    }

    /** Create or replace a file at once, with its parent directories (a test helper; not part of the contract). */
    put(path: string, content: string | Uint8Array): void {
        const resolved = this.resolve(path);
        this.mkdirSync(this.split(resolved).parent, true);
        this.putNode(resolved, typeof content === 'string' ? encoder.encode(content) : content, 'overwrite');
    }

    /** Every file as `path -> text` (a test helper). */
    snapshot(): Record<string, string> {
        const out: Record<string, string> = {};
        const walk = (node: MemNode, path: string): void => {
            for (const [name, child] of node.children) {
                const childPath = `${path === '/' ? '' : path}/${name}`;
                if (child.kind === 'file') out[childPath] = decoder.decode(child.bytes);
                else walk(child, childPath);
            }
        };
        walk(this.root, '/');
        return out;
    }

    /** Change the current directory (a test helper; not part of the contract). */
    chdir(path: string): void {
        const resolved = this.resolve(path);
        this.need(resolved, 'directory');
        this.dir = resolved;
    }

    cwd(): string {
        return this.dir;
    }

    home(): string {
        return this.homeDir;
    }

    resolve(path: string): string {
        return normalizePath(path, this.dir, this.homeDir);
    }

    /** Runs `operation`; an error it throws carries the path as the caller gave it, not the resolved one. */
    private given<T>(path: string, operation: () => T): T {
        try {
            return operation();
        } catch (error) {
            if (isCliFileSystemError(error)) throw new CliFileSystemError(error.code, path);
            throw error;
        }
    }

    async readText(path: string): Promise<string> {
        return this.given(path, () => decoder.decode(this.file(path).bytes));
    }

    async readBytes(path: string): Promise<Uint8Array> {
        return this.given(path, () => this.file(path).bytes.slice());
    }

    async writeText(path: string, text: string, options?: CliFileWriteOptions): Promise<void> {
        this.given(path, () => this.putNode(this.resolve(path), encoder.encode(text), options?.mode ?? 'overwrite'));
    }

    async writeBytes(path: string, bytes: Uint8Array, options?: CliFileWriteOptions): Promise<void> {
        this.given(path, () => this.putNode(this.resolve(path), bytes.slice(), options?.mode ?? 'overwrite'));
    }

    async exists(path: string): Promise<boolean> {
        return this.find(this.resolve(path)) !== undefined;
    }

    async stat(path: string): Promise<CliFileStat> {
        return this.given(path, () => statOf(this.need(this.resolve(path))));
    }

    async list(path: string): Promise<CliFileEntry[]> {
        return this.given(path, () => {
            const node = this.need(this.resolve(path), 'directory');
            return [...node.children.entries()].map(([name, child]) => ({ name, ...statOf(child) }));
        });
    }

    async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
        this.given(path, () => this.mkdirSync(this.resolve(path), options?.recursive === true));
    }

    async remove(path: string, options?: { recursive?: boolean }): Promise<void> {
        this.given(path, () => {
            const resolved = this.resolve(path);
            if (resolved === '/') throw new CliFileSystemError('permission', path);
            const node = this.need(resolved);
            if (node.kind === 'directory' && node.children.size > 0 && !options?.recursive) {
                throw new CliFileSystemError('is_a_directory', path);
            }
            const { parent, name } = this.split(resolved);
            const parentNode = this.need(parent, 'directory');
            parentNode.children.delete(name);
            parentNode.modified = Date.now();
        });
    }

    async rename(from: string, to: string): Promise<void> {
        const source = this.resolve(from);
        const target = this.resolve(to);
        if (source === '/') throw new CliFileSystemError('permission', from);
        const node = this.given(from, () => this.need(source));
        if (target === source) return;
        if (target.startsWith(source + '/')) throw new CliFileSystemError('permission', to);
        const { parent, name } = this.split(target);
        const targetParent = this.given(to, () => this.need(parent, 'directory'));
        if (targetParent.children.has(name)) throw new CliFileSystemError('exists', to);
        const old = this.split(source);
        const oldParent = this.need(old.parent, 'directory');
        oldParent.children.delete(old.name);
        oldParent.modified = Date.now();
        targetParent.children.set(name, node);
        targetParent.modified = Date.now();
    }

    async flush(): Promise<void> {
        return;
    }

    private find(resolved: string): MemNode | undefined {
        let node: MemNode | undefined = this.root;
        for (const part of resolved.split('/').filter(Boolean)) {
            if (node.kind !== 'directory') return undefined;
            node = node.children.get(part);
            if (!node) return undefined;
        }
        return node;
    }

    /** The node at `resolved`, or `not_found`; with `kind`, also `not_a_directory` / `is_a_directory`. */
    private need(resolved: string, kind?: 'file' | 'directory'): MemNode {
        const node = this.find(resolved);
        if (!node) throw new CliFileSystemError('not_found', resolved);
        if (kind === 'directory' && node.kind !== 'directory') throw new CliFileSystemError('not_a_directory', resolved);
        if (kind === 'file' && node.kind !== 'file') throw new CliFileSystemError('is_a_directory', resolved);
        return node;
    }

    private file(path: string): MemNode {
        return this.need(this.resolve(path), 'file');
    }

    private split(resolved: string): { parent: string; name: string } {
        const at = resolved.lastIndexOf('/');
        return { parent: resolved.slice(0, at) || '/', name: resolved.slice(at + 1) };
    }

    private putNode(resolved: string, bytes: Uint8Array, mode: 'overwrite' | 'create' | 'append'): void {
        if (resolved === '/') throw new CliFileSystemError('is_a_directory', resolved);
        const { parent, name } = this.split(resolved);
        const dir = this.need(parent, 'directory');
        const existing = dir.children.get(name);
        if (existing?.kind === 'directory') throw new CliFileSystemError('is_a_directory', resolved);
        if (existing && mode === 'create') throw new CliFileSystemError('exists', resolved);
        const content =
            existing && mode === 'append' ? concat(existing.bytes, bytes) : bytes;
        dir.children.set(name, { kind: 'file', bytes: content, children: new Map(), modified: Date.now() });
        dir.modified = Date.now();
    }

    private mkdirSync(resolved: string, recursive: boolean): void {
        if (resolved === '/') {
            if (recursive) return;
            throw new CliFileSystemError('exists', resolved);
        }
        const existing = this.find(resolved);
        if (existing) {
            if (recursive && existing.kind === 'directory') return;
            throw new CliFileSystemError(recursive ? 'not_a_directory' : 'exists', resolved);
        }
        const { parent, name } = this.split(resolved);
        if (recursive) this.mkdirSync(parent, true);
        const dir = this.need(parent, 'directory');
        dir.children.set(name, directory());
        dir.modified = Date.now();
    }
}

function directory(): MemNode {
    return { kind: 'directory', bytes: new Uint8Array(0), children: new Map(), modified: Date.now() };
}

function statOf(node: MemNode): CliFileStat {
    return { kind: node.kind, size: node.kind === 'file' ? node.bytes.length : 0, modified: node.modified };
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}
