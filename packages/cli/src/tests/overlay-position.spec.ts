import {
    cursorCell,
    placeAtCell,
    placeCentred,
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
});
