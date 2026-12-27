import { createCliToken } from '../models/services';

/** What a path is. */
export type CliFileKind = 'file' | 'directory';

/** Why a file operation failed. */
export type CliFileSystemErrorCode =
    | 'not_found'
    | 'exists'
    | 'not_a_directory'
    | 'is_a_directory'
    | 'permission'
    | 'unsupported';

/**
 * The one error file systems throw (so callers do not parse messages). It carries a brand property, so it is
 * recognised with {@link isCliFileSystemError} even when it comes from another bundle's copy of core (a plugin's IIFE
 * bundle includes its own), where `instanceof` fails.
 */
export class CliFileSystemError extends Error {
    /** The brand {@link isCliFileSystemError} looks for. */
    readonly cliFileSystemError = true as const;

    constructor(
        public readonly code: CliFileSystemErrorCode,
        public readonly path: string,
        message?: string,
    ) {
        super(message ?? `${path}: ${CLI_FILE_ERROR_TEXT[code]}`);
        this.name = 'CliFileSystemError';
    }
}

const CLI_FILE_ERROR_TEXT: Record<CliFileSystemErrorCode, string> = {
    not_found: 'No such file or directory',
    exists: 'File exists',
    not_a_directory: 'Not a directory',
    is_a_directory: 'Is a directory',
    permission: 'Permission denied',
    unsupported: 'Not supported',
};

/**
 * Whether `error` is a {@link CliFileSystemError} (optionally with that code). Checks the brand and a known code, not
 * `instanceof`: the error may have been created by another copy of core.
 */
export function isCliFileSystemError(error: unknown, code?: CliFileSystemErrorCode): error is CliFileSystemError {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { cliFileSystemError?: unknown; code?: unknown };
    if (candidate.cliFileSystemError !== true) return false;
    if (typeof candidate.code !== 'string' || !(candidate.code in CLI_FILE_ERROR_TEXT)) return false;
    return code === undefined || candidate.code === code;
}

/** What a path is, how big (bytes) and when it last changed (ms since the epoch). */
export interface CliFileStat {
    kind: CliFileKind;
    size: number;
    modified: number;
}

/** One entry of a directory listing. */
export interface CliFileEntry extends CliFileStat {
    name: string;
}

/** How a write treats a file that is already there. */
export interface CliFileWriteOptions {
    /**
     * - `overwrite` (default): create the file or replace its content;
     * - `create`: fail with `exists` when the path is there;
     * - `append`: add to the end (creates the file when missing).
     */
    mode?: 'overwrite' | 'create' | 'append';
}

/**
 * The virtual file system commands read and write files through, whatever provides it (the files plugin, the
 * desktop app, a test double). Paths are absolute or relative to {@link cwd}. Every method rejects with a
 * {@link CliFileSystemError} whose `path` is the path as the caller gave it.
 *
 * - Paths: `~` and `~/x` are the home directory ({@link home}); the empty path is the current directory; `..` above
 *   the root stays at the root; a trailing slash is ignored.
 * - Content is UTF-8 text. A file system that cannot store arbitrary bytes (the files plugin's stores text) refuses
 *   `writeBytes` of content that is not valid UTF-8 with `unsupported`; one that can, round-trips them.
 * - `list` of a file is `not_a_directory`; `writeText` with `append` needs the parent like any write.
 *
 * - `writeText`/`writeBytes` need the parent directory (`not_found` / `not_a_directory` otherwise) and fail with
 *   `is_a_directory` on a directory.
 * - `mkdir` without `recursive` needs the parent and fails with `exists` when the path is there; with `recursive` an
 *   existing directory is not an error (a file in the way is `not_a_directory`).
 * - `remove` of a non-empty directory needs `recursive` (else `is_a_directory`); the root cannot be removed (`permission`).
 * - `rename` fails with `not_found` (source or destination parent) or `exists` (destination there); a directory
 *   cannot move into itself (`permission`).
 */
export interface ICliFileSystem {
    /** The current directory (absolute). */
    cwd(): string;
    /** The home directory (absolute): what `~` stands for. */
    home(): string;
    /** The absolute, normalised path of `path` (`.`, `..` and repeated slashes resolved; relative to {@link cwd}; `~` is {@link home}). */
    resolve(path: string): string;

    readText(path: string): Promise<string>;
    readBytes(path: string): Promise<Uint8Array>;
    writeText(path: string, text: string, options?: CliFileWriteOptions): Promise<void>;
    writeBytes(path: string, bytes: Uint8Array, options?: CliFileWriteOptions): Promise<void>;

    exists(path: string): Promise<boolean>;
    /** Rejects with `not_found` when there is nothing at `path`. */
    stat(path: string): Promise<CliFileStat>;
    list(path: string): Promise<CliFileEntry[]>;

    mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
    remove(path: string, options?: { recursive?: boolean }): Promise<void>;
    rename(from: string, to: string): Promise<void>;

    /** Save to the backing storage, when it has one. */
    flush?(): Promise<void>;
}

/** The well-known service key of the file system: the files plugin (or any other provider) registers it. */
export const ICliFileSystem_TOKEN = createCliToken<ICliFileSystem>('cli-file-system');
