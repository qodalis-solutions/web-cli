import { hideTabPosition, CliPanelController, CliPanelSnapshot, floatingStyle, isFloatingDragTarget, panelRootAttributes, panelWrapperClass, panelWrapperStyle, showFloatingGrip, floatingHeaderPointerDown } from '../lib';

const RECT_KEY = 'cli-panel-floating-rect';

let viewport = { width: 1440, height: 900 };

function create(config: object = { position: 'floating', isCollapsed: false }, persist = false) {
    return new CliPanelController({
        config,
        persistPosition: persist,
        persistTheme: false,
        viewport: () => viewport,
    });
}

function pointer(type: string, clientX: number, clientY: number) {
    document.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
}

describe('floating panel', () => {
    beforeEach(() => {
        viewport = { width: 1440, height: 900 };
        localStorage.removeItem(RECT_KEY);
        localStorage.removeItem('cli-panel-position');
    });
    afterEach(() => {
        localStorage.removeItem(RECT_KEY);
        localStorage.removeItem('cli-panel-position');
    });

    it('starts at the default rectangle', () => {
        const s = create().getSnapshot();
        expect(s.position).toBe('floating');
        expect(s.effectivePosition).toBe('floating');
        expect(s.floatingRect).toEqual({ left: 696, top: 456, width: 720, height: 420 });
        expect(s.isHorizontal).toBe(false);
    });

    it('takes the initial size from the config', () => {
        const s = create({ position: 'floating', floating: { width: 500, height: 300 } }).getSnapshot();
        expect(s.floatingRect).toEqual({ left: 916, top: 576, width: 500, height: 300 });
    });

    it('has no rectangle while docked', () => {
        const s = create({ position: 'bottom' }).getSnapshot();
        expect(s.effectivePosition).toBe('bottom');
        expect(s.floatingRect).toBeUndefined();
    });

    it('moves with the pointer, saves on release and ends the drag', () => {
        const c = create(undefined, true);
        c.startFloatingMove({ clientX: 800, clientY: 600 });
        expect(c.getSnapshot().floatingDragging).toBe(true);
        expect(document.body.classList.contains('cli-panel-floating-dragging')).toBe(true);
        pointer('pointermove', 700, 550);
        expect(c.getSnapshot().floatingRect).toEqual({ left: 596, top: 406, width: 720, height: 420 });
        expect(localStorage.getItem(RECT_KEY)).toBeNull();
        pointer('pointerup', 700, 550);
        const s = c.getSnapshot();
        expect(s.floatingDragging).toBe(false);
        expect(document.body.classList.contains('cli-panel-floating-dragging')).toBe(false);
        expect(JSON.parse(localStorage.getItem(RECT_KEY)!)).toEqual({ left: 596, top: 406, width: 720, height: 420 });
        // a move after the release does nothing
        pointer('pointermove', 0, 0);
        expect(c.getSnapshot().floatingRect).toEqual(s.floatingRect);
        c.destroy();
    });

    it('cannot be dragged out of the viewport', () => {
        const c = create();
        c.startFloatingMove({ clientX: 800, clientY: 600 });
        pointer('pointermove', -5000, -5000);
        expect(c.getSnapshot().floatingRect).toEqual({ left: 0, top: 0, width: 720, height: 420 });
        pointer('pointermove', 9000, 9000);
        expect(c.getSnapshot().floatingRect).toEqual({ left: 720, top: 480, width: 720, height: 420 });
        pointer('pointerup', 0, 0);
        c.destroy();
    });

    it('resizes from the grip', () => {
        const c = create();
        c.startFloatingResize({ clientX: 1400, clientY: 850 });
        pointer('pointermove', 1480, 890);
        expect(c.getSnapshot().floatingRect).toEqual({ left: 696, top: 456, width: 744, height: 444 });
        pointer('pointerup', 1480, 890);
        c.destroy();
    });

    it('does not resize while collapsed, or when resizable is off', () => {
        const collapsed = create({ position: 'floating', isCollapsed: true });
        collapsed.startFloatingResize({ clientX: 0, clientY: 0 });
        expect(collapsed.getSnapshot().floatingDragging).toBe(false);
        const fixed = create({ position: 'floating', isCollapsed: false, resizable: false });
        fixed.startFloatingResize({ clientX: 0, clientY: 0 });
        expect(fixed.getSnapshot().floatingDragging).toBe(false);
    });

    it('moves back inside when the window shrinks (Review Focus 2)', () => {
        const c = create();
        viewport = { width: 1000, height: 600 };
        window.dispatchEvent(new Event('resize'));
        const r = c.getSnapshot().floatingRect!;
        expect(r.left + r.width).toBeLessThanOrEqual(1000);
        expect(r.top + r.height).toBeLessThanOrEqual(600);
        expect(r).toEqual({ left: 256, top: 156, width: 720, height: 420 });
        c.destroy();
    });

    it('docks at the bottom under 640px and floats again when the window is wide (Review Focus 3)', () => {
        const c = create();
        viewport = { width: 500, height: 800 };
        window.dispatchEvent(new Event('resize'));
        let s = c.getSnapshot();
        expect(s.position).toBe('floating');
        expect(s.effectivePosition).toBe('bottom');
        expect(s.floatingRect).toBeUndefined();
        expect(s.isHorizontal).toBe(false);
        expect(panelRootAttributes(s)['data-position']).toBe('bottom');
        expect(floatingStyle(s)).toEqual({});
        viewport = { width: 800, height: 700 };
        window.dispatchEvent(new Event('resize'));
        s = c.getSnapshot();
        expect(s.effectivePosition).toBe('floating');
        expect(s.floatingRect).toBeDefined();
        c.destroy();
    });

    it('ignores a drag on a docked panel', () => {
        const c = create({ position: 'bottom' });
        c.startFloatingMove({ clientX: 1, clientY: 1 });
        expect(c.getSnapshot().floatingDragging).toBe(false);
    });

    it('uses the saved rectangle when switching from a docked position', () => {
        localStorage.setItem(RECT_KEY, JSON.stringify({ left: 100, top: 120, width: 500, height: 330 }));
        const c = create({ position: 'bottom', isCollapsed: false }, true);
        expect(c.getSnapshot().floatingRect).toBeUndefined();
        c.setPosition('floating');
        expect(c.getSnapshot().floatingRect).toEqual({ left: 100, top: 120, width: 500, height: 330 });
        c.destroy();
    });

    it('uses the default rectangle when switching with nothing saved', () => {
        const c = create({ position: 'bottom' });
        c.setPosition('floating');
        expect(c.getSnapshot().floatingRect).toEqual({ left: 696, top: 456, width: 720, height: 420 });
    });

    it('clamps a corrupt or oversized saved rectangle and never throws (Review Focus 5)', () => {
        for (const raw of ['garbage', '{"left":-300,"top":-300,"width":-10,"height":0}', '{"left":5,"top":5,"width":90000,"height":90000}', '{"left":1e999,"top":1,"width":1,"height":1}']) {
            localStorage.setItem(RECT_KEY, raw);
            const s = create({ position: 'floating' }, true).getSnapshot();
            const r = s.floatingRect!;
            expect(r.left).toBeGreaterThanOrEqual(0);
            expect(r.top).toBeGreaterThanOrEqual(0);
            expect(r.left + r.width).toBeLessThanOrEqual(1440);
            expect(r.top + r.height).toBeLessThanOrEqual(900);
            expect(r.width).toBeGreaterThanOrEqual(320);
            expect(r.height).toBeGreaterThanOrEqual(200);
        }
    });

    it('maximizes to the viewport and restores to its rectangle', () => {
        const c = create();
        const before = c.getSnapshot().floatingRect;
        c.maximize();
        expect(c.getSnapshot().maximized).toBe(true);
        expect(c.getSnapshot().floatingRect).toEqual({ left: 0, top: 0, width: 1440, height: 900 });
        expect(panelRootAttributes(c.getSnapshot())['data-state']).toBe('maximized');
        c.restore();
        expect(c.getSnapshot().maximized).toBe(false);
        expect(c.getSnapshot().floatingRect).toEqual(before);
        // the docked size memory is untouched
        expect(c.getSnapshot().height).toBe(600);
    });

    it('does not start a drag while maximized', () => {
        const c = create();
        c.maximize();
        c.startFloatingMove({ clientX: 1, clientY: 1 });
        expect(c.getSnapshot().floatingDragging).toBe(false);
    });

    it('collapses to the header, keeping left, top and width', () => {
        const c = create();
        c.collapse();
        const s = c.getSnapshot();
        expect(s.collapsed).toBe(true);
        const style = floatingStyle(s);
        expect(style['left']).toBe('696px');
        expect(style['top']).toBe('456px');
        expect(style['width']).toBe('720px');
        expect(style['height']).toBe('var(--cli-panel-header-size, 48px)');
        expect(showFloatingGrip(s)).toBe(false);
    });

    it('removes the document listeners when destroyed during a drag', () => {
        const c = create();
        const remove = spyOn(document, 'removeEventListener').and.callThrough();
        c.startFloatingMove({ clientX: 10, clientY: 10 });
        c.destroy();
        const removed = remove.calls.allArgs().map((a) => a[0]);
        expect(removed).toContain('pointermove');
        expect(removed).toContain('pointerup');
        expect(removed).toContain('pointercancel');
        expect(document.body.classList.contains('cli-panel-floating-dragging')).toBe(false);
        const rect = c.getSnapshot().floatingRect;
        pointer('pointermove', 0, 0);
        expect(c.getSnapshot().floatingRect).toEqual(rect);
    });

    it('stops listening to the window after destroy', () => {
        const c = create();
        c.destroy();
        const snapshot = c.getSnapshot();
        viewport = { width: 500, height: 800 };
        window.dispatchEvent(new Event('resize'));
        expect(c.getSnapshot()).toBe(snapshot);
    });

    it('has no edge resize: a press on the panel resize bar does nothing', () => {
        const c = create();
        c.startPanelResize(0, 0);
        expect(c.getSnapshot().panelResizing).toBe(false);
    });

    it('places menus with the effective position (bottom on a narrow window)', () => {
        const c = create();
        viewport = { width: 500, height: 800 };
        window.dispatchEvent(new Event('resize'));
        const anchor = document.createElement('button');
        spyOn(anchor, 'getBoundingClientRect').and.returnValue({ top: 700, bottom: 730, left: 400, right: 430 } as DOMRect);
        c.toggleHeaderMenu(anchor);
        expect(c.getSnapshot().headerMenuStyle['bottom']).toBeDefined();
        c.destroy();
    });
});

