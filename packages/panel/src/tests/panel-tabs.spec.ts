import { CliEngine } from '@qodalis/cli';
import {
    CliPanelController,
    CliPanelControllerOptions,
    PANEL_LABELS,
    contextMenuItems,
    panelTabsStorageKey,
    runContextMenuAction,
    tabDropMarker,
    tabOverflowView,
} from '../lib';

function create(options: Partial<CliPanelControllerOptions> = {}, config = {}) {
    return new CliPanelController({
        config: { position: 'bottom', isCollapsed: false, ...config },
        persistPosition: false,
        persistTheme: false,
        viewport: () => ({ width: 1440, height: 900 }),
        ...options,
    });
}

function fakeEngine() {
    return {
        getContext: () => ({
            isExecuting: false,
            notifier: {},
            backgroundServices: { list: () => [], on: () => () => undefined },
            services: { get: () => undefined },
        }),
        getTerminal: () => ({ options: {} }),
        setTheme: () => undefined,
        clearUserTheme: () => false,
        applyUserTheme: () => true,
        destroy: jasmine.createSpy('destroy'),
        focus: jasmine.createSpy('focus'),
    } as unknown as CliEngine & { destroy: jasmine.Spy };
}

const ids = (c: CliPanelController) => c.getSnapshot().tabs.map((t) => t.id);
const titles = (c: CliPanelController) => c.getSnapshot().tabs.map((t) => t.title);

describe('panel tabs: moving', () => {
    let c: CliPanelController;
    beforeEach(() => {
        c = create();
        c.addTab();
        c.addTab();
        c.addTab();
    });
    afterEach(() => c.destroy());

    it('moves a tab and keeps ids and the active tab', () => {
        c.selectTab(2);
        c.moveTab(1, 2);
        expect(ids(c)).toEqual([2, 3, 1]);
        expect(c.getSnapshot().activeTabId).toBe(2);
        expect(titles(c)).toEqual(['Terminal 2', 'Terminal 3', 'Terminal 1']);
    });

    it('clamps the index', () => {
        c.moveTab(1, 99);
        expect(ids(c)).toEqual([2, 3, 1]);
        c.moveTab(1, -5);
        expect(ids(c)).toEqual([1, 2, 3]);
    });

    it('emits one snapshot for a move and none for a move that changes nothing', () => {
        let changes = 0;
        c.subscribe(() => changes++);
        c.moveTab(2, 1);
        expect(changes).toBe(0);
        c.moveTab(9, 0);
        expect(changes).toBe(0);
        c.moveTab(1, 1);
        expect(changes).toBe(1);
    });

    it('does not touch a command running in another tab', () => {
        const engine = fakeEngine();
        c.registerEngine(3, 3, engine);
        c.moveTab(1, 2);
        c.closeTab(2);
        expect(engine.destroy).not.toHaveBeenCalled();
        expect(c.getEngine(3)).toBe(engine);
        expect(ids(c)).toEqual([3, 1]);
    });

    it('moves the active tab from the tab menu, with Move Left and Move Right disabled at the ends', () => {
        c.openContextMenu(1, 0, 0);
        let items = contextMenuItems(c.getSnapshot());
        expect(items.find((i) => i.action === 'move-left')?.label).toBe('Move Left');
        expect(items.find((i) => i.action === 'move-left')?.disabled).toBeTrue();
        expect(items.find((i) => i.action === 'move-right')?.label).toBe('Move Right');
        expect(items.find((i) => i.action === 'move-right')?.disabled).toBeFalse();
        runContextMenuAction(c, 'move-right');
        expect(ids(c)).toEqual([2, 1, 3]);
        c.openContextMenu(3, 0, 0);
        items = contextMenuItems(c.getSnapshot());
        expect(items.find((i) => i.action === 'move-right')?.disabled).toBeTrue();
        expect(items.find((i) => i.action === 'move-left')?.disabled).toBeFalse();
    });
});

