import { CliPanelController, contextMenuItems, paneStyle, panesContainerClass, runContextMenuAction } from '../lib';

function create() {
    return new CliPanelController({
        config: { position: 'bottom', isCollapsed: false },
        persistPosition: false,
        persistTheme: false,
        viewport: () => ({ width: 1440, height: 900 }),
    });
}

function pointer(type: string, clientX: number, clientY: number) {
    document.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
}

describe('stacked panes', () => {
    let c: CliPanelController;
    let tabId: number;
    const tab = () => c.getSnapshot().tabs.find((t) => t.id === tabId)!;
    const heights = () => tab().panes.map((p) => p.heightPercent ?? 100);
    const widths = () => tab().panes.map((p) => p.widthPercent);

    beforeEach(() => {
        c = create();
        tabId = c.addTab();
    });
    afterEach(() => {
        c.destroy?.();
    });

    it('creates tabs and panes as a row with both shares at 100', () => {
        expect(tab().direction).toBe('row');
        expect(tab().panes[0].widthPercent).toBe(100);
        expect(tab().panes[0].heightPercent).toBe(100);
        const copy = c.duplicateTab(tabId);
        const dup = c.getSnapshot().tabs.find((t) => t.id === copy)!;
        expect(dup.direction).toBe('row');
        expect(dup.panes[0].heightPercent).toBe(100);
    });

    it('splitPane with a direction on a single pane sets the tab direction', () => {
        c.splitPane(tabId, 'column');
        expect(tab().direction).toBe('column');
        expect(heights()).toEqual([50, 50]);
        expect(widths()).toEqual([100, 100]);
    });

    it('splitPane without a direction stays a row', () => {
        c.splitPane(tabId);
        expect(tab().direction).toBe('row');
        expect(widths()).toEqual([50, 50]);
    });

    it('a row with two panes stays a row when split with column', () => {
        c.splitPane(tabId);
        c.splitPane(tabId, 'column');
        expect(tab().direction).toBe('row');
        expect(tab().panes.length).toBe(3);
        expect(widths().map(Math.round)).toEqual([33, 33, 33]);
        expect(heights()).toEqual([100, 100, 100]);
    });

    it('later splits follow the tab and ignore the argument', () => {
        c.splitPane(tabId, 'column');
        c.splitPane(tabId, 'row');
        expect(tab().direction).toBe('column');
        expect(tab().panes.length).toBe(3);
        expect(heights().map(Math.round)).toEqual([33, 33, 33]);
    });

    it('closePane of a stacked tab rescales the heights, not the widths', () => {
        c.splitPane(tabId, 'column');
        const third = c.splitPane(tabId);
        c.closePane(third);
        expect(heights().map(Math.round)).toEqual([50, 50]);
        expect(widths()).toEqual([100, 100]);
    });

    it('a tab left with one pane keeps its direction and the pane is 100/100', () => {
        c.splitPane(tabId, 'column');
        c.closePane(tab().panes[1].id);
        expect(tab().direction).toBe('column');
        expect(tab().panes[0].heightPercent).toBe(100);
        expect(tab().panes[0].widthPercent).toBe(100);
    });

    it('rotatePanes keeps the shares: 30/70 side by side becomes 30/70 stacked', () => {
        c.splitPane(tabId);
        c.startPaneResize(tabId, 0, 500, 1000);
        pointer('pointermove', 300, 0);
        pointer('pointerup', 300, 0);
        expect(widths().map(Math.round)).toEqual([30, 70]);
        c.rotatePanes(tabId);
        expect(tab().direction).toBe('column');
        expect(heights().map(Math.round)).toEqual([30, 70]);
        expect(widths()).toEqual([100, 100]);
        c.rotatePanes(tabId);
        expect(tab().direction).toBe('row');
        expect(widths().map(Math.round)).toEqual([30, 70]);
        expect(heights()).toEqual([100, 100]);
    });

    it('rotatePanes defaults to the active tab and does nothing with one pane', () => {
        const before = c.getSnapshot();
        c.rotatePanes();
        expect(c.getSnapshot()).toBe(before);
        c.splitPane(tabId);
        c.rotatePanes();
        expect(tab().direction).toBe('column');
    });

    it('drags a column divider along y and writes heightPercent', () => {
        c.splitPane(tabId, 'column');
        c.startPaneResize(tabId, 0, 0, 1000, 400, 500);
        expect(document.body.classList.contains('cli-pane-resizing')).toBe(true);
        expect(document.body.classList.contains('cli-pane-resizing-column')).toBe(true);
        pointer('pointermove', 900, 500);
        expect(heights().map(Math.round)).toEqual([70, 30]);
        expect(widths()).toEqual([100, 100]);
        pointer('pointerup', 900, 500);
        expect(document.body.classList.contains('cli-pane-resizing')).toBe(false);
        expect(document.body.classList.contains('cli-pane-resizing-column')).toBe(false);
    });

    it('a column drag without clientY or containerHeight moves nothing and does not break', () => {
        c.splitPane(tabId, 'column');
        c.startPaneResize(tabId, 0, 0, 1000);
        pointer('pointermove', 0, 0);
        expect(heights()).toEqual([50, 50]);
        pointer('pointerup', 0, 0);
    });

    it('getState reports direction and heightPercent', () => {
        c.splitPane(tabId, 'column');
        const state = c.getState().tabs.find((t) => t.id === tabId)!;
        expect(state.direction).toBe('column');
        expect(state.panes.map((p) => p.heightPercent)).toEqual([50, 50]);
    });

    describe('context menu and view helpers', () => {
        const items = () => contextMenuItems(c.getSnapshot());
        const open = () => c.openContextMenu?.(tabId, 0, 0);

        it('lists Split Down and Rotate Panes after Split Right', () => {
            open();
            const labels = items().map((i) => i.label);
            const at = labels.indexOf('Split Right');
            expect(labels.slice(at, at + 3)).toEqual(['Split Right', 'Split Down', 'Rotate Panes']);
            expect(items().find((i) => i.action === 'rotate-panes')!.disabled).toBe(true);
            expect(items().find((i) => i.action === 'split-right')!.disabled).toBe(false);
            expect(items().find((i) => i.action === 'split-down')!.disabled).toBe(false);
        });

        it('disables the split of the other direction once there are two panes', () => {
            c.splitPane(tabId, 'column');
            open();
            expect(items().find((i) => i.action === 'split-right')!.disabled).toBe(true);
            expect(items().find((i) => i.action === 'split-down')!.disabled).toBe(false);
            expect(items().find((i) => i.action === 'rotate-panes')!.disabled).toBe(false);
        });

        it('runs split-down and rotate-panes against the menu tab', () => {
            open();
            runContextMenuAction(c, 'split-down');
            expect(tab().direction).toBe('column');
            open();
            runContextMenuAction(c, 'rotate-panes');
            expect(tab().direction).toBe('row');
            open();
            runContextMenuAction(c, 'split-right');
            expect(tab().panes.length).toBe(3);
        });

        it('paneStyle takes a share or a pane with a direction', () => {
            expect(paneStyle(40)).toEqual({ flex: '40 1 0' });
            const pane = { id: 1, widthPercent: 30, heightPercent: 70 };
            expect(paneStyle(pane, 'row')).toEqual({ flex: '30 1 0' });
            expect(paneStyle(pane, 'column')).toEqual({ flex: '70 1 0' });
        });

        it('panesContainerClass adds column for a stacked tab', () => {
            c.splitPane(tabId, 'column');
            const s = c.getSnapshot();
            expect(panesContainerClass(s, tab())).toContain('column');
            expect(panesContainerClass(s)).not.toContain('column');
        });
    });
});