describe('floating panel: hide tab, position list, maximized', () => {
    beforeEach(() => {
        viewport = { width: 1440, height: 900 };
        localStorage.clear();
    });

    it('sends the hide tab to the bottom edge for a floating panel', () => {
        const c = create();
        expect(hideTabPosition(c.getSnapshot())).toBe('bottom');
        c.setPosition('left');
        expect(hideTabPosition(c.getSnapshot())).toBe('left');
        c.destroy();
    });

    function anchorAt(top: number) {
        const anchor = document.createElement('button');
        spyOn(anchor, 'getBoundingClientRect').and.returnValue({ top, bottom: top + 30, left: 1200, right: 1230 } as DOMRect);
        return anchor;
    }

    it('opens the position list below the button of a floating panel near the top', () => {
        const c = create();
        c.togglePositionDropdown(anchorAt(30));
        const style = c.getSnapshot().positionDropdownStyle;
        expect(style['top']).toBe('calc(100% + 4px)');
        expect(style['bottom']).toBe('auto');
        c.destroy();
    });

    it('opens the position list above the button of a floating panel near the bottom', () => {
        const c = create();
        c.togglePositionDropdown(anchorAt(800));
        const style = c.getSnapshot().positionDropdownStyle;
        expect(style['bottom']).toBe('calc(100% + 4px)');
        expect(style['top']).toBe('auto');
        c.togglePositionDropdown();
        expect(c.getSnapshot().positionDropdownOpen).toBe(false);
        c.destroy();
    });

    it('restores a maximized floating panel before it docks', () => {
        const c = create();
        c.maximize();
        c.setPosition('bottom');
        const s = c.getSnapshot();
        expect(s.maximized).toBe(false);
        expect(s.height).toBe(600);
        expect(s.effectivePosition).toBe('bottom');
        c.destroy();
    });

    it('restores a maximized docked panel before it floats', () => {
        const c = create({ position: 'bottom', isCollapsed: false });
        c.maximize();
        expect(c.getSnapshot().height).toBe(900);
        c.setPosition('floating');
        const s = c.getSnapshot();
        expect(s.maximized).toBe(false);
        expect(s.height).toBe(600);
        expect(s.floatingRect).toEqual({ left: 696, top: 456, width: 720, height: 420 });
        c.destroy();
    });

    it('keeps a maximized panel maximized when the position stays a dock', () => {
        const c = create({ position: 'bottom', isCollapsed: false });
        c.maximize();
        c.setPosition('top');
        expect(c.getSnapshot().maximized).toBe(true);
        c.destroy();
    });

    it('restores a maximized floating panel when the window drops under 640px, and again when it is wide', () => {
        const c = create();
        c.maximize();
        viewport = { width: 500, height: 800 };
        window.dispatchEvent(new Event('resize'));
        let s = c.getSnapshot();
        expect(s.effectivePosition).toBe('bottom');
        expect(s.maximized).toBe(false);
        expect(s.height).toBe(600);
        c.maximize();
        viewport = { width: 900, height: 800 };
        window.dispatchEvent(new Event('resize'));
        s = c.getSnapshot();
        expect(s.effectivePosition).toBe('floating');
        expect(s.maximized).toBe(false);
        expect(s.height).toBe(600);
        c.destroy();
    });
});