describe('panel tabs: dragging', () => {
    let c: CliPanelController;
    const rects = () => [0, 1, 2].map((i) => ({ left: i * 100, right: i * 100 + 100 }));
    const pointer = (type: string, x: number) => document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 5, bubbles: true }));
    beforeEach(() => {
        c = create();
        c.addTab();
        c.addTab();
        c.addTab();
    });
    afterEach(() => c.destroy());

    it('does not drag before the 4 px threshold, so a click stays a click', () => {
        c.startTabDrag(1, 50, 5, rects);
        pointer('pointermove', 53);
        expect(c.getSnapshot().tabDrag?.dragging).toBeFalse();
        pointer('pointerup', 53);
        expect(ids(c)).toEqual([1, 2, 3]);
        expect(c.getSnapshot().tabDrag).toBeNull();
    });

    it('shows where the tab will land and moves it on release', () => {
        c.startTabDrag(1, 50, 5, rects);
        pointer('pointermove', 260);
        expect(c.getSnapshot().tabDrag).toEqual({ tabId: 1, dragging: true, dropIndex: 2 });
        const marks = c.getSnapshot().tabs.map((t) => tabDropMarker(c.getSnapshot(), t));
        expect(marks).toEqual([null, null, 'after']);
        pointer('pointermove', 120);
        expect(c.getSnapshot().tabDrag?.dropIndex).toBe(0);
        pointer('pointermove', 180);
        expect(c.getSnapshot().tabDrag?.dropIndex).toBe(1);
        pointer('pointermove', 270);
        pointer('pointerup', 270);
        expect(ids(c)).toEqual([2, 3, 1]);
        expect(c.getSnapshot().tabDrag).toBeNull();
    });

    it('marks the tab it lands before', () => {
        c.startTabDrag(3, 250, 5, rects);
        pointer('pointermove', 20);
        const marks = c.getSnapshot().tabs.map((t) => tabDropMarker(c.getSnapshot(), t));
        expect(marks).toEqual(['before', null, null]);
    });

    it('draws no marker where the tab already is', () => {
        c.startTabDrag(2, 150, 5, rects);
        pointer('pointermove', 160);
        pointer('pointermove', 170);
        pointer('pointermove', 180);
        expect(c.getSnapshot().tabs.map((t) => tabDropMarker(c.getSnapshot(), t))).toEqual([null, null, null]);
    });

    it('Escape cancels the drag', () => {
        c.startTabDrag(1, 50, 5, rects);
        pointer('pointermove', 260);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(c.getSnapshot().tabDrag).toBeNull();
        pointer('pointerup', 260);
        expect(ids(c)).toEqual([1, 2, 3]);
    });

    it('the drop does not stop a command in the dragged tab', () => {
        const engine = fakeEngine();
        c.registerEngine(1, 1, engine);
        c.startTabDrag(1, 50, 5, rects);
        pointer('pointermove', 260);
        pointer('pointerup', 260);
        expect(engine.destroy).not.toHaveBeenCalled();
    });
});

