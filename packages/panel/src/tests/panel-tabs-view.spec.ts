import {
    CliPanelController,
    PANEL_LABELS,
    contextMenuItems,
    panelTabClass,
    scrollActiveTabIntoView,
    startTabDragFromEvent,
    tabOverflowView,
    tabStripOverflows,
    watchTabStrip,
} from '../lib';

/**
 * What the three wrappers (Angular, React, Vue) draw from the view model and the helpers they share: the strip,
 * the drag, the overflow button and the list. The wrappers have no test target of their own, so this spec builds
 * the same DOM they render and drives the same helpers.
 */

function create() {
    return new CliPanelController({
        config: { position: 'bottom', isCollapsed: false },
        persistPosition: false,
        persistTheme: false,
        viewport: () => ({ width: 1440, height: 900 }),
    });
}

/** `.cli-panel-tabs > ul.cli-panel-tab-list > li.cli-panel-tab`, each tab `width` px wide. */
function buildStrip(count: number, width = 100, stripWidth = 1000) {
    const strip = document.createElement('div');
    strip.className = 'cli-panel-tabs';
    strip.style.cssText = `display:flex;overflow-x:auto;width:${stripWidth}px;position:absolute;left:0;top:0`;
    const list = document.createElement('ul');
    list.className = 'cli-panel-tab-list';
    list.style.cssText = 'display:flex;margin:0;padding:0;list-style:none;flex-shrink:0';
    const tabs: HTMLElement[] = [];
    for (let i = 0; i < count; i++) {
        const li = document.createElement('li');
        li.className = 'cli-panel-tab';
        li.style.cssText = `width:${width}px;height:28px;flex-shrink:0`;
        const close = document.createElement('button');
        close.className = 'cli-panel-tab-close-btn';
        li.appendChild(close);
        list.appendChild(li);
        tabs.push(li);
    }
    strip.appendChild(list);
    document.body.appendChild(strip);
    return { strip, list, tabs };
}

function pointerEvent(target: HTMLElement, x: number, init: Partial<{ button: number; pointerType: string; on: EventTarget }> = {}) {
    return {
        button: init.button ?? 0,
        pointerType: init.pointerType ?? 'mouse',
        clientX: x,
        clientY: 10,
        target: init.on ?? target,
        currentTarget: target,
    };
}

const move = (x: number) => document.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: 10, bubbles: true }));
const release = () => document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));