describe('floating view helpers', () => {
    function snap(patch: Partial<CliPanelSnapshot>): CliPanelSnapshot {
        return {
            position: 'floating',
            effectivePosition: 'floating',
            floatingRect: { left: 10, top: 20, width: 400, height: 300 },
            floatingDragging: false,
            collapsed: false,
            maximized: false,
            hidden: false,
            resizable: true,
            isHorizontal: false,
            height: 600,
            width: 400,
            keyboardInset: 0,
            visibleHeight: 0,
            themeStyles: {},
            ctrlModifier: 'off',
            ...patch,
        } as CliPanelSnapshot;
    }

    it('gives the rectangle as pixels, over the docked size', () => {
        const style = panelWrapperStyle(snap({}));
        expect(style['left']).toBe('10px');
        expect(style['top']).toBe('20px');
        expect(style['width']).toBe('400px');
        expect(style['height']).toBe('300px');
    });

    it('is empty for a docked panel', () => {
        expect(floatingStyle(snap({ effectivePosition: 'bottom', floatingRect: undefined }))).toEqual({});
    });

    it('marks the wrapper while dragging', () => {
        expect(panelWrapperClass(snap({ floatingDragging: true }))).toContain('cli-panel--dragging');
        expect(panelWrapperClass(snap({}))).not.toContain('cli-panel--dragging');
    });

    it('shows the grip only when floating, resizable, open and not maximized', () => {
        expect(showFloatingGrip(snap({}))).toBe(true);
        expect(showFloatingGrip(snap({ resizable: false }))).toBe(false);
        expect(showFloatingGrip(snap({ collapsed: true }))).toBe(false);
        expect(showFloatingGrip(snap({ maximized: true }))).toBe(false);
        expect(showFloatingGrip(snap({ effectivePosition: 'bottom' }))).toBe(false);
    });

    describe('isFloatingDragTarget (Review Focus 4)', () => {
        let host: HTMLElement;
        beforeEach(() => {
            host = document.createElement('div');
            host.innerHTML = `
              <div class="cli-panel-header"><div class="cli-panel-header-content" id="bare">
                <p class="cli-panel-title"><span id="title">CLI</span></p>
                <div class="cli-panel-status-indicators"><span id="status">ok</span></div>
                <div class="cli-panel-action-buttons"><button id="btn"><svg id="icon"></svg></button></div>
                <ul><li class="cli-panel-tab" id="tab"><span id="tabtitle">t</span></li></ul>
                <input id="rename" /><div role="menu"><div role="menuitem" id="item"></div></div><a id="link" href="#"></a>
              </div></div>`;
            document.body.appendChild(host);
        });
        afterEach(() => host.remove());

        it('is true on the bare header and the title', () => {
            expect(isFloatingDragTarget(host.querySelector('#bare')!)).toBe(true);
            expect(isFloatingDragTarget(host.querySelector('#title')!)).toBe(true);
        });

        it('is false in buttons, tabs, fields, menus, links and the status capsule', () => {
            for (const id of ['btn', 'icon', 'tab', 'tabtitle', 'rename', 'item', 'link', 'status']) {
                expect(isFloatingDragTarget(host.querySelector('#' + id)!)).withContext(id).toBe(false);
            }
        });

        it('starts a move only from the bare header with the primary button', () => {
            const controller = { startFloatingMove: jasmine.createSpy('move') } as unknown as CliPanelController;
            const s = snap({});
            floatingHeaderPointerDown(controller, s, { target: host.querySelector('#btn'), clientX: 1, clientY: 2, button: 0 });
            expect(controller.startFloatingMove).not.toHaveBeenCalled();
            floatingHeaderPointerDown(controller, s, { target: host.querySelector('#bare'), clientX: 1, clientY: 2, button: 2 });
            expect(controller.startFloatingMove).not.toHaveBeenCalled();
            floatingHeaderPointerDown(controller, snap({ maximized: true }), { target: host.querySelector('#bare'), clientX: 1, clientY: 2, button: 0 });
            expect(controller.startFloatingMove).not.toHaveBeenCalled();
            floatingHeaderPointerDown(controller, s, { target: host.querySelector('#bare'), clientX: 1, clientY: 2, button: 0 });
            expect(controller.startFloatingMove).toHaveBeenCalledTimes(1);
        });
    });
});

