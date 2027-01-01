import {
    clampPanelSize,
    distributePaneWidths,
    dropdownAnchorStyle,
    formatUptime,
    normalizePaneWidths,
    resizePaneWidths,
    paneSizeKey,
    normalizePaneSizes,
    distributePaneSizes,
    rotatePaneSizes,
    paneStyle,
    resizedPanelSize,
    MIN_PANE_WIDTH_PERCENT,
    clampFloatingRect,
    defaultFloatingRect,
    headerMenuAnchorStyle,
    isFloatingAllowed,
    MENU_Z_INDEX,
    movedFloatingRect,
    resizedFloatingRect,
    themeDropdownAnchorStyle,
} from '../lib';

describe('panel geometry', () => {
    it('normalizes pane widths to 100', () => {
        const panes = normalizePaneWidths([
            { id: 1, widthPercent: 30 },
            { id: 2, widthPercent: 30 },
        ]);
        expect(panes.map((p) => p.widthPercent)).toEqual([50, 50]);
    });

    it('keeps zero-width panes untouched instead of dividing by zero', () => {
        const panes = normalizePaneWidths([{ id: 1, widthPercent: 0 }]);
        expect(panes[0].widthPercent).toBe(0);
    });

    it('distributes widths evenly', () => {
        const panes = distributePaneWidths([
            { id: 1, widthPercent: 100 },
            { id: 2, widthPercent: 0 },
            { id: 3, widthPercent: 0 },
        ]);
        expect(panes.map((p) => Math.round(p.widthPercent))).toEqual([33, 33, 33]);
    });

    it('moves a divider and keeps the minimum pane width', () => {
        expect(resizePaneWidths([50, 50], 0, 10)).toEqual([60, 40]);
        expect(resizePaneWidths([50, 50], 0, -80)).toEqual([MIN_PANE_WIDTH_PERCENT, 100 - MIN_PANE_WIDTH_PERCENT]);
        expect(resizePaneWidths([50, 50], 0, 80)).toEqual([100 - MIN_PANE_WIDTH_PERCENT, MIN_PANE_WIDTH_PERCENT]);
    });

    it('ignores an out-of-range divider', () => {
        expect(resizePaneWidths([100], 0, 10)).toEqual([100]);
    });

    it('clamps the panel size between the minimum and the viewport', () => {
        expect(clampPanelSize(10, 900)).toBe(100);
        expect(clampPanelSize(2000, 900)).toBe(900);
        expect(clampPanelSize(500, 900)).toBe(500);
    });

    it('resizes along the axis of the dock position', () => {
        const start = { width: 400, height: 600 };
        const viewport = { width: 1000, height: 800 };
        expect(resizedPanelSize('bottom', start, 0, -50, viewport)).toEqual({ height: 650 });
        expect(resizedPanelSize('top', start, 0, -50, viewport)).toEqual({ height: 550 });
        expect(resizedPanelSize('left', start, 30, 0, viewport)).toEqual({ width: 430 });
        expect(resizedPanelSize('right', start, 30, 0, viewport)).toEqual({ width: 370 });
    });

    it('places dropdowns on the page side of the panel', () => {
        const anchor = { top: 700, bottom: 720, left: 100, right: 160 };
        const viewport = { width: 1000, height: 800 };
        expect(dropdownAnchorStyle(anchor, 'bottom', viewport)).toEqual(
            jasmine.objectContaining({ position: 'fixed', bottom: '104px', left: '100px' }),
        );
        expect(dropdownAnchorStyle(anchor, 'top', viewport)).toEqual(jasmine.objectContaining({ top: '724px', left: '100px' }));
        expect(dropdownAnchorStyle(anchor, 'left', viewport)).toEqual(jasmine.objectContaining({ top: '700px', left: '164px' }));
        expect(dropdownAnchorStyle(anchor, 'right', viewport)).toEqual(jasmine.objectContaining({ top: '700px', right: '904px' }));
    });

    it('formats uptime in minutes and hours', () => {
        expect(formatUptime(0)).toBe('0m');
        expect(formatUptime(5 * 60000)).toBe('5m');
        expect(formatUptime(125 * 60000)).toBe('2h5m');
    });
});

