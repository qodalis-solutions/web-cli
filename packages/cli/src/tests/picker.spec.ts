import { Picker } from '../lib/overlays/picker';
import { OverlayItem } from '../lib/overlays/list-overlay';

const entry = (label: string, description?: string): OverlayItem => ({
    id: label,
    label,
    description,
});

describe('Picker', () => {
    let parent: HTMLElement;
    let container: HTMLElement;
    let focus: jasmine.Spy;
    let resize: (() => void) | undefined;
    let disposed: number;
    let terminal: any;
    let accepted: OverlayItem[];
    let closed: number;
    let picker: Picker;

    const open = (items: OverlayItem[]) =>
        (picker = new Picker({
            container,
            terminal,
            title: 'History',
            hint: 'Enter insert · Esc close',
            emptyText: 'No matches',
            filterLabel: 'Filter',
            items,
            onAccept: (i) => accepted.push(i),
            onClose: () => closed++,
        }));
    const rows = () =>
        Array.from(container.querySelectorAll('[role=option]')) as HTMLElement[];
    const selected = () =>
        rows().findIndex((r) => r.getAttribute('aria-selected') === 'true');
    const key = (k: string, extra: KeyboardEventInit = {}) =>
        picker.input.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: k,
                bubbles: true,
                cancelable: true,
                ...extra,
            }),
        );

    beforeEach(() => {
        parent = document.createElement('div');
        container = document.createElement('div');
        container.style.cssText = 'position:relative;width:800px;height:480px';
        parent.appendChild(container);
        document.body.appendChild(parent);
        focus = jasmine.createSpy('focus');
        disposed = 0;
        resize = undefined;
        terminal = {
            options: { theme: {} },
            focus,
            onResize: (cb: () => void) => {
                resize = cb;
                return { dispose: () => disposed++ };
            },
        };
        accepted = [];
        closed = 0;
    });

    afterEach(() => {
        picker?.close();
        parent.remove();
    });

    it('focuses the input and selects the first row', () => {
        open([entry('one'), entry('two')]);
        expect(document.activeElement).toBe(picker.input);
        expect(picker.element.getAttribute('role')).toBe('dialog');
        expect(picker.element.getAttribute('aria-label')).toBe('History');
        expect(rows().length).toBe(2);
        expect(selected()).toBe(0);
        expect(picker.open).toBeTrue();
    });

    it('filters best first', () => {
        open([
            entry('history search'),
            entry('server health'),
            entry('sleep 1'),
        ]);
        picker.setFilter('srv');
        expect(rows().map((r) => r.textContent)).toEqual(['server health']);
        picker.setFilter('sh');
        expect(rows()[0].textContent).toBe('server health');
        expect(selected()).toBe(0);
    });

    it('matches the description after the labels', () => {
        open([entry('alpha', 'zebra'), entry('zed'), entry('beta', 'zoo')]);
        picker.setFilter('z');
        expect(rows().map((r) => r.firstElementChild!.textContent)).toEqual([
            'zed',
            'alpha',
            'beta',
        ]);
    });

    it('shows the empty text when nothing matches', () => {
        open([entry('one')]);
        picker.setFilter('qqq');
        expect(rows().length).toBe(0);
        const empty = container.querySelector('.qd-picker-empty') as HTMLElement;
        expect(empty.hidden).toBeFalse();
        expect(empty.textContent).toBe('No matches');
        picker.setFilter('');
        expect(empty.hidden).toBeTrue();
    });

    it('filters when typing in the input', () => {
        open([entry('one'), entry('two')]);
        picker.input.value = 'tw';
        picker.input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(rows().length).toBe(1);
    });

    it('accepts the second row after Down and Enter, and closes', () => {
        open([entry('one'), entry('two')]);
        key('ArrowDown');
        key('Enter');
        expect(accepted.map((i) => i.label)).toEqual(['two']);
        expect(closed).toBe(1);
        expect(focus).toHaveBeenCalled();
    });

    it('does nothing on Enter without rows', () => {
        open([entry('one')]);
        picker.setFilter('qqq');
        key('Enter');
        expect(accepted.length).toBe(0);
        expect(picker.open).toBeTrue();
    });

    it('closes on Escape once and focuses the terminal', () => {
        open([entry('one')]);
        key('Escape');
        expect(closed).toBe(1);
        expect(focus).toHaveBeenCalledTimes(1);
        expect(picker.open).toBeFalse();
    });

    it('moves the selection with next(), wrapping, and with Ctrl+R', () => {
        open([entry('one'), entry('two')]);
        picker.next();
        expect(selected()).toBe(1);
        picker.next();
        expect(selected()).toBe(0);
        const e = key('r', { ctrlKey: true, code: 'KeyR' });
        expect(e).toBeFalse();
        expect(selected()).toBe(1);
    });

    it('stops keys at its root (Review Focus 2)', () => {
        open([entry('one')]);
        const seen: string[] = [];
        parent.addEventListener('keydown', () => seen.push('keydown'));
        parent.addEventListener('keyup', () => seen.push('keyup'));
        parent.addEventListener('input', () => seen.push('input'));
        key('a');
        picker.input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        picker.input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(seen).toEqual([]);
    });

    it('shows a multi-line entry as one row and accepts the original (Review Focus 5)', () => {
        open([entry('echo a\necho b')]);
        expect(rows().length).toBe(1);
        expect(rows()[0].textContent).toContain('\u21B5');
        key('Enter');
        expect(accepted[0].label).toBe('echo a\necho b');
    });

    it('renders a 2,000-character entry as one row', () => {
        open([entry('x'.repeat(2000))]);
        expect(rows().length).toBe(1);
        expect(rows()[0].textContent!.length).toBeLessThan(2000);
    });

    it('renders at most 200 of 500 items (Review Focus 1)', () => {
        open(Array.from({ length: 500 }, (_, i) => entry(`item ${i}`)));
        expect(rows().length).toBe(200);
        picker.setFilter('item');
        expect(rows().length).toBe(200);
    });

    it('uses textContent for labels', () => {
        open([entry('<img src=x onerror=alert(1)>')]);
        expect(container.querySelector('img')).toBeNull();
    });

    it('closes on a pointerdown outside and not on one inside', () => {
        open([entry('one')]);
        picker.input.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true }),
        );
        rows()[0].dispatchEvent(
            new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                pointerType: 'touch',
            }),
        );
        expect(picker.open).toBeTrue();
        document.body.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true }),
        );
        expect(picker.open).toBeFalse();
        expect(closed).toBe(1);
    });

    it('closes twice safely and leaves nothing behind (Review Focus 4)', () => {
        open([entry('one')]);
        picker.close();
        picker.close();
        expect(closed).toBe(1);
        expect(disposed).toBe(1);
        expect(container.querySelector('.qd-picker')).toBeNull();
        expect(container.querySelector('.qd-overlay-live')).toBeNull();
        document.body.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true }),
        );
        expect(closed).toBe(1);
    });

    it('is placed again when the terminal resizes', () => {
        open([entry('one')]);
        container.style.width = '400px';
        resize!();
        expect(picker.element.style.width).toBe('384px');
    });

    it('takes the font of the terminal', () => {
        terminal.options = { theme: {}, fontSize: 20, fontFamily: 'Fira' };
        open([entry('one')]);
        expect(picker.element.style.fontSize).toBe('17px');
        expect(picker.element.style.fontFamily).toContain('Fira');
    });
});