describe('floating panel and the on-screen keyboard', () => {
    let vv: { height: number; listeners: Record<string, () => void> };

    beforeEach(() => {
        viewport = { width: 820, height: window.innerHeight };
        localStorage.removeItem(RECT_KEY);
        localStorage.removeItem('cli-panel-position');
        vv = { height: window.innerHeight, listeners: {} };
        spyOnProperty(window, 'visualViewport').and.returnValue({
            get height() {
                return vv.height;
            },
            offsetTop: 0,
            addEventListener: (type: string, fn: () => void) => (vv.listeners[type] = fn),
            removeEventListener: () => undefined,
        } as unknown as VisualViewport);
    });

    it('keeps the window above the keyboard without changing the stored rectangle', () => {
        const c = create();
        c.subscribe(() => undefined);
        const before = c.getSnapshot().floatingRect!;
        expect(before.top + before.height).toBeLessThanOrEqual(viewport.height);

        vv.height = viewport.height - 300;
        vv.listeners['resize']();
        const open = c.getSnapshot().floatingRect!;
        expect(c.getSnapshot().keyboardInset).toBe(300);
        expect(open.top + open.height).toBeLessThanOrEqual(viewport.height - 300);

        vv.height = viewport.height;
        vv.listeners['resize']();
        expect(c.getSnapshot().floatingRect).toEqual(before);
        c.destroy();
    });
});
