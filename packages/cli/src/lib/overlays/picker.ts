import type { Terminal } from '@xterm/xterm';
import { fuzzyFilter } from './fuzzy';
import { ListOverlay, OverlayItem } from './list-overlay';
import { placeInVisible } from './overlay-position';
import { ensureOverlayStyles, themeVariables } from './overlay-style';

export interface PickerOptions {
    container: HTMLElement;
    terminal: Terminal;
    title: string;
    hint: string;
    emptyText: string;
    filterLabel: string;
    /** In display order for an empty filter */
    items: OverlayItem[];
    onAccept(item: OverlayItem): void;
    onClose(): void;
}

const MAX_ROWS = 12;
const LIMIT = 200;
/** Enough for any row; a longer entry is cut (the row is one line and truncated by CSS anyway) */
const SHOWN = 400;
/** Events of the picker that the terminal must not see */
const STOPPED = [
    'keydown',
    'keypress',
    'keyup',
    'input',
    'paste',
    'beforeinput',
    // xterm takes the focus back on a mousedown inside its element, and scrolls or selects on these
    'mousedown',
    'click',
    'contextmenu',
    'wheel',
    'touchstart',
    'touchmove',
];
let counter = 0;

const oneLine = (text: string) =>
    text
        .replace(/\s*\r?\n\s*/g, ' \u21B5 ')
        .replace(/[\t\r]/g, ' ')
        .slice(0, SHOWN);

/** A filter input over a list of entries: a dialog centred over the terminal, in the lazy overlays chunk. */
export class Picker {
    readonly element: HTMLElement;
    readonly input: HTMLInputElement;
    private readonly list: ListOverlay;
    private readonly empty: HTMLElement;
    private readonly doc: Document;
    private readonly subscription?: { dispose(): void };
    private viewport?: VisualViewport;
    private shown: OverlayItem[] = [];
    private isOpen = true;

    private readonly onDocDown = (e: Event): void => {
        if (!this.element.contains(e.target as Node)) {
            this.close();
        }
    };
    private readonly stop = (e: Event): void => e.stopPropagation();
    private readonly onKey = (e: KeyboardEvent): void => {
        if (e.isComposing || e.keyCode === 229) {
            // An IME is composing: its Enter and Esc belong to it
            return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            this.list.move(e.key === 'ArrowDown' ? 1 : -1);
            this.sync();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            this.list.accept();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            this.close();
        } else if (e.key === 'Tab') {
            e.preventDefault();
        } else if (
            e.ctrlKey &&
            !e.altKey &&
            !e.metaKey &&
            (e.code === 'KeyR' || e.key.toLowerCase() === 'r')
        ) {
            e.preventDefault();
            this.next();
        }
    };

    constructor(private readonly options: PickerOptions) {
        const { container, terminal } = options;
        const doc = (this.doc = container.ownerDocument);
        ensureOverlayStyles(doc);
        const el = (this.element = doc.createElement('div'));
        el.className = 'qd-picker';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', options.title);
        const vars = themeVariables(terminal.options?.theme);
        for (const k of Object.keys(vars)) {
            el.style.setProperty(k, vars[k]);
        }
        // The same font as the list
        const { fontSize, fontFamily } = terminal.options ?? {};
        const size = Math.max(12, Math.round((fontSize ?? 14) * 0.85));
        el.style.fontSize = `${size}px`;
        el.style.lineHeight = `${Math.round(size * 1.5)}px`;
        if (fontFamily) {
            el.style.fontFamily = fontFamily;
        }

        const title = doc.createElement('div');
        title.className = 'qd-picker-title';
        title.textContent = options.title;
        const input = (this.input = doc.createElement('input'));
        input.type = 'text';
        input.className = 'qd-picker-input';
        input.setAttribute('aria-label', options.filterLabel);
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-expanded', 'true');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('autocorrect', 'off');
        input.spellcheck = false;
        this.empty = doc.createElement('div');
        this.empty.className = 'qd-picker-empty';
        this.empty.setAttribute('role', 'status');
        this.empty.textContent = options.emptyText;
        this.empty.hidden = true;
        const footer = doc.createElement('div');
        footer.className = 'qd-picker-hint';
        footer.textContent = options.hint;
        el.append(title, input);

        // The list does not close the picker: the picker decides what is outside
        this.list = new ListOverlay({
            container: el,
            terminal,
            maxRows: MAX_ROWS,
            label: options.title,
            onAccept: (item) => this.accept(item),
            onDismiss: () => undefined,
        });
        this.list.element.id = `qd-pk${++counter}-list`;
        input.setAttribute('aria-controls', this.list.element.id);
        el.append(this.empty, footer);

        for (const type of STOPPED) {
            el.addEventListener(type, this.stop);
        }
        input.addEventListener('keydown', this.onKey);
        input.addEventListener('input', this.onInput);
        doc.addEventListener('pointerdown', this.onDocDown, true);
        this.subscription = terminal.onResize?.(() => this.place());
        this.viewport = doc.defaultView?.visualViewport ?? undefined;
        this.viewport?.addEventListener('resize', this.onViewport);
        this.viewport?.addEventListener('scroll', this.onViewport);
        container.appendChild(el);
        this.setFilter('');
        this.place();
        input.focus();
    }

