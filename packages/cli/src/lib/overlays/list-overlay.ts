import type { Terminal } from '@xterm/xterm';
import { ensureOverlayStyles, themeVariables } from './overlay-style';

export interface OverlayItem {
    id: string;
    label: string;
    description?: string;
    kind?: string;
}

export interface ListOverlayOptions {
    container: HTMLElement;
    terminal: Terminal;
    maxRows: number;
    onAccept(item: OverlayItem): void;
    onDismiss(): void;
    /** aria-label of the list */
    label: string;
}

/** A touch that moves farther than this is a scroll, not a tap */
const TAP_SLOP = 8;
/** What is shown of provider text: no control characters or escape sequences */
const CONTROLS =
    /\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[@-Z\\-_]|[\u0000-\u001F\u007F]/g;
const plain = (text: string) => text.replace(CONTROLS, '');
let counter = 0;

/** A small DOM list anchored in a container: rows, a selection, keyboard-style movement and pointer accept. */
export class ListOverlay {
    readonly element: HTMLElement;
    selectedIndex = -1;
    private _items: OverlayItem[] = [];
    private rows: HTMLElement[] = [];
    private readonly live: HTMLElement;
    private readonly prefix = `qd-ov${++counter}-`;
    private readonly doc: Document;
    /** Row height and the height of `maxRows` rows: they follow the terminal's font size */
    private rowHeight = 18;
    private cap = 0;
    private tap?: { index: number; x: number; y: number };
    private readonly onDocDown = (e: Event) => {
        if (this.visible && !this.element.contains(e.target as Node)) {
            this.options.onDismiss();
        }
    };

    constructor(private readonly options: ListOverlayOptions) {
        const doc = (this.doc = options.container.ownerDocument);
        ensureOverlayStyles(doc);
        const el = (this.element = doc.createElement('div'));
        el.className = 'qd-overlay';
        el.setAttribute('role', 'listbox');
        el.setAttribute('aria-label', options.label);
        this.applyFont();
        this.live = doc.createElement('div');
        this.live.className = 'qd-overlay-live';
        this.live.setAttribute('aria-live', 'polite');
        // Next to the list, not inside it: a listbox holds options only
        options.container.appendChild(this.live);
        const vars = themeVariables(options.terminal.options?.theme);
        for (const k of Object.keys(vars)) {
            el.style.setProperty(k, vars[k]);
        }
        el.addEventListener('pointerdown', this.onRowDown);
        el.addEventListener('pointerup', this.onRowUp);
        el.addEventListener('pointercancel', this.onRowCancel);
        // A click must not take the focus from the terminal
        el.addEventListener('mousedown', this.keepFocus);
        doc.addEventListener('pointerdown', this.onDocDown, true);
        options.container.appendChild(el);
    }

    get items(): readonly OverlayItem[] {
        return this._items;
    }

    get visible(): boolean {
        return this.element.hasAttribute('data-visible');
    }

    setItems(items: OverlayItem[]): void {
        const keep = this._items[this.selectedIndex]?.id;
        this._items = items;
        // Without a description the label takes the whole row
        this.element.toggleAttribute('data-plain', !items.some((i) => i.description));
        this.rows.forEach((r) => r.remove());
        this.rows = items.map((item, i) => {
            const row = this.doc.createElement('div');
            row.className = 'qd-overlay-row';
            row.id = this.prefix + i;
            row.setAttribute('role', 'option');
            row.dataset['index'] = String(i);
            const label = this.doc.createElement('span');
            label.className = 'qd-overlay-label';
            label.textContent = plain(item.label);
            row.appendChild(label);
            if (item.description) {
                const d = this.doc.createElement('span');
                d.className = 'qd-overlay-desc';
                d.textContent = plain(item.description);
                row.appendChild(d);
            }
            this.element.appendChild(row);
            return row;
        });
        this.select(
            keep === undefined ? -1 : items.findIndex((x) => x.id === keep),
        );
        if (!items.length) {
            this.hide();
        }
    }

    /**
     * Takes the font of the terminal (0.85 of its size, at least 12 px; the row is 1.5 times that) so the list
     * belongs to it, and the height of `maxRows` rows from it.
     */
    private applyFont(): void {
        const { fontSize, fontFamily } = this.options.terminal.options ?? {};
        const size = Math.max(12, Math.round((fontSize ?? 14) * 0.85));
        this.rowHeight = Math.round(size * 1.5);
        this.cap = this.options.maxRows * this.rowHeight;
        const s = this.element.style;
        s.fontSize = `${size}px`;
        s.lineHeight = `${this.rowHeight}px`;
        if (fontFamily) {
            s.fontFamily = fontFamily;
        }
        s.setProperty('--_cli-overlay-row', `${this.rowHeight}px`);
        s.maxHeight = `${this.cap}px`;
    }

