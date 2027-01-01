import { CliForegroundColor, ICliExecutionContext } from '@qodalis/cli-core';
import type { resolveCliBranding } from '../constants';

/**
 * The welcome banner of 3.6.0 (`look: 'legacy'`), finished: every line but the art is wrapped at words with `wrap`;
 * the art is drawn for the width already and is written as it is.
 */
export function legacyWelcome(
    context: ICliExecutionContext,
    wrap: (line: string, cols: number) => string[],
    /** From the eager caller: a lazy chunk does not import eager modules as values. */
    branding: ReturnType<typeof resolveCliBranding>,
    version: string,
): string[] {
    const cols = context.terminal.cols;
    const art = branding.art(cols);
    return [
        `🚀 Welcome to ${branding.name} [Version ${context.writer.wrapInColor(version, CliForegroundColor.Green)}]`,
        `(c) ${new Date().getFullYear()} Qodalis Solutions. All rights reserved.`,
        art,
        '',
        `📖 ${context.writer.wrapInColor('Documentation:', CliForegroundColor.Green)} https://cli.qodalis.com/docs/`,
        '',
        `💡 Type ${context.writer.wrapInColor("'help'", CliForegroundColor.Cyan)} to see available commands`,
        '',
    ].flatMap((line) => (line === art ? [line] : wrap(line, cols)));
}
