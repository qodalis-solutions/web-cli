import {
    CliFileEntry,
    CliFileStat,
    CliFileSystemError,
    CliFileSystemErrorCode,
    CliFileWriteOptions,
    ICliFileSystem,
    isCliAccessDeniedError,
    isCliFileSystemError,
} from '@qodalis/cli-core';
import { ICliFileSystem_TOKEN, CliProvider } from '@qodalis/cli-core';
import { IFileNode, IFileSystemService, IFileSystemService_TOKEN } from '../interfaces';

const encoder = new TextEncoder();

/**
 * The files plugin's virtual file system seen through core's {@link ICliFileSystem} contract (promise-based, with
 * typed errors), registered under `ICliFileSystem_TOKEN` so any plugin can use files without depending on this one.
 */
export class FilesCliFileSystem implements ICliFileSystem {
    constructor(private readonly fs: IFileSystemService) {}

    cwd(): string {
        return this.fs.getCurrentDirectory();
    }

    home(): string {
        return this.fs.getHomePath();
    }

    resolve(path: string): string {
        // The contract: the empty path is the current directory (the service's own `resolvePath('')` is the home)
        return path === '' ? this.cwd() : this.fs.resolvePath(path);
    }

    async readText(path: string): Promise<string> {
        return this.guard(path, () => this.fileNode(this.resolve(path), path).content ?? '');
    }

    async readBytes(path: string): Promise<Uint8Array> {
        return encoder.encode(await this.readText(path));
    }

    async writeText(path: string, text: string, options?: CliFileWriteOptions): Promise<void> {
        this.guard(path, () => {
            const resolved = this.resolve(path);
            const mode = options?.mode ?? 'overwrite';
            const existing = this.fs.getNode(resolved);
            if (existing?.type === 'directory') throw new CliFileSystemError('is_a_directory', path);
            if (existing && mode === 'create') throw new CliFileSystemError('exists', path);
            if (!existing) {
                const parent = this.fs.getNode(parentOf(resolved));
                if (!parent) throw new CliFileSystemError('not_found', path);
                if (parent.type !== 'directory') throw new CliFileSystemError('not_a_directory', path);
            }
            this.fs.writeFile(resolved, text, mode === 'append');
        });
    }

    async writeBytes(path: string, bytes: Uint8Array, options?: CliFileWriteOptions): Promise<void> {
        let text: string;
        try {
            text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        } catch {
            // The virtual file system stores text
            throw new CliFileSystemError('unsupported', path, `${path}: binary content is not supported`);
        }
        await this.writeText(path, text, options);
    }

    async exists(path: string): Promise<boolean> {
        return this.guard(path, () => this.fs.exists(this.resolve(path)));
    }

    async stat(path: string): Promise<CliFileStat> {
        return this.guard(path, () => statOf(this.node(this.resolve(path), path)));
    }

    async list(path: string): Promise<CliFileEntry[]> {
        return this.guard(path, () => {
            const resolved = this.resolve(path);
            const node = this.node(resolved, path);
            if (node.type !== 'directory') throw new CliFileSystemError('not_a_directory', path);
            return this.fs.listDirectory(resolved).map((child) => ({ name: child.name, ...statOf(child) }));
        });
    }

    async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
        this.guard(path, () => {
            const resolved = this.resolve(path);
            const recursive = options?.recursive === true;
            const existing = this.fs.getNode(resolved);
            if (existing) {
                if (recursive && existing.type === 'directory') return;
                throw new CliFileSystemError(recursive ? 'not_a_directory' : 'exists', path);
            }
            if (recursive) {
                // A file on the way is not a directory
                const parts = resolved.split('/').filter(Boolean);
                let current = '';
                for (const part of parts) {
                    current += `/${part}`;
                    const node = this.fs.getNode(current);
                    if (node && node.type !== 'directory') throw new CliFileSystemError('not_a_directory', path);
                    if (!node) break;
                }
            } else {
                const parent = this.fs.getNode(parentOf(resolved));
                if (!parent) throw new CliFileSystemError('not_found', path);
                if (parent.type !== 'directory') throw new CliFileSystemError('not_a_directory', path);
            }
            this.fs.createDirectory(resolved, recursive);
        });
    }

    async remove(path: string, options?: { recursive?: boolean }): Promise<void> {
        this.guard(path, () => {
            const resolved = this.resolve(path);
            if (resolved === '/') throw new CliFileSystemError('permission', path);
            const node = this.node(resolved, path);
            if (node.type === 'directory' && (node.children?.length ?? 0) > 0 && !options?.recursive) {
                throw new CliFileSystemError('is_a_directory', path);
            }
            this.fs.remove(resolved, true);
        });
    }

    async rename(from: string, to: string): Promise<void> {
        this.guard(from, () => {
            const source = this.resolve(from);
            const target = this.resolve(to);
            if (source === '/') throw new CliFileSystemError('permission', from);
            this.node(source, from);
            if (target === source) return;
            if (target.startsWith(source + '/')) throw new CliFileSystemError('permission', to);
            if (this.fs.getNode(target)) throw new CliFileSystemError('exists', to);
            const parent = this.fs.getNode(parentOf(target));
            if (!parent) throw new CliFileSystemError('not_found', to);
            if (parent.type !== 'directory') throw new CliFileSystemError('not_a_directory', to);
            this.fs.move(source, target);
        });
    }

    async flush(): Promise<void> {
        await this.fs.persist();
    }

    private node(resolved: string, display: string): IFileNode {
        const node = this.fs.getNode(resolved);
        if (!node) throw new CliFileSystemError('not_found', display);
        return node;
    }

    private fileNode(resolved: string, display: string): IFileNode {
        const node = this.node(resolved, display);
        if (node.type === 'directory') throw new CliFileSystemError('is_a_directory', display);
        return node;
    }

    /** Runs `operation`, turning what the service throws into a {@link CliFileSystemError}. */
    private guard<T>(path: string, operation: () => T): T {
        try {
            return operation();
        } catch (error) {
            throw toFileSystemError(error, path);
        }
    }
}

function parentOf(resolved: string): string {
    return resolved.slice(0, resolved.lastIndexOf('/')) || '/';
}

function statOf(node: IFileNode): CliFileStat {
    return {
        kind: node.type === 'directory' ? 'directory' : 'file',
        size: node.type === 'directory' ? 0 : node.size ?? encoder.encode(node.content ?? '').length,
        modified: node.modifiedAt,
    };
}

function toFileSystemError(error: unknown, path: string): CliFileSystemError {
    if (isCliFileSystemError(error)) return error;
    if (isCliAccessDeniedError(error)) return new CliFileSystemError('permission', path, String((error as Error).message));
    const message = error instanceof Error ? error.message : String(error);
    const code: CliFileSystemErrorCode = /No such file or directory/i.test(message)
        ? 'not_found'
        : /File exists/i.test(message)
          ? 'exists'
          : /Not a directory/i.test(message)
            ? 'not_a_directory'
            : /Is a directory/i.test(message)
              ? 'is_a_directory'
              : /Permission denied/i.test(message)
                ? 'permission'
                : 'unsupported';
    return new CliFileSystemError(code, path, message);
}

/** The service registration the files module uses: core's file-system key over the plugin's own service. */
export const cliFileSystemProvider: CliProvider = {
    provide: ICliFileSystem_TOKEN,
    useFactory: (fs: IFileSystemService) => new FilesCliFileSystem(fs),
    deps: [IFileSystemService_TOKEN],
};
