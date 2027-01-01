import {
    ITerminalOptions,
    ITerminalInitOnlyOptions,
    Terminal,
} from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { SerializeAddon } from '@xterm/addon-serialize';
import { DefaultTheme } from '@qodalis/cli-core';
import { CliDragDropService } from '../services/cli-drag-drop.service';

/** Where the link tooltip loads from (replaceable for specs). */
export const linkChunks = { overlays: () => import('../overlays') };

/** Opens http, https and mailto links in a new tab; ignores every other scheme. */
export function openTerminalLink(_event: MouseEvent, uri: string): void {
    if (/^(https?|mailto):/i.test(uri)) {
        window.open(uri, '_blank', 'noopener,noreferrer');
    }
}

export interface TerminalSetupResult {
    terminal: Terminal;
    fitAddon: FitAddon;
    serializeAddon: SerializeAddon;
    dragDropService: CliDragDropService;
    wheelListener: (e: WheelEvent) => void;
}

/** Viewports at or below this width (phones) get the smaller default font. */
const NARROW_VIEWPORT = 640;

/**
 * Default terminal font size: 20px, or 14px on phone-sized viewports so a
 * line still fits a useful number of columns (about 26 at 20px on a 390px screen).
 */
export function defaultFontSize(): number {
    const width = typeof window !== 'undefined' ? window.innerWidth : 0;
    return width > 0 && width <= NARROW_VIEWPORT ? 14 : 20;
}

/**
 * Default terminal font stack: the platform's monospace UI font instead of
 * xterm's own default (Courier New), which is thin and hard to read. A host
 * sets its own with `terminalOptions.fontFamily`.
 */
export const DEFAULT_TERMINAL_FONT_FAMILY =
    'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

/**
 * Merge user-supplied terminal options with sensible defaults.
 */
export function getTerminalOptions(
    userOptions?: Partial<ITerminalOptions & ITerminalInitOnlyOptions>,
): ITerminalOptions & ITerminalInitOnlyOptions {
    return {
        cursorBlink: true,
        allowProposedApi: true,
        fontSize: defaultFontSize(),
        fontFamily: DEFAULT_TERMINAL_FONT_FAMILY,
        theme: DefaultTheme,
        convertEol: true,
        ...(userOptions ?? {}),
    };
}

/**
 * Create and configure an xterm.js Terminal with all required addons,
 * open it into the given container, and return the instances.
 */
export function initializeTerminal(
    container: HTMLElement,
    opts: ITerminalOptions & ITerminalInitOnlyOptions,
    focus = true,
): TerminalSetupResult {
    const terminal = new Terminal(opts);

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    // The tooltip shows where a link really goes; without its chunk there is none
    const tip = (on: boolean) => (e: MouseEvent, uri: string) =>
        void linkChunks
            .overlays()
            .then((m) => m.linkTip(terminal, on, e, uri), () => 0);
    terminal.options.linkHandler = {
        activate: openTerminalLink,
        hover: tip(true),
        leave: tip(false),
        // Every scheme reaches `openTerminalLink`, which is the only gate
        allowNonHttpProtocols: true,
    };
    // The text of a plain URL is its target: only OSC 8 links need the tooltip
    terminal.loadAddon(new WebLinksAddon(openTerminalLink));
    terminal.loadAddon(new Unicode11Addon());
    const serializeAddon = new SerializeAddon();
    terminal.loadAddon(serializeAddon);

    terminal.open(container);
    fitAddon.fit();

    // Refit after the browser has fully settled layout (fonts, flex, etc.).
    // The initial fit() can run before final dimensions are known; deferring
    // a second fit ensures the row/column count matches the actual container.
    requestAnimationFrame(() => fitAddon.fit());

    // Web fonts may not be applied within a single animation frame.
    // If cell metrics change after font loading, the row/col count from the
    // first two fits can be wrong (e.g. 13 rows calculated at 23px/cell but
    // rendered at 24px/cell, overflowing the container).  Re-fit once fonts
    // have fully loaded to correct the dimensions.
    if (document.fonts?.ready) {
        document.fonts.ready.then(() => {
            requestAnimationFrame(() => fitAddon.fit());
        });
    }

    // Mark the container so the theme processor can update its background
    // when the theme changes, and set the initial background to match.
    container.classList.add('terminal-container');
    container.style.background = opts.theme?.background ?? '#000';

    // Prevent wheel events from scrolling the host page
    const wheelListener = (e: WheelEvent) => e.preventDefault();
    container.addEventListener('wheel', wheelListener, { passive: false });

    if (focus) {
        terminal.focus();
    }

    const dragDropService = new CliDragDropService(container);

    return { terminal, fitAddon, serializeAddon, dragDropService, wheelListener };
}

/** Maximum time (ms) to wait for container layout before rejecting. */
const LAYOUT_TIMEOUT_MS = 10_000;

/**
 * Wait until the container element has non-zero dimensions.
 * xterm.js requires the host element to be laid out before open() is called.
 * Rejects after {@link LAYOUT_TIMEOUT_MS} if the container stays hidden.
 */
export function waitForLayout(container: HTMLElement): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + LAYOUT_TIMEOUT_MS;
        const check = () => {
            if (
                container.offsetWidth > 0 &&
                container.offsetHeight > 0
            ) {
                resolve();
                return;
            }
            if (Date.now() >= deadline) {
                reject(new Error(
                    'CliEngine.start(): container has zero dimensions after ' +
                    `${LAYOUT_TIMEOUT_MS}ms. Ensure the container ` +
                    'element is visible and laid out before calling start().',
                ));
                return;
            }
            requestAnimationFrame(check);
        };
        check();
    });
}
