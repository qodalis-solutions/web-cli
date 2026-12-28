import { ICliExecutionContext } from '@qodalis/cli-core';

/** Where the brace and wildcard expansion loads from (replaceable for specs). */
export const globChunks = {
    expander: () => import('./cli-glob-expander'),
};

/** Characters that start an expansion; a command without them is returned as typed and loads nothing. */
const EXPANSION_CHARS = /[*?[{]/;

/**
 * Brace and wildcard expansion (`file.{ts,js}`, `rm *.txt`). The code loads on the first command that has such a
 * character. When it cannot load, the command ends with an error and exit code 1 and `undefined` is returned; after
 * Ctrl+C (`context.signal`) `undefined` is returned silently.
 */
export async function expandBracesAndGlobs(
    command: string,
    context: ICliExecutionContext,
): Promise<string | undefined> {
    // A lone `[` or `]` word is the test command's own bracket, not a pattern
    if (!EXPANSION_CHARS.test(command.replace(/(^|\s)[[\]](?=\s|$)/g, '$1'))) return command;
    try {
        const { expandBraces, expandGlobs } = await globChunks.expander();
        if (context.signal?.aborted) return undefined;
        return expandGlobs(expandBraces(command), context);
    } catch (e) {
        if (!context.signal?.aborted) {
            const message = e instanceof Error ? e.message : String(e);
            context.writer.writeError(`Could not load the wildcard expansion: ${message}. Run the command again.`);
            context.process.exit(1, { silent: true });
        }
        return undefined;
    }
}