describe('floating geometry', () => {
    const vp = { width: 1440, height: 900 };

    it('puts the default rectangle at the bottom right, 24px from the edges', () => {
        expect(defaultFloatingRect(vp)).toEqual({ left: 696, top: 456, width: 720, height: 420 });
    });

    it('takes the configured size', () => {
        expect(defaultFloatingRect(vp, { width: 500, height: 300 })).toEqual({ left: 916, top: 576, width: 500, height: 300 });
    });

    it('clamps the default size to the viewport minus two margins', () => {
        const rect = defaultFloatingRect({ width: 700, height: 400 });
        expect(rect.width).toBe(652);
        expect(rect.height).toBe(352);
        expect(rect.left).toBe(24);
        expect(rect.top).toBe(24);
    });

    it('brings a rectangle past the bottom right edge back inside', () => {
        expect(clampFloatingRect({ left: 1300, top: 800, width: 720, height: 420 }, vp)).toEqual({
            left: 720,
            top: 480,
            width: 720,
            height: 420,
        });
    });

    it('makes negative positions 0 and raises a size below the minimum', () => {
        expect(clampFloatingRect({ left: -50, top: -9, width: 100, height: 50 }, vp)).toEqual({
            left: 0,
            top: 0,
            width: 320,
            height: 200,
        });
    });

    it('limits a size larger than the screen', () => {
        expect(clampFloatingRect({ left: 0, top: 0, width: 9000, height: 9000 }, vp)).toEqual({
            left: 0,
            top: 0,
            width: 1440,
            height: 900,
        });
    });

    it('falls back to the default rectangle on any non-finite number', () => {
        const expected = defaultFloatingRect(vp);
        for (const key of ['left', 'top', 'width', 'height'] as const) {
            const rect = { left: 10, top: 10, width: 400, height: 300, [key]: NaN };
            expect(clampFloatingRect(rect, vp)).toEqual(expected);
        }
        expect(clampFloatingRect({ left: Infinity, top: 0, width: 400, height: 300 }, vp)).toEqual(expected);
    });

    it('cannot move out of the viewport', () => {
        const start = { left: 100, top: 100, width: 400, height: 300 };
        expect(movedFloatingRect(start, -500, -500, vp)).toEqual({ ...start, left: 0, top: 0 });
        expect(movedFloatingRect(start, 5000, 5000, vp)).toEqual({ ...start, left: 1040, top: 600 });
        expect(movedFloatingRect(start, 10, -20, vp)).toEqual({ ...start, left: 110, top: 80 });
    });

    it('resizes from the bottom right within the minimum and the viewport', () => {
        const start = { left: 100, top: 100, width: 400, height: 300 };
        expect(resizedFloatingRect(start, 80, 40, vp)).toEqual({ ...start, width: 480, height: 340 });
        expect(resizedFloatingRect(start, -900, -900, vp)).toEqual({ ...start, width: 320, height: 200 });
        expect(resizedFloatingRect(start, 9000, 9000, vp)).toEqual({ ...start, width: 1340, height: 800 });
    });

    it('allows floating from 640px of viewport width', () => {
        expect(isFloatingAllowed({ width: 639, height: 800 })).toBe(false);
        expect(isFloatingAllowed({ width: 640, height: 800 })).toBe(true);
    });
});

describe('menu placement for a floating panel', () => {
    const vp = { width: 1440, height: 900 };

    it('opens a dropdown above a button in the lower half and below one in the upper half', () => {
        const low = dropdownAnchorStyle({ top: 700, bottom: 730, left: 800, right: 830 }, 'floating', vp);
        expect(low['bottom']).toBe('204px');
        expect(low['top']).toBeUndefined();
        const high = dropdownAnchorStyle({ top: 40, bottom: 70, left: 200, right: 230 }, 'floating', vp);
        expect(high['top']).toBe('74px');
        expect(high['left']).toBe('200px');
    });

    it('keeps a dropdown inside the viewport by aligning it to the right edge of a button on the right half', () => {
        const style = dropdownAnchorStyle({ top: 700, bottom: 730, left: 1300, right: 1330 }, 'floating', vp);
        expect(style['right']).toBe('110px');
        expect(style['left']).toBeUndefined();
    });

    it('opens the header menu like a bottom panel: upward, with a max-height that fits the room', () => {
        const anchor = { top: 500, bottom: 530, left: 1200, right: 1230 };
        const floating = headerMenuAnchorStyle(anchor, 'floating', vp);
        expect(floating).toEqual(headerMenuAnchorStyle(anchor, 'bottom', vp));
        expect(floating['bottom']).toBe('404px');
        expect(parseInt(floating['maxHeight'], 10)).toBeLessThanOrEqual(500);
    });

    it('opens the header menu downward when the floating panel sits at the top and there is more room below', () => {
        const style = headerMenuAnchorStyle({ top: 30, bottom: 60, left: 1200, right: 1230 }, 'floating', vp);
        expect(style['top']).toBe('64px');
        expect(style['bottom']).toBeUndefined();
        expect(parseInt(style['maxHeight'], 10)).toBeLessThanOrEqual(900 - 64);
    });

    it('places the theme picker on the side with room and caps its height', () => {
        const high = themeDropdownAnchorStyle({ top: 30, bottom: 60, left: 1200, right: 1230 }, 'floating', vp);
        expect(high['top']).toBe('calc(100% + 4px)');
        const low = themeDropdownAnchorStyle({ top: 600, bottom: 630, left: 1200, right: 1230 }, 'floating', vp);
        expect(low['bottom']).toBe('calc(100% + 4px)');
        expect(parseInt(low['maxHeight'], 10)).toBeLessThanOrEqual(420);
    });
});

