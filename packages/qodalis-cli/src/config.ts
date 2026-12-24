import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { QdError } from './errors';

export const DEFAULT_REGISTRY = 'https://plugins.qodalis.com';
export const CONFIG_FILE_NAME = '.qodalisrc';
export const MASK = '********';

export interface SavedToken {
    token: string;
    /** The account the token was saved for, shown by `whoami`/`config ls`. */
    user?: string;
}

/** The content of `~/.qodalisrc`. */
export interface ConfigData {
    registry?: string;
    /** Saved tokens keyed by normalised registry URL. */
    tokens?: Record<string, SavedToken>;
}

/** The keys `config get/set` accept (tokens are only written by `login`). */
export const CONFIG_KEYS = ['registry'] as const;

/** The hosts a plain http registry may use. */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** `https://Plugins.qodalis.com/` -> `https://plugins.qodalis.com`; throws EUSAGE for anything but an https URL (http only for localhost, 127.0.0.1 and ::1). */
export function normalizeRegistry(value: string): string {
    let url: URL;
    try {
        url = new URL(value.trim());
    } catch {
        throw new QdError('EUSAGE', `"${value}" is not a URL`, { hint: 'The registry must be an http(s) URL such as https://plugins.qodalis.com' });
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new QdError('EUSAGE', `"${value}" is not an http(s) URL`, { hint: 'The registry must be an http(s) URL such as https://plugins.qodalis.com' });
    }
    if (url.protocol === 'http:' && !LOOPBACK_HOSTS.includes(url.hostname)) {
        throw new QdError('EUSAGE', `"${value}" is a plain http registry: tokens would travel unencrypted`, {
            hint: 'Use an https:// registry. Plain http is only accepted for localhost, 127.0.0.1 and ::1 (local development)',
        });
    }
    return (url.origin + url.pathname).replace(/\/+$/, '');
}

/** Reads and writes `~/.qodalisrc` (JSON, mode 0600). */
export class ConfigStore {
    readonly file: string;

    constructor(homedir: string) {
        this.file = path.join(homedir, CONFIG_FILE_NAME);
    }

    read(): ConfigData {
        let text: string;
        try {
            text = fs.readFileSync(this.file, 'utf-8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
            throw new QdError('ECONFIG', `cannot read ${this.file}: ${(error as Error).message}`);
        }
        if (!text.trim()) return {};
        try {
            const data = JSON.parse(text);
            if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
            return data as ConfigData;
        } catch (error) {
            throw new QdError('ECONFIG', `${this.file} is not valid JSON (${(error as Error).message})`, {
                hint: `Fix or delete ${this.file}`,
            });
        }
    }

    /**
     * Writes the file atomically: a temp file (mode 0600) in the same folder, then a rename over the target. A symlink at the
     * target is replaced, never written through; a failed write leaves the old file and no temp file.
     */
    write(data: ConfigData): void {
        const temp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        try {
            fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
            fs.chmodSync(temp, 0o600);
            fs.renameSync(temp, this.file);
        } catch (error) {
            fs.rmSync(temp, { force: true });
            throw new QdError('ECONFIG', `cannot write ${this.file}: ${(error as Error).message}`);
        }
    }

    update(change: (data: ConfigData) => void): void {
        const data = this.read();
        change(data);
        this.write(data);
    }

    getRegistry(): string | undefined {
        const value = this.read().registry;
        return value ? normalizeRegistry(value) : undefined;
    }

    setRegistry(value: string): string {
        const registry = normalizeRegistry(value);
        this.update((data) => {
            data.registry = registry;
        });
        return registry;
    }

    /** The token saved for a registry, or undefined. */
    loadToken(registry: string): SavedToken | undefined {
        const saved = this.read().tokens?.[normalizeRegistry(registry)];
        return saved && typeof saved.token === 'string' && saved.token ? saved : undefined;
    }

    saveToken(registry: string, token: string, user?: string): void {
        this.update((data) => {
            data.tokens = { ...data.tokens, [normalizeRegistry(registry)]: user ? { token, user } : { token } };
        });
    }

    /** Returns true when a token was removed. */
    removeToken(registry: string): boolean {
        let removed = false;
        this.update((data) => {
            const key = normalizeRegistry(registry);
            if (data.tokens && key in data.tokens) {
                delete data.tokens[key];
                removed = true;
                if (Object.keys(data.tokens).length === 0) delete data.tokens;
            }
        });
        return removed;
    }

    /** The content with every token replaced by a mask: safe to print. */
    masked(): ConfigData {
        const data = this.read();
        if (!data.tokens) return data;
        const tokens: Record<string, SavedToken> = {};
        for (const [registry, saved] of Object.entries(data.tokens)) {
            tokens[registry] = { ...saved, token: MASK };
        }
        return { ...data, tokens };
    }
}