describe('panel tabs: what the wrappers draw', () => {
    let c: CliPanelController;
    let dom: ReturnType<typeof buildStrip>;
    beforeEach(() => {
        c = create();
        c.addTab();
        c.addTab();
        c.addTab();
        dom = buildStrip(3);
    });
    afterEach(() => {
        c.destroy();
        dom.strip.remove();
    });

    describe('dragging', () => {
        it('dragging tab 1 after tab 3 moves it there', () => {
            startTabDragFromEvent(c, 1, pointerEvent(dom.tabs[0], 50));
            move(280);
            release();
            expect(c.getSnapshot().tabs.map((t) => t.id)).toEqual([2, 3, 1]);
        });

        it('shows the insertion marker and dims the dragged tab while dragging', () => {
            startTabDragFromEvent(c, 1, pointerEvent(dom.tabs[0], 50));
            move(280);
            const s = c.getSnapshot();
            const classes = s.tabs.map((t) => panelTabClass(s, t).split(' '));
            expect(classes[0]).toContain('dragging');
            expect(classes[1]).not.toContain('drop-before');
            expect(classes[2]).toContain('drop-after');
            move(10);
            expect(c.getSnapshot().tabs.map((t) => panelTabClass(c.getSnapshot(), t).includes('drop-'))).toEqual([false, false, false]);
            release();
        });

        it('Escape cancels and nothing moves', () => {
            startTabDragFromEvent(c, 1, pointerEvent(dom.tabs[0], 50));
            move(280);
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            release();
            expect(c.getSnapshot().tabs.map((t) => t.id)).toEqual([1, 2, 3]);
            const s = c.getSnapshot();
            expect(s.tabs.some((t) => panelTabClass(s, t).includes('drop-') || panelTabClass(s, t).includes('dragging'))).toBeFalse();
        });

        it('does not start from touch, a secondary button, the close button or a rename box', () => {
            const input = document.createElement('input');
            dom.tabs[0].appendChild(input);
            for (const event of [
                pointerEvent(dom.tabs[0], 50, { pointerType: 'touch' }),
                pointerEvent(dom.tabs[0], 50, { button: 2 }),
                pointerEvent(dom.tabs[0], 50, { on: dom.tabs[0].querySelector('button')! }),
                pointerEvent(dom.tabs[0], 50, { on: input }),
            ]) {
                startTabDragFromEvent(c, 1, event);
                expect(c.getSnapshot().tabDrag).toBeNull();
            }
        });
    });

    describe('overflow', () => {
        it('the strip reports overflow only when the tabs do not fit', () => {
            expect(tabStripOverflows(dom.strip)).toBeFalse();
            dom.strip.style.width = '200px';
            expect(tabStripOverflows(dom.strip)).toBeTrue();
        });

        it('the ⌄ button does not count towards the overflow', () => {
            const more = document.createElement('button');
            more.className = 'cli-panel-tabs-more';
            more.style.cssText = 'width:28px;flex-shrink:0';
            dom.strip.appendChild(more);
            dom.strip.style.width = '310px';
            expect(tabStripOverflows(dom.strip)).toBeFalse();
        });

        it('a watched strip tells the controller, and stops when disposed', async () => {
            dom.strip.style.width = '200px';
            const stop = watchTabStrip(c, dom.strip);
            await new Promise((resolve) => setTimeout(resolve, 60));
            expect(c.getSnapshot().tabsOverflow).toBeTrue();
            expect(tabOverflowView(c.getSnapshot()).visible).toBeTrue();
            dom.strip.style.width = '1000px';
            await new Promise((resolve) => setTimeout(resolve, 60));
            expect(c.getSnapshot().tabsOverflow).toBeFalse();
            stop();
            dom.strip.style.width = '200px';
            await new Promise((resolve) => setTimeout(resolve, 60));
            expect(c.getSnapshot().tabsOverflow).toBeFalse();
        });

        it('scrolls the active tab into view', () => {
            dom.strip.style.width = '150px';
            dom.tabs[2].classList.add('active');
            scrollActiveTabIntoView(dom.strip);
            expect(dom.strip.scrollLeft).toBeGreaterThan(0);
            expect(() => scrollActiveTabIntoView(null)).not.toThrow();
        });

        it('the list names each tab, the active one and the running ones, and opens as a menu', () => {
            c.setTabsOverflow(true);
            c.selectTab(2);
            const view = tabOverflowView(c.getSnapshot());
            expect(view.label).toBe(PANEL_LABELS.allTabs);
            expect(view.items.map((i) => i.label)).toEqual(['Terminal 1', 'Terminal 2', 'Terminal 3']);
            expect(view.items.filter((i) => i.active).map((i) => i.tabId)).toEqual([2]);
            c.toggleTabList();
            expect(tabOverflowView(c.getSnapshot()).expanded).toBeTrue();
            c.selectTabFromList(3);
            expect(c.getSnapshot().activeTabId).toBe(3);
            expect(c.getSnapshot().tabListOpen).toBeFalse();
        });
    });

    describe('the tab menu', () => {
        it('shows the three new items', () => {
            c.openContextMenu(2, 0, 0);
            const items = contextMenuItems(c.getSnapshot());
            expect(items.map((i) => i.label)).toEqual(jasmine.arrayContaining(['Move Left', 'Move Right', 'Reopen Closed Tab']));
        });
    });
});