describe('panel tabs: keyboard shortcuts', () => {
    let c: CliPanelController;
    let root: HTMLElement;
    let inside: HTMLElement;
    const press = (init: KeyboardEventInit, target: EventTarget = inside) => {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
        target.dispatchEvent(event);
        return event;
    };
    function setup(options: Partial<CliPanelControllerOptions> = {}) {
        c = create(options);
        c.addTab();
        c.addTab();
        c.addTab();
        root = document.createElement('div');
        inside = document.createElement('textarea');
        root.appendChild(inside);
        document.body.appendChild(root);
        c.setRootElement(root);
    }
    afterEach(() => {
        c.destroy();
        root.remove();
    });

    it('Alt+1..8 activate that tab, Alt+9 the last one', () => {
        setup();
        press({ key: '1', code: 'Digit1', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(1);
        press({ key: '¡', code: 'Digit1', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(1);
        const e = press({ key: '3', code: 'Digit3', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(3);
        expect(e.defaultPrevented).toBeTrue();
        press({ key: '2', code: 'Digit2', altKey: true });
        press({ key: '9', code: 'Digit9', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(3);
        press({ key: '7', code: 'Digit7', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(3);
    });

    it('Alt+T opens a tab and Alt+W closes the active one; Alt+Shift+T reopens it', () => {
        setup();
        press({ key: 't', code: 'KeyT', altKey: true });
        expect(c.getSnapshot().tabs.length).toBe(4);
        expect(c.getSnapshot().activeTabId).toBe(4);
        press({ key: 'w', code: 'KeyW', altKey: true });
        expect(ids(c)).toEqual([1, 2, 3]);
        press({ key: 'T', code: 'KeyT', altKey: true, shiftKey: true });
        expect(c.getSnapshot().tabs.length).toBe(4);
    });

    it('Alt+Shift+Arrow moves the active tab', () => {
        setup();
        c.selectTab(2);
        press({ key: 'ArrowRight', code: 'ArrowRight', altKey: true, shiftKey: true });
        expect(ids(c)).toEqual([1, 3, 2]);
        press({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true });
        press({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true });
        expect(ids(c)).toEqual([2, 1, 3]);
        press({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true });
        expect(ids(c)).toEqual([2, 1, 3]);
    });

    it('is handled before the terminal gets the key', () => {
        setup();
        const seen = jasmine.createSpy('terminal');
        inside.addEventListener('keydown', seen);
        press({ key: '1', code: 'Digit1', altKey: true });
        expect(seen).not.toHaveBeenCalled();
        press({ key: 'a', code: 'KeyA' });
        expect(seen).toHaveBeenCalledTimes(1);
    });

    it('ignores keys with Ctrl or Meta, and keys from outside the panel', () => {
        setup();
        press({ key: '1', code: 'Digit1', altKey: true, ctrlKey: true });
        press({ key: '1', code: 'Digit1', altKey: true, metaKey: true });
        press({ key: 't', code: 'KeyT', altKey: true }, document.body);
        expect(c.getSnapshot().tabs.length).toBe(3);
        expect(c.getSnapshot().activeTabId).toBe(3);
        press({ key: '1', code: 'Digit1', altKey: true }, document.body);
        expect(c.getSnapshot().activeTabId).toBe(3);
    });

    it('binds nothing with tabShortcuts: false', () => {
        setup({ tabShortcuts: false });
        const e = press({ key: '1', code: 'Digit1', altKey: true });
        expect(c.getSnapshot().activeTabId).toBe(3);
        expect(e.defaultPrevented).toBeFalse();
        press({ key: 't', code: 'KeyT', altKey: true });
        expect(c.getSnapshot().tabs.length).toBe(3);
    });

    it('closing a tab with Alt+W leaves a command in another tab alone', () => {
        setup();
        const engine = fakeEngine();
        c.registerEngine(1, 1, engine);
        press({ key: 'w', code: 'KeyW', altKey: true });
        expect(engine.destroy).not.toHaveBeenCalled();
        expect(ids(c)).toEqual([1, 2]);
    });
});

describe('panel tabs: reopening', () => {
    let c: CliPanelController;
    beforeEach(() => {
        c = create();
        c.addTab();
        c.addTab();
        c.addTab();
    });
    afterEach(() => c.destroy());

    it('restores the title and layout at the old index', () => {
        c.renameTab(2, 'build');
        const pane = c.splitPane(2, 'column');
        expect(pane).toBeGreaterThan(0);
        const sizes = c.getSnapshot().tabs[1].panes.map((p) => p.heightPercent);
        c.closeTab(2);
        expect(c.getSnapshot().closedTabCount).toBe(1);
        expect(c.reopenClosedTab()).toBeTrue();
        const tabs = c.getSnapshot().tabs;
        expect(tabs.map((t) => t.title)).toEqual(['Terminal 1', 'build', 'Terminal 3']);
        expect(tabs[1].direction).toBe('column');
        expect(tabs[1].panes.map((p) => p.heightPercent)).toEqual(sizes);
        expect(tabs[1].id).not.toBe(2);
        expect(c.getSnapshot().activeTabId).toBe(tabs[1].id);
        expect(c.getSnapshot().closedTabCount).toBe(0);
    });

    it('comes back at the end when the old index no longer exists', () => {
        c.closeOtherTabs(1);
        expect(titles(c)).toEqual(['Terminal 1']);
        // Terminal 3 sat at index 2, which a panel of one tab does not have: it goes to the end
        expect(c.reopenClosedTab()).toBeTrue();
        expect(titles(c)).toEqual(['Terminal 1', 'Terminal 3']);
        // Terminal 2 sat at index 1, which exists
        expect(c.reopenClosedTab()).toBeTrue();
        expect(titles(c)).toEqual(['Terminal 1', 'Terminal 2', 'Terminal 3']);
        expect(c.reopenClosedTab()).toBeFalse();
    });

    it('keeps the last 10 closed tabs', () => {
        for (let i = 0; i < 12; i++) {
            const id = c.addTab(`t${i}`);
            c.closeTab(id);
        }
        expect(c.getSnapshot().closedTabCount).toBe(10);
        c.reopenClosedTab();
        expect(titles(c)[titles(c).length - 1]).toBe('t11');
    });

    it('remembers tabs closed with Close Others and Close to the Right', () => {
        c.closeOtherTabs(1);
        expect(c.getSnapshot().closedTabCount).toBe(2);
    });

    it('returns false and changes nothing when there is nothing to reopen', () => {
        let changes = 0;
        c.subscribe(() => changes++);
        expect(c.reopenClosedTab()).toBeFalse();
        expect(changes).toBe(0);
    });

    it('has a menu item, disabled when there is nothing to reopen', () => {
        c.openContextMenu(1, 0, 0);
        const item = () => contextMenuItems(c.getSnapshot()).find((i) => i.action === 'reopen-closed')!;
        expect(item().label).toBe('Reopen Closed Tab');
        expect(item().disabled).toBeTrue();
        c.closeTab(3);
        c.openContextMenu(1, 0, 0);
        expect(item().disabled).toBeFalse();
        runContextMenuAction(c, 'reopen-closed');
        expect(c.getSnapshot().tabs.length).toBe(3);
    });

    it('reopens into a panel whose last tab was closed', () => {
        c.closeAllTabs();
        expect(c.getSnapshot().tabs.length).toBe(0);
        expect(c.reopenClosedTab()).toBeTrue();
        expect(c.getSnapshot().tabs.length).toBe(1);
        expect(c.getSnapshot().initialized).toBeTrue();
        expect(c.getSnapshot().collapsed).toBeFalse();
    });

    it('does not touch a command running in another tab', () => {
        const engine = fakeEngine();
        c.registerEngine(3, 3, engine);
        c.closeTab(1);
        c.reopenClosedTab();
        expect(engine.destroy).not.toHaveBeenCalled();
        expect(c.getEngine(3)).toBe(engine);
    });
});

describe('panel tabs: persistence', () => {
    const KEY = panelTabsStorageKey('spec');
    let c: CliPanelController | undefined;
    const open = (options: Partial<CliPanelControllerOptions> = {}) =>
        (c = create({ persistTabs: true, panelId: 'spec', ...options }, { isCollapsed: true }));
    const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');

    beforeEach(() => {
        jasmine.clock().install();
        localStorage.removeItem(KEY);
    });
    afterEach(() => {
        jasmine.clock().uninstall();
        try {
            c?.destroy();
        } finally {
            c = undefined;
        }
        try {
            localStorage.removeItem(KEY);
        } catch {
            // the test that refuses this key still has its spy
        }
    });

    it('uses a key per panel id', () => {
        expect(panelTabsStorageKey('spec')).toBe('qodalis-cli-panel:tabs:spec');
        expect(panelTabsStorageKey()).toBe('qodalis-cli-panel:tabs:default');
    });

    it('writes nothing unless persistTabs is on', () => {
        c = create({ panelId: 'spec' });
        c.addTab();
        jasmine.clock().tick(1000);
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('writes debounced by 300 ms: only renamed titles, order, active tab and layout', () => {
        open();
        c!.addTab();
        c!.addTab();
        c!.renameTab(2, 'logs');
        c!.splitPane(1, 'column');
        c!.moveTab(2, 0);
        c!.selectTab(1);
        jasmine.clock().tick(299);
        expect(localStorage.getItem(KEY)).toBeNull();
        jasmine.clock().tick(2);
        const value = stored();
        expect(value.version).toBe(1);
        expect(value.active).toBe(1);
        expect(value.tabs.map((t: { title?: string }) => t.title)).toEqual(['logs', undefined]);
        expect(value.tabs[1].direction).toBe('column');
        expect(value.tabs[1].panes.length).toBe(2);
    });

    it('restores the tabs when the panel opens, with new ids and regenerated default titles', () => {
        open();
        c!.addTab();
        c!.addTab('logs');
        c!.addTab();
        c!.splitPane(3, 'column');
        c!.moveTab(3, 0);
        c!.selectTab(2);
        jasmine.clock().tick(400);
        c!.destroy();

        const next = open();
        expect(next.getSnapshot().tabs.length).toBe(0);
        next.open();
        const s = next.getSnapshot();
        expect(s.tabs.map((t) => t.title)).toEqual(['Terminal 1', 'Terminal 2', 'logs']);
        expect(s.tabs[0].direction).toBe('column');
        expect(s.tabs[0].panes.length).toBe(2);
        expect(s.activeTabId).toBe(s.tabs[2].id);
        expect(s.tabs.map((t) => t.id)).toEqual([1, 2, 3]);
    });

    it('keeps a restored renamed title and leaves the stored record alone until the panel opens', () => {
        localStorage.setItem(
            KEY,
            JSON.stringify({ version: 1, active: 0, tabs: [{ title: 'api', direction: 'row', panes: [{ w: 100, h: 100 }] }] }),
        );
        const before = localStorage.getItem(KEY);
        open();
        jasmine.clock().tick(1000);
        expect(localStorage.getItem(KEY)).toBe(before);
        c!.open();
        expect(titles(c!)).toEqual(['api']);
    });

    for (const [name, value] of [
        ['not JSON', '{oops'],
        ['another version', JSON.stringify({ version: 2, active: 0, tabs: [{ direction: 'row', panes: [{ w: 100, h: 100 }] }] })],
        ['not an array', JSON.stringify({ version: 1, active: 0, tabs: 'x' })],
        ['an older shape', JSON.stringify([{ title: 'a', panes: 1 }])],
        ['too many tabs', JSON.stringify({ version: 1, active: 0, tabs: Array.from({ length: 21 }, () => ({ direction: 'row', panes: [{ w: 100, h: 100 }] })) })],
        ['a title over 80 characters', JSON.stringify({ version: 1, active: 0, tabs: [{ title: 'x'.repeat(81), direction: 'row', panes: [{ w: 100, h: 100 }] }] })],
        ['a bad active index', JSON.stringify({ version: 1, active: 4, tabs: [{ direction: 'row', panes: [{ w: 100, h: 100 }] }] })],
        ['a bad pane size', JSON.stringify({ version: 1, active: 0, tabs: [{ direction: 'row', panes: [{ w: 'x', h: 100 }] }] })],
        ['text that is too large', ' '.repeat(40000)],
    ] as const) {
        it(`ignores and removes stored data with ${name}`, () => {
            localStorage.setItem(KEY, value);
            open();
            expect(localStorage.getItem(KEY)).toBeNull();
            c!.open();
            expect(titles(c!)).toEqual(['Terminal 1']);
        });
    }

    it('ignores storage that throws', () => {
        // Only the panel's tabs key is refused; other code reading the storage keeps working
        const refuse = (key: string) => {
            if (key === KEY) throw new Error('denied');
        };
        const { getItem, setItem, removeItem } = Storage.prototype;
        spyOn(Storage.prototype, 'getItem').and.callFake(function (this: Storage, key: string) {
            refuse(key);
            return getItem.call(this, key);
        });
        spyOn(Storage.prototype, 'setItem').and.callFake(function (this: Storage, key: string, value: string) {
            refuse(key);
            setItem.call(this, key, value);
        });
        spyOn(Storage.prototype, 'removeItem').and.callFake(function (this: Storage, key: string) {
            refuse(key);
            removeItem.call(this, key);
        });
        expect(() => {
            open();
            c!.open();
            c!.addTab();
            jasmine.clock().tick(1000);
        }).not.toThrow();
        expect(c!.getSnapshot().tabs.length).toBe(2);
    });

    it('removes the record when every tab is closed', () => {
        open();
        c!.addTab();
        jasmine.clock().tick(400);
        expect(stored()).not.toBeNull();
        c!.closeAllTabs();
        jasmine.clock().tick(400);
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('does not write again for a change that does not touch the tabs', () => {
        open();
        c!.addTab();
        jasmine.clock().tick(400);
        const set = spyOn(Storage.prototype, 'setItem').and.callThrough();
        c!.toggleHeaderMenu();
        jasmine.clock().tick(400);
        expect(set).not.toHaveBeenCalled();
    });

    it('writes a pending change when the panel is destroyed', () => {
        open();
        c!.addTab();
        c!.destroy();
        expect(stored()).not.toBeNull();
    });
});

describe('panel tabs: overflow', () => {
    let c: CliPanelController;
    beforeEach(() => {
        c = create();
        c.addTab();
        c.addTab();
        c.addTab();
        c.renameTab(2, 'logs');
    });
    afterEach(() => c.destroy());

    it('shows no list button unless the strip overflows', () => {
        expect(c.getSnapshot().tabsOverflow).toBeFalse();
        expect(tabOverflowView(c.getSnapshot()).visible).toBeFalse();
        c.setTabsOverflow(true);
        expect(tabOverflowView(c.getSnapshot()).visible).toBeTrue();
        c.setTabsOverflow(false);
        expect(tabOverflowView(c.getSnapshot()).visible).toBeFalse();
    });

    it('lists all tabs with the active one and the running ones', () => {
        c.setTabsOverflow(true);
        c.selectTab(2);
        const view = tabOverflowView(c.getSnapshot());
        expect(view.label).toBe(PANEL_LABELS.allTabs);
        expect(view.items.map((i) => [i.tabId, i.title, i.active, i.running])).toEqual([
            [1, 'Terminal 1', false, false],
            [2, 'logs', true, false],
            [3, 'Terminal 3', false, false],
        ]);
    });

    it('opens the list as a menu, picks a tab and closes', () => {
        c.setTabsOverflow(true);
        c.toggleTabList();
        expect(c.getSnapshot().tabListOpen).toBeTrue();
        expect(tabOverflowView(c.getSnapshot()).expanded).toBeTrue();
        c.selectTabFromList(1);
        expect(c.getSnapshot().activeTabId).toBe(1);
        expect(c.getSnapshot().tabListOpen).toBeFalse();
    });

    it('closes with Escape and focus goes back to the button', () => {
        const button = document.createElement('button');
        document.body.appendChild(button);
        c.setTabsOverflow(true);
        c.toggleTabList(button);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(c.getSnapshot().tabListOpen).toBeFalse();
        expect(document.activeElement).toBe(button);
        button.remove();
    });

    it('moves focus between the items with the arrow keys', () => {
        const menu = document.createElement('div');
        menu.className = 'cli-panel-tabs-menu';
        const buttons = [1, 2, 3].map(() => {
            const b = document.createElement('button');
            b.setAttribute('role', 'menuitemradio');
            menu.appendChild(b);
            return b;
        });
        document.body.appendChild(menu);
        c.setTabsOverflow(true);
        c.toggleTabList();
        buttons[0].focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        expect(document.activeElement).toBe(buttons[1]);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        expect(document.activeElement).toBe(buttons[2]);
        menu.remove();
    });

    it('is one of the menus: opening another closes it, and the overflow going away closes it', () => {
        c.setTabsOverflow(true);
        c.toggleTabList();
        c.toggleServicesDropdown();
        expect(c.getSnapshot().tabListOpen).toBeFalse();
        c.toggleTabList();
        c.setTabsOverflow(false);
        expect(c.getSnapshot().tabListOpen).toBeFalse();
    });
});