describe('menu stacking', () => {
    const vp = { width: 1440, height: 900 };
    const anchor = { top: 300, bottom: 330, left: 200, right: 230 };
    const positions = ['bottom', 'top', 'left', 'right', 'floating'] as const;

    it('stacks menus 100 above the panel through --cli-panel-z-index, for every position', () => {
        expect(MENU_Z_INDEX).toBe('calc(var(--cli-panel-z-index, 1000) + 100)');
        for (const position of positions) {
            expect(dropdownAnchorStyle(anchor, position, vp)['zIndex']).withContext(position).toBe(MENU_Z_INDEX);
            expect(headerMenuAnchorStyle(anchor, position, vp)['zIndex']).withContext(position).toBe(MENU_Z_INDEX);
        }
    });

    it('sets no numeric z-index inline (the theme dropdown takes the stylesheet one)', () => {
        for (const position of positions) {
            for (const style of [dropdownAnchorStyle(anchor, position, vp), headerMenuAnchorStyle(anchor, position, vp), themeDropdownAnchorStyle(anchor, position, vp)]) {
                expect(/^\d+$/.test(style['zIndex'] ?? 'x')).withContext(position).toBe(false);
            }
        }
    });
    describe('pane sizes along a direction', () => {
        const pane = (id: number, w: number, h: number) => ({ id, widthPercent: w, heightPercent: h });

        it('paneSizeKey maps the direction to the size property', () => {
            expect(paneSizeKey('row')).toBe('widthPercent');
            expect(paneSizeKey('column')).toBe('heightPercent');
        });

        it('normalizePaneSizes rescales the heights of a column to 100', () => {
            const panes = normalizePaneSizes([pane(1, 100, 20), pane(2, 100, 60)], 'column');
            expect(panes.map((p) => p.heightPercent)).toEqual([25, 75]);
            expect(panes.map((p) => p.widthPercent)).toEqual([100, 100]);
        });

        it('distributePaneSizes shares the heights of a column evenly', () => {
            const panes = distributePaneSizes([pane(1, 100, 70), pane(2, 100, 30), pane(3, 100, 0)], 'column');
            expect(panes.map((p) => Math.round(p.heightPercent ?? 100))).toEqual([33, 33, 33]);
        });

        it('rotatePaneSizes carries 30/70 from a row to a column and the cross size becomes 100', () => {
            const panes = rotatePaneSizes([pane(1, 30, 100), pane(2, 70, 100)], 'column');
            expect(panes.map((p) => p.heightPercent)).toEqual([30, 70]);
            expect(panes.map((p) => p.widthPercent)).toEqual([100, 100]);
        });

        it('panes without heightPercent (old calls) rotate to a column with their share and give no NaN flex', () => {
            const old = [
                { id: 1, widthPercent: 30 },
                { id: 2, widthPercent: 70 },
            ];
            const rotated = rotatePaneSizes(old, 'column');
            expect(rotated.map((p) => p.heightPercent)).toEqual([30, 70]);
            expect(rotated.map((p) => p.widthPercent)).toEqual([100, 100]);
            expect(paneStyle(old[0], 'column')).toEqual({ flex: '100 1 0' });
            expect(paneStyle(old[1], 'row')).toEqual({ flex: '70 1 0' });
            expect(normalizePaneSizes(old, 'column').map((p) => p.heightPercent)).toEqual([50, 50]);
            expect(distributePaneSizes(old, 'column').map((p) => p.heightPercent)).toEqual([50, 50]);
            expect(rotatePaneSizes(old, 'row').map((p) => p.widthPercent)).toEqual([100, 100]);
        });

        it('rotatePaneSizes carries the shares back to a row', () => {
            const panes = rotatePaneSizes([pane(1, 100, 30), pane(2, 100, 70)], 'row');
            expect(panes.map((p) => p.widthPercent)).toEqual([30, 70]);
            expect(panes.map((p) => p.heightPercent)).toEqual([100, 100]);
        });
    });
});
