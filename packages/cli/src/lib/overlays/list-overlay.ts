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

const ROW_HEIGHT = 18;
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
        el.style.maxHeight = `${options.maxRows * ROW_HEIGHT}px`;
        this.live = doc.createElement('div');
        this.live.className = 'qd-overlay-live';
        this.live.setAttribute('aria-live', 'polite');
        el.appendChild(this.live);
        const vars = themeVariables(options.terminal.options?.theme);
        for (const k of Object.keys(vars)) {
            el.style.setProperty(k, vars[k]);
        }
        el.addEventListener('pointerdown', this.onRowDown);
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
        this.rows.forEach((r) => r.remove());
        this.rows = items.map((item, i) => {
            const row = this.doc.createElement('div');
            row.className = 'qd-overlay-row';
            row.id = this.prefix + i;
            row.setAttribute('role', 'option');
            row.dataset['index'] = String(i);
            const label = this.doc.createElement('span');
            label.className = 'qd-overlay-label';
            label.textContent = item.label;
            row.appendChild(label);
            if (item.description) {
                const d = this.doc.createElement('span');
                d.className = 'qd-overlay-desc';
                d.textContent = item.description;
                row.appendChild(d);
            }
            this.element.appendChild(row);
            return row;
        });
        this.select(
            keep === undefined ? -1 : items.findIndex((x) => x.id === keep),
        );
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
        width?: number;
    }): void {
        const s = this.element.style;
        s.left = `${box.left}px`;
        s.top = `${box.top}px`;
        s.maxWidth = box.maxWidth === undefined ? '' : `${box.maxWidth}px`;
        s.width = box.width === undefined ? '' : `${box.width}px`;
    }

    show(): void {
        this.element.setAttribute('data-visible', '');
    }

    hide(): void {
        this.element.removeAttribute('data-visible');
    }

    destroy(): void {
        this.element.removeEventListener('pointerdown', this.onRowDown);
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
            this.live.textContent = item.description
                ? `${item.label} — ${item.description}`
                : item.label;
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
        } else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) {
            el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
        }
    }

    private readonly onRowDown = (e: Event): void => {
        const row = (e.target as HTMLElement).closest?.(
            '.qd-overlay-row',
        ) as HTMLElement | null;
        // Keep the focus in the terminal
        e.preventDefault();
        if (!row) {
            return;
        }
        const i = Number(row.dataset['index']);
        this.select(i);
        this.options.onAccept(this._items[i]);
    };
}
