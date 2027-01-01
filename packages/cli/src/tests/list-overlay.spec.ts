import { ListOverlay, OverlayItem } from '../lib/overlays/list-overlay';
import {
    ensureOverlayStyles,
    themeVariables,
} from '../lib/overlays/overlay-style';

const items = (n: number): OverlayItem[] =>
    Array.from({ length: n }, (_, i) => ({
        id: `i${i}`,
        label: `item${i}`,
        description: `desc${i}`,
    }));

describe('ListOverlay', () => {
    let containers: HTMLElement[];
    let overlays: ListOverlay[];
    let accepted: OverlayItem[];
    let dismissed: number;

    let terminalOptions: any;

    const make = (maxRows = 8): ListOverlay => {
        const container = document.createElement('div');
        container.style.cssText = 'position:relative;width:600px;height:400px';
        document.body.appendChild(container);
        containers.push(container);
        const o = new ListOverlay({
            container,
            terminal: { options: terminalOptions, focus: () => {} } as any,
            maxRows,
            label: 'Suggestions',
            onAccept: (i) => accepted.push(i),
            onDismiss: () => dismissed++,
        });
        overlays.push(o);
        return o;
    };
    const pointer = (
        type: string,
        target: Element,
        pointerType = 'mouse',
        x = 0,
        y = 0,
    ) => {
        const event = new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerType,
            clientX: x,
            clientY: y,
        });
        target.dispatchEvent(event);
        return event;
    };
    const down = (target: Element) => pointer('pointerdown', target);
    const rows = (o: ListOverlay) =>
        Array.from(o.element.querySelectorAll('[role=option]'));

    beforeEach(() => {
        terminalOptions = { theme: {} };
        containers = [];
        overlays = [];
        accepted = [];
        dismissed = 0;
    });
    afterEach(() => {
        overlays.forEach((o) => o.destroy());
        containers.forEach((c) => c.remove());
    });

    it('renders one option per item with label and description text', () => {
        const o = make();
        o.setItems(items(3));
        expect(o.element.getAttribute('role')).toBe('listbox');
        expect(rows(o).length).toBe(3);
        expect(rows(o)[1].textContent).toContain('item1');
        expect(rows(o)[1].textContent).toContain('desc1');
    });

    it('shows markup in a label as text', () => {
        const o = make();
        o.setItems([{ id: 'x', label: '<img src=x onerror=alert(1)>' }]);
        expect(o.element.querySelector('img')).toBeNull();
        expect(rows(o)[0].textContent).toBe('<img src=x onerror=alert(1)>');
    });

    it('moves and wraps', () => {
        const o = make();
        o.setItems(items(3));
        o.move(1);
        expect(o.selectedIndex).toBe(0);
        o.move(1);
        o.move(1);
        o.move(1);
        expect(o.selectedIndex).toBe(0);
        o.selectedIndex = -1;
        const p = make();
        p.setItems(items(3));
        p.move(-1);
        expect(p.selectedIndex).toBe(2);
    });

    it('sets aria-activedescendant to the selected row', () => {
        const o = make();
        o.setItems(items(3));
        o.move(1);
        o.move(1);
        expect(o.element.getAttribute('aria-activedescendant')).toBe(
            rows(o)[1].id,
        );
    });

    it('keeps the selection when its id is still present', () => {
        const o = make();
        o.setItems(items(3));
        o.move(1);
        o.move(1);
        o.setItems(items(3).slice(1));
        expect(o.selectedIndex).toBe(0);
        o.setItems([{ id: 'zzz', label: 'z' }]);
        expect(o.selectedIndex).toBe(-1);
    });

    it('accepts the first item when none is selected', () => {
        const o = make();
        o.setItems(items(3));
        expect(o.accept()).toBeTrue();
        expect(accepted[0].id).toBe('i0');
        o.setItems([]);
        expect(o.accept()).toBeFalse();
    });

    it('scrolls after maxRows and keeps the selection visible', () => {
        const o = make(8);
        o.setItems(items(20));
        o.show();
        expect(o.element.getBoundingClientRect().height).toBeLessThan(20 * 18);
        expect(o.element.scrollHeight).toBeGreaterThan(o.element.clientHeight);
        for (let i = 0; i < 10; i++) {
            o.move(1);
        }
        const er = o.element.getBoundingClientRect();
        const rr = rows(o)[9].getBoundingClientRect();
        expect(rr.top).toBeGreaterThanOrEqual(er.top - 1);
        expect(rr.bottom).toBeLessThanOrEqual(er.bottom + 1);
    });

    it('accepts on pointerdown on a row and dismisses outside', () => {
        const o = make();
        o.setItems(items(4));
        o.show();
        down(rows(o)[2]);
        expect(accepted.map((i) => i.id)).toEqual(['i2']);
        expect(dismissed).toBe(0);
        down(document.body);
        expect(dismissed).toBe(1);
    });

    it('accepts a touch only when it ends where it began', () => {
        const o = make();
        o.setItems(items(4));
        o.show();
        const row = rows(o)[1];
        pointer('pointerdown', row, 'touch', 10, 10);
        pointer('pointerup', row, 'touch', 10, 40);
        expect(accepted.length).toBe(0);
        pointer('pointerdown', row, 'touch', 10, 10);
        pointer('pointerup', row, 'touch', 12, 11);
        expect(accepted.map((i) => i.id)).toEqual(['i1']);
    });

    it('does not accept a cancelled touch', () => {
        const o = make();
        o.setItems(items(2));
        o.show();
        const row = rows(o)[0];
        pointer('pointerdown', row, 'touch', 1, 1);
        pointer('pointercancel', row, 'touch', 1, 1);
        pointer('pointerup', row, 'touch', 1, 1);
        expect(accepted.length).toBe(0);
    });

    it('keeps the focus where it was on a row click', () => {
        const o = make();
        const input = document.createElement('textarea');
        containers[0].appendChild(input);
        o.setItems(items(2));
        o.show();
        input.focus();
        const row = rows(o)[0];
        const downEvent = pointer('pointerdown', row);
        const mouseDown = new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
        });
        row.dispatchEvent(mouseDown);
        row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(downEvent.defaultPrevented).toBeTrue();
        expect(mouseDown.defaultPrevented).toBeTrue();
        expect(document.activeElement).toBe(input);
    });

    it('shows control characters and escape sequences as nothing', () => {
        const o = make();
        o.setItems([
            {
                id: 'a',
                label: '\x1b[31mred',
                description: 'x\x07y\x1b]0;t\x07z',
            },
        ]);
        expect(rows(o)[0].textContent).toBe('redxyz');
    });

    it('hides when the items are removed and keeps the live region outside the list', () => {
        const o = make();
        o.setItems(items(2));
        o.show();
        expect(o.element.querySelector('[aria-live]')).toBeNull();
        expect(
            o.element.parentElement!.querySelector('[aria-live]'),
        ).not.toBeNull();
        o.setItems([]);
        expect(o.visible).toBeFalse();
    });

    it('limits its height to the room it is given', () => {
        const o = make(8);
        o.setItems(items(20));
        o.show();
        o.placeAt({ left: 0, top: 0, maxHeight: 54 });
        expect(o.element.getBoundingClientRect().height).toBe(54);
        expect(o.natural().height).toBe(144);
    });

    it('removes everything on destroy', () => {
        const o = make();
        o.setItems(items(2));
        o.show();
        o.destroy();
        expect(o.element.isConnected).toBeFalse();
        down(document.body);
        expect(dismissed).toBe(0);
    });

    it('keeps two overlays independent', () => {
        const a = make();
        const b = make();
        a.setItems(items(2));
        b.setItems(items(3));
        a.show();
        b.show();
        a.move(1);
        expect(b.selectedIndex).toBe(-1);
        a.destroy();
        expect(b.element.isConnected).toBeTrue();
        down(document.body);
        expect(dismissed).toBe(1);
    });

    it('injects the stylesheet once', () => {
        ensureOverlayStyles(document);
        ensureOverlayStyles(document);
        expect(
            document.querySelectorAll('style[data-qodalis-cli-overlay]').length,
        ).toBe(1);
    });

    it('uses theme colours only when they are hex or rgb()', () => {
        const v = themeVariables({
            background: 'red',
            foreground: '#ffffff',
            selectionBackground: 'url(x)',
            cyan: 'rgba(1, 2, 3, 0.5)',
        });
        // background is not usable: the pair falls back
        expect(v['--_cli-overlay-text']).toBe('#d4d4d4');
        expect(v['--_cli-overlay-selected-bg']).toBe('rgba(128,128,128,.3)');
        expect(v['--_cli-overlay-accent']).toBe('rgba(1, 2, 3, 0.5)');
        expect(
            themeVariables({ background: '#000', foreground: '#ffff' })[
                '--_cli-overlay-text'
            ],
        ).toBe('#ffff');
    });

    it('takes its font from the terminal and sizes the rows from it', () => {
        terminalOptions = { theme: {}, fontSize: 20, fontFamily: 'Foo Mono' };
        const o = make(8);
        o.setItems(items(20));
        o.show();
        // 0.85 of 20, rounded; the row is 1.5 times that
        expect(o.element.style.fontSize).toBe('17px');
        expect(o.element.style.fontFamily).toContain('Foo Mono');
        expect(rows(o)[0].getBoundingClientRect().height).toBe(26);
        expect(o.element.getBoundingClientRect().height).toBe(8 * 26);
    });

    it('uses at least 12 px and follows a font size change while open', () => {
        terminalOptions = { theme: {}, fontSize: 14 };
        const o = make(8);
        o.setItems(items(20));
        o.show();
        expect(o.element.style.fontSize).toBe('12px');
        expect(o.natural().height).toBe(8 * 18);
        terminalOptions.fontSize = 20;
        expect(o.natural().height).toBe(8 * 26);
        expect(o.element.style.fontSize).toBe('17px');
    });

    it('starts every description at the same column', () => {
        const o = make();
        o.setItems([
            { id: 'a', label: 'pkg', description: 'Packages' },
            { id: 'b', label: 'pkill-long-name', description: 'Stop' },
        ]);
        o.show();
        const lefts = Array.from(
            o.element.querySelectorAll('.qd-overlay-desc'),
        ).map((d) => d.getBoundingClientRect().left);
        expect(lefts.length).toBe(2);
        expect(lefts[0]).toBe(lefts[1]);
        const labels = Array.from(
            o.element.querySelectorAll('.qd-overlay-label'),
        ).map((d) => d.getBoundingClientRect().left);
        expect(lefts[0]).toBeGreaterThan(labels[0] + 40);
    });

    it('truncates a label that is wider than 45% of the list', () => {
        const o = make();
        o.setItems([{ id: 'a', label: 'x'.repeat(200), description: 'd' }]);
        o.show();
        o.placeAt({ left: 0, top: 0, maxWidth: 400 });
        const label = o.element.querySelector(
            '.qd-overlay-label',
        ) as HTMLElement;
        expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(181);
    });

    it('lets a label take the whole row when no item has a description', () => {
        const o = make();
        const long = 'x'.repeat(70);
        o.setItems([{ id: 'a', label: long }]);
        o.show();
        o.placeAt({ left: 0, top: 0, maxWidth: 600, width: 600 });
        const label = o.element.querySelector('.qd-overlay-label') as HTMLElement;
        expect(label.getBoundingClientRect().width).toBeGreaterThan(600 * 0.45 + 20);
        o.setItems([{ id: 'a', label: long, description: 'd' }]);
        expect(label.isConnected).toBeFalse();
        const capped = o.element.querySelector('.qd-overlay-label') as HTMLElement;
        expect(capped.getBoundingClientRect().width).toBeLessThanOrEqual(600 * 0.45 + 1);
    });
});
