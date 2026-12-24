/** Tiny ANSI helper: every function returns its input unchanged when colours are off. */
export interface Colors {
    enabled: boolean;
    bold(s: string): string;
    dim(s: string): string;
    red(s: string): string;
    yellow(s: string): string;
    green(s: string): string;
    cyan(s: string): string;
}

/**
 * Colour codes are written with this private-use marker instead of ESC: `sanitizeLine` (the last step before the
 * terminal) turns qd's own markers into real escape sequences and strips every ESC and stray marker, so text from
 * the store can never smuggle a sequence in, not even one that equals qd's own colour code.
 */
export const MARK = '\uE000';

/** Turns the markers of text that qd wrote itself (help pages) into real escape sequences. Never use it on outside text. */
export function resolveMarks(text: string): string {
    return text.split(MARK).join('\u001b');
}

export function makeColors(enabled: boolean): Colors {
    const wrap = (open: number, close: number) => (s: string) => (enabled ? `${MARK}[${open}m${s}${MARK}[${close}m` : s);
    return {
        enabled,
        bold: wrap(1, 22),
        dim: wrap(2, 22),
        red: wrap(31, 39),
        yellow: wrap(33, 39),
        green: wrap(32, 39),
        cyan: wrap(36, 39),
    };
}

/** Colours only on a TTY, when NO_COLOR is unset (or empty) and TERM is not "dumb". */
export function colorsEnabled(env: Record<string, string | undefined>, isTTY: boolean): boolean {
    if (!isTTY) return false;
    if (env.NO_COLOR) return false;
    return env.TERM !== 'dumb';
}
