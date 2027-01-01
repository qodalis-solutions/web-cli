/**
 * Draws the charts of `chart bar` and `chart line` on a 2D canvas (no library).
 * Sizes are in CSS pixels; the canvas has `devicePixelRatio` times as many pixels so it is sharp.
 */
export interface ChartTheme {
    background: string;
    foreground: string;
    /** Axes and grid */
    muted: string;
    /** Colours of the series; the first one draws the bars or the line */
    series: string[];
}

export interface ChartSize {
    width: number;
    height: number;
}

export interface ChartPoint {
    label: string;
    value: number;
}

/** The subset of xterm's `ITheme` that the charts use */
export interface ChartSourceTheme {
    background?: string;
    foreground?: string;
    brightBlack?: string;
    blue?: string;
    green?: string;
    yellow?: string;
    magenta?: string;
    cyan?: string;
    red?: string;
}

/** Builds the chart colours from the terminal's theme; a missing colour gets a constant. */
export function chartThemeFrom(theme?: ChartSourceTheme): ChartTheme {
    return {
        background: theme?.background || '#1e1e1e',
        foreground: theme?.foreground || '#d4d4d4',
        muted: theme?.brightBlack || '#666666',
        series: [
            theme?.blue || '#4f8cff',
            theme?.green || '#4caf50',
            theme?.yellow || '#e5c07b',
            theme?.magenta || '#c678dd',
            theme?.cyan || '#56b6c2',
            theme?.red || '#e06c75',
        ],
    };
}

const MAX_SIDE = 4096;
/** The room a drawn label wants, in pixels */
const LABEL_SLOT = 24;

const PAD = { left: 8, right: 10, top: 10, bottom: 22 };

function createCanvas(size: ChartSize, theme: ChartTheme): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
    const canvas = document.createElement('canvas');
    // No side over 4096 pixels, whatever the size asked for
    const fit = Math.min(1, MAX_SIDE / (Math.max(size.width, size.height) * dpr));
    canvas.width = Math.max(1, Math.round(size.width * dpr * fit));
    canvas.height = Math.max(1, Math.round(size.height * dpr * fit));
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(canvas.width / size.width, canvas.height / size.height);
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.font = '11px monospace';
    return { canvas, ctx };
}

function niceMax(max: number): number {
    if (max <= 0) return 1;
    const pow = Math.pow(10, Math.floor(Math.log10(max)));
    const n = max / pow;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * pow;
}

function formatTick(v: number): string {
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function drawGrid(
    ctx: CanvasRenderingContext2D,
    theme: ChartTheme,
    size: ChartSize,
    min: number,
    max: number,
): { x0: number; y0: number; w: number; h: number; yOf: (v: number) => number } {
    const ticks = 4;
    const labelWidth = Math.max(
        ...[min, max].map((v) => ctx.measureText(formatTick(v)).width),
    );
    const x0 = PAD.left + labelWidth + 6;
    const y0 = PAD.top;
    const w = Math.max(10, size.width - x0 - PAD.right);
    const h = Math.max(10, size.height - PAD.top - PAD.bottom);
    const yOf = (v: number) => y0 + h - ((v - min) / (max - min || 1)) * h;

    ctx.lineWidth = 1;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let i = 0; i <= ticks; i++) {
        const v = min + ((max - min) * i) / ticks;
        const y = Math.round(yOf(v)) + 0.5;
        ctx.strokeStyle = theme.muted;
        ctx.globalAlpha = i === 0 ? 1 : 0.35;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + w, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = theme.foreground;
        ctx.fillText(formatTick(v), x0 - 4, y);
    }
    ctx.strokeStyle = theme.muted;
    ctx.beginPath();
    ctx.moveTo(x0 + 0.5, y0);
    ctx.lineTo(x0 + 0.5, y0 + h);
    ctx.stroke();
    return { x0, y0, w, h, yOf };
}

function drawLabel(ctx: CanvasRenderingContext2D, theme: ChartTheme, text: string, cx: number, y: number, maxWidth: number): void {
    ctx.fillStyle = theme.foreground;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let t = text;
    while (t.length > 1 && ctx.measureText(t).width > maxWidth) t = t.slice(0, -1);
    ctx.fillText(t, cx, y);
}

/** A vertical bar per data point (values below zero are drawn from the zero line downwards). */
export function drawBarChart(data: ChartPoint[], theme: ChartTheme, size: ChartSize): HTMLCanvasElement {
    const { canvas, ctx } = createCanvas(size, theme);
    const values = data.map((d) => d.value);
    const min = Math.min(0, ...values);
    const max = niceMax(Math.max(0, ...values));
    const g = drawGrid(ctx, theme, size, min, max);
    const slot = g.w / Math.max(1, data.length);
    const barW = Math.max(1, slot * 0.6);
    // Every k-th label, so that each drawn one has about 24 pixels
    const every = Math.max(1, Math.ceil(LABEL_SLOT / slot));
    const zeroY = g.yOf(0);
    data.forEach((d, i) => {
        const cx = g.x0 + slot * i + slot / 2;
        const y = g.yOf(d.value);
        ctx.fillStyle = theme.series[0];
        ctx.fillRect(cx - barW / 2, Math.min(y, zeroY), barW, Math.max(1, Math.abs(zeroY - y)));
        if (i % every === 0) {
            drawLabel(ctx, theme, d.label, cx, g.y0 + g.h + 5, slot * every);
        }
    });
    return canvas;
}

/** A line through the values, with a dot on each. */
export function drawLineChart(values: number[], theme: ChartTheme, size: ChartSize, labels?: string[]): HTMLCanvasElement {
    const { canvas, ctx } = createCanvas(size, theme);
    const min = Math.min(0, ...values);
    const max = niceMax(Math.max(0, ...values));
    const g = drawGrid(ctx, theme, size, min, max);
    const slot = g.w / Math.max(1, values.length);
    const every = Math.max(1, Math.ceil(LABEL_SLOT / slot));
    const xs = values.map((_, i) => g.x0 + slot * i + slot / 2);
    ctx.strokeStyle = theme.series[0];
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, i) => (i === 0 ? ctx.moveTo(xs[i], g.yOf(v)) : ctx.lineTo(xs[i], g.yOf(v))));
    ctx.stroke();
    ctx.fillStyle = theme.series[0];
    values.forEach((v, i) => {
        ctx.beginPath();
        ctx.arc(xs[i], g.yOf(v), 3, 0, Math.PI * 2);
        ctx.fill();
        if (i % every === 0) {
            drawLabel(ctx, theme, labels?.[i] ?? String(i + 1), xs[i], g.y0 + g.h + 5, slot * every);
        }
    });
    return canvas;
}

/**
 * The chart's size: `cols` terminal columns wide (64 at most, fewer on a narrower terminal) and half as high in pixels.
 * Only the columns go to `writeImage`: the writer keeps the canvas's aspect, so the rows follow from the measured cell.
 */
export function chartSizeFor(cols: number | undefined, fontSize: number | undefined): { size: ChartSize; cols: number } {
    const fs = fontSize && fontSize > 0 ? fontSize : 14;
    const c = Math.max(16, Math.min(64, (cols ?? 80) - 2));
    const width = c * Math.max(1, Math.round(fs * 0.6));
    return { size: { width, height: Math.round(width / 2) }, cols: c };
}
