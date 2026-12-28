import type { Terminal } from '@xterm/xterm';
import type { ICliStateStore } from '@qodalis/cli-core';
import { skip } from 'rxjs/operators';
import { defaultFontSize } from '../engine/cli-terminal-setup';

/** The state of the `font-size` command. */
export interface FontSizeState {
    /** Set only after the user picks a size; until then the host's font size stays. */
    fontSize?: number;
}

/**
 * The size each terminal's host configured (or the built-in default), restored
 * by `font-size reset`. Shared by every engine on a page.
 */
export const hostFontSizes = new WeakMap<Terminal, number | undefined>();

/** The size `font-size reset` goes back to: the host's, else the built-in default. */
export function defaultTerminalFontSize(terminal: Terminal | undefined): number {
    return (terminal && hostFontSizes.get(terminal)) ?? defaultFontSize();
}

/**
 * Boot work of `font-size`, kept out of the lazy command: remember the host's
 * size, apply the size the user saved, and follow a size set in another tab or
 * terminal. `state` is the `font-size` command's store.
 */
export function restoreSavedFontSize(
    terminal: Terminal | undefined,
    state: ICliStateStore,
): void {
    if (terminal) {
        hostFontSizes.set(terminal, terminal.options?.fontSize as number | undefined);
    }
    const saved = state.getState<FontSizeState>();
    if (saved?.fontSize != null && terminal?.options) {
        terminal.options.fontSize = saved.fontSize;
    }

    state
        .select((s) => (s as FontSizeState).fontSize ?? null)
        .pipe(skip(1))
        .subscribe((fontSize) => {
            if (!terminal?.options) return;
            terminal.options.fontSize = fontSize ?? defaultTerminalFontSize(terminal);
        });
}
