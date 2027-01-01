import { imageCells } from '../lib/images/image-size';

describe('imageCells', () => {
    const m = { cols: 80, rows: 24, cellWidth: 10, cellHeight: 20 };

    it('uses the natural size by default', () => {
        expect(imageCells({ width: 200, height: 100 }, m)).toEqual({ cols: 20, rows: 5 });
    });

    it('caps at the terminal width, keeping the aspect', () => {
        expect(imageCells({ width: 2000, height: 1000 }, m)).toEqual({ cols: 80, rows: 20 });
    });

    it('caps at 20 rows, keeping the aspect', () => {
        expect(imageCells({ width: 1000, height: 2000 }, m)).toEqual({ cols: 20, rows: 20 });
    });

    it('follows the aspect from a width or a height', () => {
        expect(imageCells({ width: 200, height: 100 }, m, { width: 10 })).toEqual({ cols: 10, rows: 3 });
        expect(imageCells({ width: 200, height: 100 }, m, { height: 4 })).toEqual({ cols: 16, rows: 4 });
    });

    it('uses both as given, and caps the width at the terminal', () => {
        expect(imageCells({ width: 200, height: 100 }, m, { width: 30, height: 2 })).toEqual({ cols: 30, rows: 2 });
        expect(imageCells({ width: 200, height: 100 }, m, { width: 200, height: 2 }).cols).toBe(80);
        expect(imageCells({ width: 200, height: 100 }, m, { width: 200 }).cols).toBe(80);
    });

    it('is at least one cell', () => {
        expect(imageCells({ width: 1, height: 1 }, m)).toEqual({ cols: 1, rows: 1 });
    });
});
