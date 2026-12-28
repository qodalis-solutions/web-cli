import { createCliToken, ICliExecutionContext } from '@qodalis/cli-core';

/**
 * Shell-style script runner shared by `sh <file>` / `source` (files plugin)
 * and `./script.sh` (the executor).
 *
 * Supported (a POSIX sh subset):
 *   - one command per line or several separated by `;` (pipes, `&&`, `||`
 *     and redirects are left to the executor)
 *   - `# comments`, blank lines, `\` line continuation
 *   - `set -e` (default) / `set +e`, `VAR=value` (script-scoped), `exit [n]`
 *   - `if cmd; then ...; elif cmd; then ...; else ...; fi`
 *   - `for NAME in words...; do ...; done` (words after `$VAR` and wildcard
 *     expansion; NAME is set for this terminal)
 *   - `while cmd; do ...; done`, `until cmd; do ...; done`
 *   - `break [n]`, `continue [n]`, `! cmd` (negated status)
 *
 * Every simple command runs through the executor; its status is
 * `context.process.exitCode` (0 or undefined = success).
 */

/** Service token under which the engine provides the runner (for plugins). */
export const ICliScriptRunner_TOKEN =
    createCliToken<ICliScriptRunner>('cli-script-runner');

export interface ICliScriptRunOptions {
    /** Prefix for error messages (`sh: line 4: ...`). Default `sh`. */
    name?: string;
    /** Runs one command line. Default `context.executor.executeCommand`. */
    executeCommand?: (command: string, context: ICliExecutionContext) => Promise<void>;
    /** Loop iterations allowed before a `while`/`until` is stopped. Default 10000. */
    maxLoopIterations?: number;
    /** Stop at the first failing command (`set -e`). Default true; false for typed lines. */
    stopOnError?: boolean;
}

export interface ICliScriptRunner {
    /** Run script `content`; resolves to its exit status. */
    run(content: string, context: ICliExecutionContext, options?: ICliScriptRunOptions): Promise<number>;
}

/** How the interpreter's code loads (replaceable in tests). */
export const scriptInterpreterLoader = {
    load: () => import('./cli-script-interpreter'),
};

/** The runner as a service value. */
export const cliScriptRunner: ICliScriptRunner = {
    run: (content, context, options) => runScript(content, context, options),
};

/**
 * Run script content with shell control flow. Resolves to the exit status
 * (also set as the context's process exit code). The interpreter loads on the
 * first script: a plain command line never needs it.
 */
export async function runScript(
    content: string,
    context: ICliExecutionContext,
    options: ICliScriptRunOptions = {},
): Promise<number> {
    let run: typeof import('./cli-script-interpreter').runScript;
    try {
        ({ runScript: run } = await scriptInterpreterLoader.load());
    } catch (e) {
        const message = context.translator.t(
            'cli.run.script_runner_load_failed',
            'Could not load the script runner. Check the connection and try again.',
        );
        context.logger?.warn?.('Loading the script runner failed:', e);
        context.writer.writeError(message);
        context.process.exit(1, { silent: true });
        return 1;
    }
    return run(content, context, options);
}

/** Split a line into words, removing quotes (empty quoted words are kept). */
export function splitWords(text: string): string[] {
    const words: string[] = [];
    let current = '';
    let inWord = false;
    let quote: '"' | "'" | null = null;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
            if (ch === quote) {
                quote = null;
            } else if (ch === '\\' && quote === '"' && i + 1 < text.length && /["\\$`]/.test(text[i + 1])) {
                current += text[++i];
            } else {
                current += ch;
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            inWord = true;
            continue;
        }
        if (ch === '\\' && i + 1 < text.length) {
            current += text[++i];
            inWord = true;
            continue;
        }
        if (/\s/.test(ch)) {
            if (inWord) words.push(current);
            current = '';
            inWord = false;
            continue;
        }
        current += ch;
        inWord = true;
    }
    if (inWord) words.push(current);
    return words;
}
