import type { ICliExecutionContext } from '../interfaces/execution-context';

/**
 * The structured output convention of commands:
 *
 * - the option is `--json` (`CLI_JSON_OPTION`); `--output json` is accepted too;
 * - the command returns its data with `context.process.output(data)`, the one way a pipe, a script or `run()` reads it;
 * - in JSON mode it prints exactly one JSON line to stdout and nothing else (no colours, spinners, banners);
 * - success is exit code 0; a failure is `context.process.exit(code, { silent: true })` after printing and returning
 *   `{ success: false, error, errorCode }` the same way.
 */
export const CLI_JSON_OPTION = 'json';

/**
 * Whether the command was asked for JSON output (`--json`, or `--output json`). A command whose `--output` names a
 * file (not a format) passes `{ output: false }`, so only `--json` counts.
 */
export function isJsonOutput(args: Record<string, any> | undefined, options: { output?: boolean } = {}): boolean {
    if (!args) return false;
    if (args[CLI_JSON_OPTION] === true) return true;
    return options.output !== false && String(args['output'] ?? '').toLowerCase() === 'json';
}

/** JSON written as `\uXXXX`: the characters a terminal could act on (U+007F-U+009F, U+2028/9, bidi overrides). */
const TERMINAL_UNSAFE = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** JSON text that cannot move a terminal's cursor; the same JSON. (C0 controls are escaped by JSON itself.) */
export function escapeJsonForTerminal(text: string): string {
    return text.replace(TERMINAL_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * Returns `data` and prints it as one JSON line. `text` is the JSON text to print when the command passes a server's
 * answer through untouched (default: `JSON.stringify(data)`). With a non-zero `exitCode` the exit code is recorded
 * silently (no generic "Process exited" message) but the command is NOT stopped: `return` right after calling it.
 */
export function writeJsonResult(
    context: Pick<ICliExecutionContext, 'writer' | 'process'>,
    data: unknown,
    options: { text?: string; exitCode?: number } = {},
): void {
    context.process.output(data);
    context.writer.writeln(escapeJsonForTerminal(options.text ?? JSON.stringify(data)));
    if (options.exitCode) context.process.exit(options.exitCode, { silent: true });
}