    get open(): boolean {
        return this.isOpen;
    }

    setFilter(text: string): void {
        if (!this.isOpen) {
            return;
        }
        if (this.input.value !== text) {
            this.input.value = text;
        }
        const { items } = this.options;
        let found: OverlayItem[];
        if (!text) {
            found = items.slice(0, LIMIT);
        } else {
            found = fuzzyFilter(text, items, (i) => i.label, LIMIT);
            if (found.length < LIMIT) {
                const byLabel = new Set(found);
                found = found.concat(
                    fuzzyFilter(
                        text,
                        items.filter((i) => i.description && !byLabel.has(i)),
                        (i) => i.description!,
                        LIMIT - found.length,
                    ),
                );
            }
        }
        this.shown = found;
        this.list.hide();
        this.list.setItems(
            found.map((item, i) => ({
                id: String(i),
                label: oneLine(item.label),
                description: item.description && oneLine(item.description),
                kind: item.kind,
            })),
        );
        this.empty.hidden = found.length > 0;
        if (found.length) {
            this.list.show();
            this.list.move(1);
        }
        this.place();
        this.sync();
    }

    /** Moves the selection down, wrapping */
    next(): void {
        this.list.move(1);
        this.sync();
    }

    /** Removes everything, gives the focus back to the terminal, calls `onClose` once. */
    close(options?: { focus?: boolean }): void {
        if (!this.isOpen) {
            return;
        }
        this.isOpen = false;
        this.doc.removeEventListener('pointerdown', this.onDocDown, true);
        this.input.removeEventListener('keydown', this.onKey);
        this.input.removeEventListener('input', this.onInput);
        for (const type of STOPPED) {
            this.element.removeEventListener(type, this.stop);
        }
        this.subscription?.dispose();
        this.viewport?.removeEventListener('resize', this.onViewport);
        this.viewport?.removeEventListener('scroll', this.onViewport);
        this.list.destroy();
        this.element.remove();
        if (options?.focus !== false) {
            this.options.terminal.focus();
        }
        this.options.onClose();
    }

    private readonly onInput = (): void => this.setFilter(this.input.value);

    private accept(shown: OverlayItem): void {
        const item = this.shown[Number(shown.id)];
        try {
            if (item) {
                this.options.onAccept(item);
            }
        } finally {
            this.close();
        }
    }

    private readonly onViewport = (): void => this.place();

    /** The input names the selected row for screen readers. */
    private sync(): void {
        const id = this.list.element.getAttribute('aria-activedescendant');
        if (id) {
            this.input.setAttribute('aria-activedescendant', id);
        } else {
            this.input.removeAttribute('aria-activedescendant');
        }
    }

    private place(): void {
        if (!this.isOpen) {
            return;
        }
        const { container } = this.options;
        const rect = container.getBoundingClientRect();
        const view = this.doc.defaultView;
        const vv = this.viewport;
        const box = placeInVisible(
            { width: 0, height: 0 },
            {
                width: container.clientWidth,
                height: container.clientHeight,
                top: rect.top,
            },
            {
                top: vv?.offsetTop ?? 0,
                height: vv?.height ?? view?.innerHeight ?? container.clientHeight,
            },
        );
        const s = this.element.style;
        s.left = `${box.left}px`;
        s.top = `${box.top}px`;
        s.width = `${box.width}px`;
        // The list takes what the frame leaves (title, input and hint are its chrome), at least two rows
        const lineHeight = parseFloat(s.lineHeight) || 18;
        const listHeight = this.list.visible ? this.list.element.offsetHeight : 0;
        const chrome = this.element.offsetHeight - listHeight;
        this.list.placeAt({
            left: 0,
            top: 0,
            maxWidth: box.width,
            maxHeight: Math.max(2 * lineHeight, box.maxHeight - chrome),
        });
    }
}
