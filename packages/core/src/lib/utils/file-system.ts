import type { ICliExecutionContext } from '../interfaces/execution-context';
import { ICliFileSystem_TOKEN, ICliFileSystem } from '../interfaces/file-system';

/**
 * The file system registered for this CLI (see {@link ICliFileSystem_TOKEN}), or `undefined` when no plugin provides
 * one. A command run through `run()` sees the same one: it resolves from the shared services.
 */
export function getFileSystem(context: Pick<ICliExecutionContext, 'services'>): ICliFileSystem | undefined {
    return context.services?.get(ICliFileSystem_TOKEN);
}

/**
 * The file system, or an error that tells the person to add the files plugin (translatable:
 * `cli.files.required`).
 */
export function requireFileSystem(context: Pick<ICliExecutionContext, 'services' | 'translator'>): ICliFileSystem {
    const fs = getFileSystem(context);
    if (fs) return fs;
    const message = context.translator
        ? context.translator.t(
              'cli.files.required',
              'This needs a file system: add the files plugin (@qodalis/cli-files).',
          )
        : 'This needs a file system: add the files plugin (@qodalis/cli-files).';
    throw new Error(message);
}

/**
 * Splits `path` into its parts and removes `.`/`..`/empty ones, relative to `cwd` when it is not absolute. `~` and
 * `~/x` are relative to `home` (default: the root); `..` above the root stays at the root.
 */
export function normalizePath(path: string, cwd = '/', home = '/'): string {
    const parts: string[] = [];
    if (path === '~' || path.startsWith('~/')) path = `${home}/${path.slice(1)}`;
    const absolute = path.startsWith('/');
    for (const part of (absolute ? path : `${cwd}/${path}`).split('/')) {
        if (part === '' || part === '.') continue;
        if (part === '..') parts.pop();
        else parts.push(part);
    }
    return '/' + parts.join('/');
}
