import type { ITheme } from '@xterm/xterm';

const STYLE_ATTR = 'data-qodalis-cli-overlay';

const CSS = `
.qd-overlay{position:absolute;z-index:20;box-sizing:content-box;overflow-y:auto;overflow-x:hidden;
background:var(--cli-overlay-bg,var(--_cli-overlay-bg));color:var(--cli-overlay-text,var(--_cli-overlay-text));
border:1px solid var(--cli-overlay-border,var(--_cli-overlay-border));border-radius:6px;
box-shadow:0 6px 20px rgba(0,0,0,.35);font:12px/18px ui-monospace,Menlo,Consolas,monospace;padding:0;display:none}
.qd-overlay[data-visible]{display:block}
.qd-overlay-row{display:flex;gap:12px;align-items:baseline;height:18px;padding:0 8px;cursor:pointer;white-space:nowrap}
.qd-overlay-row[aria-selected=true]{background:var(--cli-overlay-selected-bg,var(--_cli-overlay-selected-bg))}
.qd-overlay-label{flex:0 0 auto;color:var(--cli-overlay-accent,var(--_cli-overlay-accent))}
.qd-overlay-desc{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--cli-overlay-muted,var(--_cli-overlay-muted))}
.qd-overlay-live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

/** Injects the overlay stylesheet once per document. */
export function ensureOverlayStyles(doc: Document): void {
    if (doc.querySelector(`style[${STYLE_ATTR}]`)) {
        return;
    }
    const style = doc.createElement('style');
    style.setAttribute(STYLE_ATTR, '');
    style.textContent = CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const rgb = (c: string | undefined): [number, number, number] | undefined => {
    if (!c || !HEX.test(c)) {
        return undefined;
    }
    let h = c.slice(1);
    if (h.length === 3) {
        h = h.replace(/./g, '$&$&');
    }
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const mix = (
    a: [number, number, number],
    b: [number, number, number],
    t: number,
): string =>
    `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;

/** The six private colour values of an overlay, from a terminal theme. */
export function themeVariables(
    theme: ITheme | undefined,
): Record<string, string> {
    const bg = rgb(theme?.background) ?? [30, 30, 30];
    const fg = rgb(theme?.foreground) ?? [212, 212, 212];
    const border = rgb(theme?.brightBlack) ?? [128, 128, 128];
    return {
        '--_cli-overlay-bg': mix(bg, fg, 0.06),
        '--_cli-overlay-text':
            theme?.foreground && rgb(theme.foreground)
                ? theme.foreground
                : '#d4d4d4',
        '--_cli-overlay-muted': rgb(theme?.brightBlack)
            ? theme!.brightBlack!
            : '#808080',
        '--_cli-overlay-accent': rgb(theme?.cyan) ? theme!.cyan! : '#4ec9d4',
        '--_cli-overlay-border': `rgba(${border.join(',')},.4)`,
        '--_cli-overlay-selected-bg':
            theme?.selectionBackground ?? 'rgba(128,128,128,.3)',
    };
}
