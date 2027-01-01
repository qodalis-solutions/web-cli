import type { ITheme } from '@xterm/xterm';

const STYLE_ATTR = 'data-qodalis-cli-overlay';

const CSS = `
.qd-overlay{position:absolute;z-index:20;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;touch-action:pan-y;
background:var(--cli-overlay-bg,var(--_cli-overlay-bg));color:var(--cli-overlay-text,var(--_cli-overlay-text));
border-radius:6px;box-shadow:0 0 0 1px var(--cli-overlay-border,var(--_cli-overlay-border)),0 6px 20px rgba(0,0,0,.35);
font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;line-height:18px;padding:0;display:none;
grid-template-columns:fit-content(var(--_cli-overlay-label-max,45%)) minmax(0,1fr);grid-auto-rows:var(--_cli-overlay-row,18px);column-gap:12px}
.qd-overlay[data-visible]{display:grid}
.qd-overlay[data-plain]{grid-template-columns:minmax(0,1fr)}
.qd-overlay-row{display:grid;grid-template-columns:subgrid;grid-column:1/-1;align-items:baseline;height:var(--_cli-overlay-row,18px);padding:0 8px;cursor:pointer;white-space:nowrap}
.qd-overlay-row[aria-selected=true]{background:var(--cli-overlay-selected-bg,var(--_cli-overlay-selected-bg))}
.qd-overlay-label{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--cli-overlay-accent,var(--_cli-overlay-accent))}
.qd-overlay-desc{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--cli-overlay-muted,var(--_cli-overlay-muted))}
.qd-picker{position:absolute;z-index:21;box-sizing:border-box;display:flex;flex-direction:column;
background:var(--cli-overlay-bg,var(--_cli-overlay-bg));color:var(--cli-overlay-text,var(--_cli-overlay-text));
border-radius:6px;box-shadow:0 0 0 1px var(--cli-overlay-border,var(--_cli-overlay-border)),0 6px 20px rgba(0,0,0,.35);
font-family:ui-monospace,Menlo,Consolas,monospace;overflow:hidden}
.qd-picker-title{padding:4px 8px 0;color:var(--cli-overlay-muted,var(--_cli-overlay-muted))}
.qd-picker-input{box-sizing:border-box;width:100%;margin:0;padding:4px 8px;border:0;border-bottom:1px solid var(--cli-overlay-border,var(--_cli-overlay-border));
outline:none;background:transparent;color:inherit;font:inherit;user-select:text;-webkit-user-select:text}
.qd-picker .qd-overlay{position:static;box-shadow:none;border-radius:0;background:transparent}
.qd-picker-empty{padding:4px 8px;color:var(--cli-overlay-muted,var(--_cli-overlay-muted))}
.qd-picker-empty[hidden]{display:none}
.qd-picker-hint{padding:2px 8px 4px;color:var(--cli-overlay-muted,var(--_cli-overlay-muted));border-top:1px solid var(--cli-overlay-border,var(--_cli-overlay-border))}
.qd-link-tip{position:absolute;z-index:22;box-sizing:border-box;max-width:90%;padding:2px 8px;pointer-events:none;display:flex;gap:8px;
background:var(--cli-overlay-bg,var(--_cli-overlay-bg));color:var(--cli-overlay-text,var(--_cli-overlay-text));border-radius:4px;
box-shadow:0 0 0 1px var(--cli-overlay-border,var(--_cli-overlay-border)),0 4px 12px rgba(0,0,0,.3);font-size:12px;line-height:18px}
.qd-link-host{flex:0 1 auto;min-width:0;overflow-wrap:anywhere;font-weight:bold}
.qd-link-rest{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--cli-overlay-muted,var(--_cli-overlay-muted))}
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

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^rgba?\(\s*\d{1,3}(?:\s*,\s*\d{1,3}){2}(?:\s*,\s*[\d.]+)?\s*\)$/i;

/** A colour that is safe to use as it is: hex of 3, 4, 6 or 8 digits, or rgb()/rgba(). */
const usable = (c: string | undefined): c is string =>
    !!c && (HEX.test(c) || FUNC.test(c));

/** The red, green and blue of a usable colour. */
const rgb = (c: string | undefined): [number, number, number] | undefined => {
    if (!usable(c)) {
        return undefined;
    }
    if (c.startsWith('#')) {
        let h = c.slice(1);
        if (h.length <= 4) {
            h = h.replace(/./g, '$&$&');
        }
        const n = parseInt(h.slice(0, 6), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const [r, g, b] = c.match(/\d+(?:\.\d+)?/g)!.map(Number);
    return [r, g, b].map((v) => Math.min(255, v)) as [number, number, number];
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
    // Background and foreground are used as a pair: when one is not usable, both are the constants
    const pair = rgb(theme?.background) && rgb(theme?.foreground);
    const bg = (pair && rgb(theme!.background)) || [30, 30, 30];
    const fg = (pair && rgb(theme!.foreground)) || [212, 212, 212];
    const border = rgb(theme?.brightBlack) ?? [128, 128, 128];
    return {
        '--_cli-overlay-bg': mix(bg, fg, 0.06),
        '--_cli-overlay-text': pair ? theme!.foreground! : '#d4d4d4',
        '--_cli-overlay-muted': usable(theme?.brightBlack)
            ? theme!.brightBlack!
            : '#808080',
        '--_cli-overlay-accent': usable(theme?.cyan) ? theme!.cyan! : '#4ec9d4',
        '--_cli-overlay-border': `rgba(${border.join(',')},.4)`,
        '--_cli-overlay-selected-bg': usable(theme?.selectionBackground)
            ? theme!.selectionBackground!
            : 'rgba(128,128,128,.3)',
    };
}
