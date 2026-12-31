import { CliProcessCommand, ICliExecutionContext } from '@qodalis/cli-core';

type Run = (command: CliProcessCommand, context: ICliExecutionContext) => Promise<void>;
type Describe = (context: ICliExecutionContext) => void;
type LoadBody = (context: ICliExecutionContext) => Promise<unknown>;

/**
 * Loader of the lazy body of an eager command (the way `help` loads its renderer), shared by the commands of one chunk.
 * `chunks.body` is read at every load (specs replace it); the body is cached until it is replaced. A chunk that cannot
 * load ends the command with an error line and exit code 1, Ctrl+C drops it silently (both give `undefined`, nothing cached).
 */
export function lazyBody<T extends object>(chunks: { body: () => Promise<T> }, what: string) {
    let loaded: { from: () => Promise<T>; body: T } | undefined;
    const current = () => (loaded?.from === chunks.body ? loaded.body : undefined);
    /** `quiet`: a failure is not reported (the caller falls back). */
    const get = async (context: ICliExecutionContext, quiet = false): Promise<T | undefined> => {
        const cached = current();
        if (cached) return cached;
        const from = chunks.body;
        try {
            const body = await from();
            if (context.signal?.aborted) return undefined;
            loaded = { from, body };
            return body;
        } catch (e) {
            if (!quiet && !context.signal?.aborted) {
                const message = e instanceof Error ? e.message : String(e);
                context.spinner?.hide();
                context.writer.writeError(`Could not load ${what}: ${message}. Run the command again.`);
                context.process.exit(1, { silent: true });
            }
            return undefined;
        }
    };
    return {
        get,
        /** For `processCommand`: runs `key` of the body. */
        run: (key: keyof T): Run => async (command, context) => {
            await ((await get(context)) as any)?.[key](command, context);
        },
        /** For `writeDescription` (sync by contract): written at once when the body is loaded (`help` loads it first, see `loadBody`). */
        describe: (key: keyof T): Describe => (context) => {
            const body = current();
            if (body) (body as any)[key](context);
        },
        /** For help: loads the body without reporting a failure; `undefined` when it could not load. */
        loadBody: ((context) => get(context, true)) as LoadBody,
    };
}
