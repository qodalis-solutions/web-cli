import {
    loadPanelFloatingRect,
    loadPanelPosition,
    nextPanelPosition,
    savePanelFloatingRect,
    savePanelPosition,
} from '../lib/utils/panel-position-store';

const KEY = 'cli-panel-floating-rect';

describe('panel position store', () => {
    beforeEach(() => {
        localStorage.removeItem(KEY);
        localStorage.removeItem('cli-panel-position');
    });
    afterEach(() => {
        localStorage.removeItem(KEY);
        localStorage.removeItem('cli-panel-position');
    });

    it('cycles through the five positions', () => {
        const seen = ['bottom'];
        for (let i = 0; i < 5; i++) seen.push(nextPanelPosition(seen[seen.length - 1] as never));
        expect(seen).toEqual(['bottom', 'right', 'top', 'left', 'floating', 'bottom']);
    });

    it('saves and loads the floating position', () => {
        savePanelPosition('floating');
        expect(loadPanelPosition()).toBe('floating');
    });

    describe('floating rectangle', () => {
        it('is null when nothing is saved', () => {
            expect(loadPanelFloatingRect()).toBeNull();
        });

        it('round-trips a rectangle', () => {
            const rect = { left: 10, top: 20, width: 500, height: 300 };
            savePanelFloatingRect(rect);
            expect(loadPanelFloatingRect()).toEqual(rect);
        });

        it('is null for corrupt or non-numeric data and never throws', () => {
            for (const raw of ['{not json', '"text"', 'null', '42', '[]', '{"left":"1","top":2,"width":3,"height":4}', '{"left":1}', '{"left":null,"top":2,"width":3,"height":4}']) {
                localStorage.setItem(KEY, raw);
                expect(() => loadPanelFloatingRect()).not.toThrow();
                expect(loadPanelFloatingRect()).toBeNull();
            }
        });

        it('hands back negative or oversized numbers as saved: the panel clamps them', () => {
            localStorage.setItem(KEY, '{"left":-5,"top":-5,"width":99999,"height":99999}');
            expect(loadPanelFloatingRect()).toEqual({ left: -5, top: -5, width: 99999, height: 99999 });
        });

        it('does not throw when localStorage refuses', () => {
            spyOn(Storage.prototype, 'setItem').and.throwError('quota');
            spyOn(Storage.prototype, 'getItem').and.throwError('denied');
            expect(() => savePanelFloatingRect({ left: 0, top: 0, width: 1, height: 1 })).not.toThrow();
            expect(loadPanelFloatingRect()).toBeNull();
        });
    });
});
