import { ICliExecutionContext } from '@qodalis/cli-core';

/**
 * Where the package's lazy chunks load from, for every boundary inside it
 * (the commands load through `lazyCommands`, not here):
 * - `live`: the v2 renderer (pulls `blocks`, `table`, `cells`), on the first block that needs it
 * - `pager`: the table pager, when an interactive table waits for it
 * - `shell`: the shell session, when a server asks for an interactive session
 * Replaceable for specs.
 */
export const lazyChunks = {
    live: () => import('./output/live'),
    pager: () => import('./output/pager'),
    shell: () => import('./shell-session'),
};

/**
 * A chunk could not be loaded (offline, a deploy replaced it): say so for
 * this command, hide the spinner and end it with exit code 1. The terminal
 * stays usable and the next command loads the chunk again.
 */
export function reportChunkFailure(context: ICliExecutionContext, what: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    context.spinner?.hide();
    context.writer.writeError(`Could not load the ${what}: ${message}. Run the command again.`);
    context.process.exit(1, { silent: true });
}

/**
 * Loads a chunk; on failure reports it ({@link reportChunkFailure}) and
 * resolves `undefined`. A command that was aborted meanwhile (Ctrl+C) reports
 * nothing, and a chunk that arrives after the abort is dropped (`undefined`):
 * the caller does nothing further, so nothing is drawn over the next prompt.
 */
export async function loadChunk<T>(
    context: ICliExecutionContext,
    what: string,
    load: () => Promise<T>,
): Promise<T | undefined> {
    try {
        const loaded = await load();
        return context.signal?.aborted ? undefined : loaded;
    } catch (e) {
        if (!context.signal?.aborted) reportChunkFailure(context, what, e);
        return undefined;
    }
}
