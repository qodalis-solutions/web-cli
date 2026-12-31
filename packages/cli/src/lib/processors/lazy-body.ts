import { ICliExecutionContext } from '@qodalis/cli-core';

/**
 * Loader of the lazy body of an eager command (the way `help` loads its renderer): cached once loaded; a chunk that cannot
 * load ends the command with an error line and exit code 1, Ctrl+C drops it silently (both give `undefined`).
 */
export function lazyBody<T>(load: () => Promise<T>, what: string) {
    let loaded: T | undefined;
    return {
        /** The body when it is already loaded. */
        peek: (): T | undefined => loaded,
        async get(context: ICliExecutionContext): Promise<T | undefined> {
            if (loaded) return loaded;
            try {
                const body = await load();
                if (context.signal?.aborted) return undefined;
                return (loaded = body);
            } catch (e) {
                if (!context.signal?.aborted) {
                    const message = e instanceof Error ? e.message : String(e);
                    context.spinner?.hide();
                    context.writer.writeError(`Could not load ${what}: ${message}. Run the command again.`);
                    context.process.exit(1, { silent: true });
                }
                return undefined;
            }
        },
    };
}
