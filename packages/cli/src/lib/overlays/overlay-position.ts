import type { Terminal } from '@xterm/xterm';

/** The cursor cell, relative to the terminal element. */
export interface CellBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Size {
    width: number;
    height: number;
}

/**
 * Below the cell when `content.height` fits under it, else above when it fits there, else the side with more room;
 * `maxHeight` is the room the box may take (the list scrolls inside). Left is clamped so the box stays inside
 * `container`; width at most `container.width`.
 */
export function placeAtCell(
    cell: CellBox,
    content: Size,
    container: Size,
): {
    left: number;
    top: number;
    maxWidth: number;
    maxHeight: number;
    above: boolean;
} {
    const below = cell.top + cell.height;
    const roomBelow = container.height - below;
    const roomAbove = cell.top;
    const above =
        content.height > roomBelow &&
        (content.height <= roomAbove || roomAbove > roomBelow);
    const maxHeight = Math.max(
        0,
        Math.min(content.height, above ? roomAbove : roomBelow),
    );
    return {
        left: Math.max(0, Math.min(cell.left, container.width - content.width)),
        top: above ? cell.top - maxHeight : below,
        maxWidth: container.width,
        maxHeight,
        above,
    };
}

/** Centred horizontally, `top` at 12% of the container height (8 px minimum); width min(560, container.width − 16). */
export function placeCentred(
    content: Size,
    container: Size,
): { left: number; top: number; width: number } {
    const width = Math.min(560, container.width - 16);
    return {
        left: Math.round((container.width - width) / 2),
        top: Math.max(8, Math.round(container.height * 0.12)),
        width,
    };
}

/**
 * The cursor cell of an xterm terminal from its screen element's size and `cols`/`rows`; undefined when the terminal
 * has no size or the cursor row is not on screen (the user scrolled back).
 */
export function cursorCell(terminal: Terminal): CellBox | undefined {
    const host = terminal.element;
    const screen = host?.querySelector('.xterm-screen');
    if (!host || !screen || !terminal.cols || !terminal.rows) {
        return undefined;
    }
    const s = screen.getBoundingClientRect();
    if (!s.width || !s.height) {
        return undefined;
    }
    const { cursorX, cursorY, baseY, viewportY } = terminal.buffer.active;
    const row = cursorY + (baseY ?? 0) - (viewportY ?? 0);
    if (row < 0 || row >= terminal.rows) {
        return undefined;
    }
    const h = host.getBoundingClientRect();
    const width = s.width / terminal.cols;
    const height = s.height / terminal.rows;
    return {
        left: s.left - h.left + cursorX * width,
        top: s.top - h.top + row * height,
        width,
        height,
    };
}
