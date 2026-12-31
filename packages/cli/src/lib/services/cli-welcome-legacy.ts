import { CliForegroundColor, ICliExecutionContext } from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import { resolveCliBranding } from '../constants';

/** Index of the art in {@link legacyWelcomeLines}: it is drawn for the width already, so it is not wrapped. */
export const LEGACY_ART_INDEX = 2;

/** The welcome banner of 3.5.0 (`look: 'legacy'`): eight lines, the third is the art. */
export function legacyWelcomeLines(context: ICliExecutionContext): string[] {
    const branding = resolveCliBranding(context.options?.branding);
    return [
        `🚀 Welcome to ${branding.name} [Version ${context.writer.wrapInColor(LIBRARY_VERSION, CliForegroundColor.Green)}]`,
        `(c) ${new Date().getFullYear()} Qodalis Solutions. All rights reserved.`,
        branding.art(context.terminal.cols),
        '',
        `📖 ${context.writer.wrapInColor('Documentation:', CliForegroundColor.Green)} https://cli.qodalis.com/docs/`,
        '',
        `💡 Type ${context.writer.wrapInColor("'help'", CliForegroundColor.Cyan)} to see available commands`,
        '',
    ];
}
