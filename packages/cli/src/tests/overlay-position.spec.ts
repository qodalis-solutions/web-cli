import {
    cursorCell,
    placeAtCell,
    placeCentred,
    placeInVisible,
} from '../lib/overlays/overlay-position';

describe('overlay-position', () => {
    const container = { width: 600, height: 400 };
    const content = { width: 200, height: 120 };

    it('places below the cell when it fits', () => {
        const r = placeAtCell(
            { left: 40, top: 100, width: 8, height: 16 },
            content,
            container,
        );
        expect(r.left).toBe(40);
        expect(r.top).toBe(116);
        expect(r.above).toBe(false);
    });

    it('places above the cell when there is no room below', () => {
        const r = placeAtCell(
            { left: 40, top: 360, width: 8, height: 16 },
            content,
            container,
        );
        expect(r.above).toBe(true);
        expect(r.top).toBe(240);
    });

    it('clamps left so the box stays inside', () => {
        const r = placeAtCell(
            { left: 560, top: 100, width: 8, height: 16 },
            content,
            container,
        );
        expect(r.left).toBe(400);
    });

    it('limits content wider than the container', () => {
        const r = placeAtCell(
            { left: 50, top: 100, width: 8, height: 16 },
            { width: 900, height: 50 },
            container,
        );
        expect(r.left).toBe(0);
        expect(r.maxWidth).toBe(600);
    });

    it('stays inside a small container and keeps the cursor row free', () => {
        const r = placeAtCell(
            { left: 40, top: 60, width: 8, height: 16 },
            { width: 200, height: 144 },
            { width: 600, height: 100 },
        );
        expect(r.top).toBeGreaterThanOrEqual(0);
        expect(r.top + r.maxHeight).toBeLessThanOrEqual(100);
        // the cursor row is 60..76
        expect(r.top + r.maxHeight).toBeLessThanOrEqual(60);
        expect(r.above).toBeTrue();
    });

    it('takes the side with more room below when the content fits neither', () => {
        const r = placeAtCell(
            { left: 0, top: 10, width: 8, height: 16 },
            { width: 200, height: 144 },
            { width: 600, height: 100 },
        );
        expect(r.above).toBeFalse();
        expect(r.top).toBe(26);
        expect(r.maxHeight).toBe(74);
    });

    it('has no cursor cell when the cursor row is scrolled out of view', () => {
        const el = document.createElement('div');
        const screen = document.createElement('div');
        screen.className = 'xterm-screen';
        screen.style.cssText = 'width:800px;height:480px';
        el.appendChild(screen);
        document.body.appendChild(el);
        const terminal: any = {
            element: el,
            cols: 80,
            rows: 24,
            buffer: {
                active: { cursorX: 0, cursorY: 5, baseY: 100, viewportY: 0 },
            },
        };
        const cell = cursorCell(terminal);
        el.remove();
        expect(cell).toBeUndefined();
    });

    it('centres a box', () => {
        expect(
            placeCentred(
                { width: 560, height: 300 },
                { width: 1000, height: 500 },
            ),
        ).toEqual({ left: 220, top: 60, width: 560 });
    });

    it('narrows a centred box on a small container', () => {
        const r = placeCentred(
            { width: 560, height: 300 },
            { width: 300, height: 500 },
        );
        expect(r.width).toBe(284);
        expect(r.left).toBe(8);
    });

    it('keeps a minimum top of 8px when centred', () => {
        const r = placeCentred(
            { width: 100, height: 10 },
            { width: 1000, height: 20 },
        );
        expect(r.top).toBe(8);
    });

    it('returns undefined cursor cell for a terminal without size', () => {
        const el = document.createElement('div');
        const terminal: any = {
            element: el,
            cols: 80,
            rows: 24,
            buffer: { active: { cursorX: 0, cursorY: 0 } },
        };
        expect(cursorCell(terminal)).toBeUndefined();
    });

    it('computes the cursor cell from the screen element', () => {
        const el = document.createElement('div');
        el.style.cssText =
            'position:absolute;left:0;top:0;width:800px;height:480px';
        const screen = document.createElement('div');
        screen.className = 'xterm-screen';
        screen.style.cssText =
            'position:absolute;left:10px;top:5px;width:800px;height:480px';
        el.appendChild(screen);
        document.body.appendChild(el);
        const terminal: any = {
            element: el,
            cols: 80,
            rows: 24,
            buffer: { active: { cursorX: 3, cursorY: 2 } },
        };
        const cell = cursorCell(terminal)!;
        el.remove();
        expect(cell).toEqual({ left: 40, top: 45, width: 10, height: 20 });
    });

    describe('placeInVisible', () => {
        const box = { width: 600, height: 800, top: 0 };

        it('is placeCentred plus the room below when the container is fully visible', () => {
            const p = placeInVisible(content, box, { top: 0, height: 1000 });
            expect(p).toEqual({
                left: 20,
                top: 96,
                width: 560,
                maxHeight: 704,
            });
        });

        it('sits 8 px below the top of the visible part when the keyboard hides the rest', () => {
            const p = placeInVisible(content, box, { top: 0, height: 300 });
            expect(p.top).toBe(8);
            expect(p.maxHeight).toBe(292);
        });

        it('follows a container scrolled above the visible part', () => {
            const p = placeInVisible(
                content,
                { width: 600, height: 800, top: -200 },
                { top: 0, height: 300 },
            );
            expect(p.top).toBe(208);
            expect(p.maxHeight).toBe(292);
        });
    });
});
