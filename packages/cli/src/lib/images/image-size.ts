import type { CliImageOptions } from '@qodalis/cli-core';

export interface CellMetrics {
    cols: number;
    rows: number;
    cellWidth: number;
    cellHeight: number;
}

/** The tallest an image is drawn by default. */
const MAX_ROWS = 20;
/** `ceil` that does not round up the float noise of an exact fit. */
const up = (n: number) => Math.max(1, Math.ceil(n - 1e-6));

/**
 * Size in cells: the natural size by default, capped at `cols` wide and 20 rows, aspect kept; an explicit width or
 * height wins and the other follows the aspect; both given are used as given (capped at `cols`). At least 1 × 1.
 */
export function imageCells(
    natural: { width: number; height: number },
    metrics: CellMetrics,
    options: CliImageOptions = {},
): { cols: number; rows: number } {
    const { cellWidth: cw, cellHeight: ch } = metrics;
    const { width, height } = natural;
    const w = options.width && options.width > 0 ? options.width : 0;
    const h = options.height && options.height > 0 ? options.height : 0;
    if (w && h) {
        return { cols: Math.min(up(w), metrics.cols), rows: up(h) };
    }
    if (w) {
        const cols = Math.min(up(w), metrics.cols);
        return { cols, rows: up((cols * cw * (height / width)) / ch) };
    }
    if (h) {
        const rows = up(h);
        return {
            cols: Math.min(up((rows * ch * (width / height)) / cw), metrics.cols),
            rows,
        };
    }
    const scale = Math.min(
        1,
        (metrics.cols * cw) / width,
        (MAX_ROWS * ch) / height,
    );
    return {
        cols: up((width * scale) / cw),
        rows: up((height * scale) / ch),
    };
}