    /** The size the list would have at its full height (before `placeAt` limited it). */
    natural(): { width: number; height: number } {
        this.applyFont();
        return {
            width: this.element.offsetWidth,
            height: this.element.offsetHeight,
        };
    }

    move(delta: 1 | -1): void {
        const n = this._items.length;
        if (!n) {
            return;
        }
        const i = this.selectedIndex;
        this.select(i < 0 ? (delta > 0 ? 0 : n - 1) : (i + delta + n) % n);
    }

    accept(): boolean {
        const item = this._items[Math.max(0, this.selectedIndex)];
        if (!item) {
            return false;
        }
        this.options.onAccept(item);
        return true;
    }

    placeAt(box: {
        left: number;
        top: number;
        maxWidth?: number;
        maxHeight?: number;
        width?: number;
    }): void {
        const s = this.element.style;
        s.left = `${box.left}px`;
        s.top = `${box.top}px`;
        s.maxWidth = box.maxWidth === undefined ? '' : `${box.maxWidth}px`;
        // Labels take the room they need, up to 45% of the list
        s.setProperty(
            '--_cli-overlay-label-max',
            `${Math.round((box.maxWidth ?? 600) * 0.45)}px`,
        );
        s.maxHeight = `${Math.min(this.cap, box.maxHeight ?? this.cap)}px`;
        s.width = box.width === undefined ? '' : `${box.width}px`;
    }

    show(): void {
        this.applyFont();
        this.element.setAttribute('data-visible', '');
        const row = this.rows[this.selectedIndex];
        if (row) {
            this.scrollInto(row);
        }
    }

    hide(): void {
        this.element.removeAttribute('data-visible');
        // A popover that opens again starts with nothing selected
        this.select(-1);
    }

    destroy(): void {
        this.element.removeEventListener('pointerdown', this.onRowDown);
        this.element.removeEventListener('pointerup', this.onRowUp);
        this.element.removeEventListener('pointercancel', this.onRowCancel);
        this.element.removeEventListener('mousedown', this.keepFocus);
        this.live.remove();
        this.doc.removeEventListener('pointerdown', this.onDocDown, true);
        this.element.remove();
        this.rows = [];
        this._items = [];
    }

    private select(index: number): void {
        this.selectedIndex = index;
        this.rows.forEach((r, i) =>
            r.setAttribute('aria-selected', String(i === index)),
        );
        const row = this.rows[index];
        const item = this._items[index];
        if (row && item) {
            this.element.setAttribute('aria-activedescendant', row.id);
            this.live.textContent = plain(
                item.description
                    ? `${item.label} — ${item.description}`
                    : item.label,
            );
            this.scrollInto(row);
        } else {
            this.element.removeAttribute('aria-activedescendant');
            this.live.textContent = '';
        }
    }

    private scrollInto(row: HTMLElement): void {
        const el = this.element;
        const top = row.offsetTop;
        if (top < el.scrollTop) {
            el.scrollTop = top;
        } else if (top + this.rowHeight > el.scrollTop + el.clientHeight) {
            el.scrollTop = top + this.rowHeight - el.clientHeight;
        }
    }

    private readonly keepFocus = (e: Event): void => e.preventDefault();

    private rowOf(e: Event): number {
        const row = (e.target as HTMLElement).closest?.('.qd-overlay-row');
        return row ? Number((row as HTMLElement).dataset['index']) : -1;
    }

    private readonly onRowDown = (e: Event): void => {
        // Keep the focus in the terminal
        e.preventDefault();
        const index = this.rowOf(e);
        if (index < 0) {
            return;
        }
        const { pointerType, clientX, clientY } = e as PointerEvent;
        if (pointerType === 'mouse') {
            this.choose(index);
        } else {
            // A touch may start a swipe: it is a tap only when it ends where it began
            this.tap = { index, x: clientX, y: clientY };
        }
    };

    private readonly onRowUp = (e: Event): void => {
        const tap = this.tap;
        this.tap = undefined;
        const { clientX, clientY } = e as PointerEvent;
        if (
            tap &&
            tap.index === this.rowOf(e) &&
            Math.hypot(clientX - tap.x, clientY - tap.y) < TAP_SLOP
        ) {
            this.choose(tap.index);
        }
    };

    private readonly onRowCancel = (): void => {
        this.tap = undefined;
    };

    private choose(index: number): void {
        this.select(index);
        this.options.onAccept(this._items[index]);
    }
}
