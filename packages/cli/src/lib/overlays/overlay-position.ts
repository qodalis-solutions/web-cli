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
 * Like `placeCentred`, but when the visible part of the container is smaller than the container (the on-screen keyboard
 * is up, or the page is scrolled) the box sits 8 px below the top of the visible part. `container.top` and
 * `visible.top` are in the same coordinates (client); `maxHeight` is the room from the box's top to the visible bottom.
 */
export function placeInVisible(
    content: Size,
    container: Size & { top: number },
    visible: { top: number; height: number },
): { left: number; top: number; width: number; maxHeight: number } {
    const box = placeCentred(content, container);
    const from = Math.max(0, visible.top - container.top);
    const to = Math.min(
        container.height,
        visible.top + visible.height - container.top,
    );
    const top = to - from < container.height - 1 ? from + 8 : box.top;
    return { ...box, top, maxHeight: Math.max(0, to - top) };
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
