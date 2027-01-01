import { ListOverlay, OverlayItem } from '../lib/overlays/list-overlay';
import { ensureOverlayStyles } from '../lib/overlays/overlay-style';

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

    const make = (maxRows = 8): ListOverlay => {
        const container = document.createElement('div');
        container.style.cssText = 'position:relative;width:600px;height:400px';
        document.body.appendChild(container);
        containers.push(container);
        const o = new ListOverlay({
            container,
            terminal: { options: { theme: {} }, focus: () => {} } as any,
            maxRows,
            label: 'Suggestions',
            onAccept: (i) => accepted.push(i),
            onDismiss: () => dismissed++,
        });
        overlays.push(o);
        return o;
    };
    const down = (target: Element) =>
        target.dispatchEvent(
            new Event('pointerdown', { bubbles: true, cancelable: true }),
        );
    const rows = (o: ListOverlay) =>
        Array.from(o.element.querySelectorAll('[role=option]'));

    beforeEach(() => {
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
});
