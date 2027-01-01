import { Terminal } from '@xterm/xterm';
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

    it('does not accept while an IME composition is active (I2)', () => {
        open([entry('one')]);
        key('Enter', { isComposing: true });
        key('Enter', { keyCode: 229 });
        key('Escape', { isComposing: true });
        expect(accepted.length).toBe(0);
        expect(picker.open).toBeTrue();
    });

    it('stays inside a short container (M2)', () => {
        container.style.height = '250px';
        container.style.width = '600px';
        open(Array.from({ length: 200 }, (_, i) => entry(`item ${i}`)));
        const frame = picker.element.getBoundingClientRect();
        const box = container.getBoundingClientRect();
        expect(frame.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
        expect(rows().length).toBe(200);
    });

    it('exposes the combobox state to screen readers (M4)', () => {
        open([entry('one'), entry('two')]);
        const list = container.querySelector('[role=listbox]') as HTMLElement;
        expect(picker.input.getAttribute('role')).toBe('combobox');
        expect(picker.input.getAttribute('aria-expanded')).toBe('true');
        expect(picker.input.getAttribute('aria-controls')).toBe(list.id);
        expect(picker.input.getAttribute('aria-activedescendant')).toBe(
            rows()[0].id,
        );
        key('ArrowDown');
        expect(picker.input.getAttribute('aria-activedescendant')).toBe(
            rows()[1].id,
        );
    });

    it('runs close even when onAccept throws (M3)', () => {
        picker = new Picker({
            container,
            terminal,
            title: 'History',
            hint: '',
            emptyText: '',
            filterLabel: '',
            items: [entry('one')],
            onAccept: () => {
                throw new Error('boom');
            },
            onClose: () => closed++,
        });
        // An error in a listener is reported, not thrown to the dispatcher: call the accept path directly
        expect(() => (picker as any).list.accept()).toThrow();
        expect(picker.open).toBeFalse();
    });

    it('does not focus the terminal when closed for a destroy (M8)', () => {
        open([entry('one')]);
        picker.close({ focus: false });
        expect(focus).not.toHaveBeenCalled();
        expect(closed).toBe(1);
    });

    describe('in a real xterm terminal (I1)', () => {
        let real: Terminal;
        let host: HTMLElement;

        beforeEach(() => {
            host = document.createElement('div');
            host.style.cssText = 'width:800px;height:400px';
            document.body.appendChild(host);
            real = new Terminal({ cols: 80, rows: 20 });
            real.open(host);
        });
        afterEach(() => {
            picker?.close();
            real.dispose();
            host.remove();
        });

        const openReal = () =>
            (picker = new Picker({
                container: real.element!,
                terminal: real,
                title: 'History',
                hint: 'h',
                emptyText: 'e',
                filterLabel: 'f',
                items: Array.from({ length: 50 }, (_, i) => entry(`item ${i}`)),
                onAccept: () => {},
                onClose: () => {},
            }));

        it('keeps the focus in the input when it, the frame or the hint is clicked', () => {
            openReal();
            for (const target of [
                picker.input,
                picker.element,
                picker.element.querySelector('.qd-picker-hint')!,
                picker.element.querySelector('.qd-picker-title')!,
            ]) {
                target.dispatchEvent(
                    new MouseEvent('mousedown', {
                        bubbles: true,
                        cancelable: true,
                    }),
                );
                target.dispatchEvent(
                    new MouseEvent('click', { bubbles: true }),
                );
                expect(document.activeElement).toBe(picker.input);
            }
        });

        it('does not let wheel and touch events reach the terminal', () => {
            openReal();
            const seen: string[] = [];
            for (const type of ['wheel', 'touchstart', 'touchmove', 'contextmenu']) {
                real.element!.addEventListener(type, () => seen.push(type));
            }
            const list = picker.element.querySelector('[role=listbox]')!;
            list.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
            list.dispatchEvent(new Event('touchstart', { bubbles: true }));
            list.dispatchEvent(new Event('touchmove', { bubbles: true }));
            picker.input.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true }),
            );
            expect(seen).toEqual([]);
        });
    });
});
