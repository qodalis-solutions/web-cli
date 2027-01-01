import type { Terminal } from '@xterm/xterm';
import { ensureOverlayStyles, themeVariables } from './overlay-style';

const tips = new WeakMap<HTMLElement, HTMLElement>();

// Control characters and the bidi overrides and isolates: they reorder or hide text
const UNSAFE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

/**
 * What the tooltip says: the real host first (punycode for an IDN, the text after any `user@` of the URL), then the
 * normalised URL. A mailto link shows its address. A text that is not a URL is shown cleaned.
 */
export function describeLink(uri: string): { host: string; rest: string } {
    try {
        const u = new URL(uri);
        if (u.protocol === 'mailto:') {
            return { host: decodeURIComponent(u.pathname).replace(UNSAFE, ''), rest: '' };
        }
        return { host: (u.host || u.protocol).replace(UNSAFE, ''), rest: u.href.replace(UNSAFE, '') };
    } catch {
        return { host: '', rest: uri.replace(UNSAFE, '') };
    }
}

/** Shows the real target of a link (`textContent`: it is from the program, not to be trusted) above the pointer. */
export function showLinkTooltip(
    container: HTMLElement,
    terminal: Terminal,
    event: MouseEvent,
    uri: string,
): void {
    const doc = container.ownerDocument;
    ensureOverlayStyles(doc);
    let tip = tips.get(container);
    if (!tip) {
        tip = doc.createElement('div');
        tip.className = 'qd-link-tip';
        tip.setAttribute('role', 'tooltip');
        tips.set(container, tip);
        // Scrolled text moves away from the pointer
        terminal.onScroll(() => hideLinkTooltip(container));
    }
    // The theme and the font may have changed since the last time
    const vars = themeVariables(terminal.options?.theme);
    for (const k of Object.keys(vars)) {
        tip.style.setProperty(k, vars[k]);
    }
    const { fontFamily } = terminal.options ?? {};
    if (fontFamily) {
        tip.style.fontFamily = fontFamily;
    }
    const { host, rest } = describeLink(uri);
    tip.textContent = '';
    for (const [cls, text] of [['qd-link-host', host], ['qd-link-rest', rest]]) {
        if (text) {
            const el = doc.createElement('span');
            el.className = cls;
            el.textContent = text;
            tip.appendChild(el);
        }
    }
    container.appendChild(tip);
    const box = container.getBoundingClientRect();
    const height = tip.offsetHeight;
    const width = tip.offsetWidth;
    const left = Math.max(
        0,
        Math.min(event.clientX - box.left, box.width - width),
    );
    const above = event.clientY - box.top - height - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 0 ? above : event.clientY - box.top + 16}px`;
}

export function hideLinkTooltip(container: HTMLElement): void {
    tips.get(container)?.remove();
}

/** Shows (`show`) or hides the tooltip of the terminal's links. */
export function linkTip(
    terminal: Terminal,
    show: boolean,
    event: MouseEvent,
    uri: string,
): void {
    const container = terminal.element;
    if (container) {
        if (show) {
            showLinkTooltip(container, terminal, event, uri);
        } else {
            hideLinkTooltip(container);
        }
    }
}
