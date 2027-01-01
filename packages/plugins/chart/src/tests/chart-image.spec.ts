import { CliTestHarness } from '@qodalis/cli-testing';
import { CliChartCommandProcessor } from '../lib/processors/cli-chart-command-processor';
import { chartThemeFrom, drawBarChart, drawLineChart } from '../lib/chart-canvas';

function make(): CliTestHarness {
    const harness = new CliTestHarness();
    harness.registerProcessor(new CliChartCommandProcessor());
    return harness;
}

describe('chart as an image', () => {
    it('chart bar records one image and writes no bar characters', async () => {
        const result = await make().execute('chart bar "Jan:1\nFeb:2\nMar:3"');
        expect(result.images.length).toBe(1);
        expect(result.images[0].alt).toBe('bar chart: Jan 1, Feb 2, Mar 3');
        expect(result.images[0].width).toBeGreaterThan(0);
        // only the columns: the writer keeps the aspect of the canvas
        expect(result.images[0].height).toBeUndefined();
        expect(result.output).not.toContain('\u2588');
    });

    it('chart line records one image', async () => {
        const result = await make().execute('chart line "1\n2\n3"');
        expect(result.images.length).toBe(1);
        expect(result.images[0].alt).toBe('line chart: 1 1, 2 2, 3 3');
    });

    it('chart bar --text writes the character chart and no image', async () => {
        const result = await make().execute('chart bar "Jan:1\nFeb:2" --text');
        expect(result.images.length).toBe(0);
        expect(result.output).toContain('\u2588');
    });

    it('chart line --text writes the character chart and no image', async () => {
        const result = await make().execute('chart line "Jan:1\nFeb:2" --text');
        expect(result.images.length).toBe(0);
        expect(result.output).toContain('Jan');
    });

    it('gives a pipe the character chart', async () => {
        const harness = make();
        let received: unknown;
        harness.registerProcessor({
            command: 'sink',
            description: 'records its input',
            processCommand: async (cmd: any) => {
                received = cmd.data;
            },
        } as any);
        const result = await harness.execute('chart bar "Jan:1\nFeb:2" | sink');
        expect(result.stderr).toEqual([]);
        const text = Array.isArray(received) ? received.join('\n') : String(received);
        expect(text).toContain('Feb');
        expect(text).toContain('\u2588');
        expect(text).not.toContain('[image');
    });

    it('draws the bars on a canvas of the requested size', () => {
        const theme = chartThemeFrom({ background: '#000000', foreground: '#ffffff', brightBlack: '#444444', blue: '#ff0000' });
        const canvas = drawBarChart(
            [{ label: 'A', value: 10 }, { label: 'B', value: 10 }],
            theme,
            { width: 200, height: 100 },
        );
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        expect(canvas.width).toBe(Math.round(200 * dpr));
        expect(canvas.height).toBe(Math.round(100 * dpr));
        const ctx = canvas.getContext('2d')!;
        const px = (x: number, y: number) => Array.from(ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
        // the corner is background, the middle of the first bar (about 3/4 of its slot width from the left, near the bottom) is the series colour
        expect(px(1, 1)).toEqual([0, 0, 0, 255]);
        let found = false;
        for (let x = 20; x < 200 && !found; x++) {
            const p = px(x, 60);
            found = p[0] === 255 && p[1] === 0 && p[2] === 0;
        }
        expect(found).toBeTrue();
    });

    it('draws a line chart canvas with non-background pixels', () => {
        const canvas = drawLineChart([1, 5, 3], chartThemeFrom(), { width: 160, height: 80 });
        const ctx = canvas.getContext('2d')!;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const bg = [data[0], data[1], data[2]];
        let differs = false;
        for (let i = 0; i < data.length && !differs; i += 4) {
            differs = data[i] !== bg[0] || data[i + 1] !== bg[1] || data[i + 2] !== bg[2];
        }
        expect(differs).toBeTrue();
    });

    it('cuts a long alt to 200 characters with an ellipsis', async () => {
        const data = Array.from({ length: 80 }, (_, i) => `label${i}:${i}`).join('\n');
        const result = await make().execute(`chart bar "${data}"`);
        expect(result.images[0].alt!.length).toBe(200);
        expect(result.images[0].alt!.endsWith('…')).toBeTrue();
    });

    it('draws 300 points without throwing and within 4096 pixels', () => {
        const points = Array.from({ length: 300 }, (_, i) => ({ label: `p${i}`, value: i }));
        const size = { width: 512, height: 256 };
        for (const canvas of [
            drawBarChart(points, chartThemeFrom(), size),
            drawLineChart(points.map((p) => p.value), chartThemeFrom(), size),
        ]) {
            expect(canvas.width).toBeLessThanOrEqual(4096);
            expect(canvas.height).toBeLessThanOrEqual(4096);
        }
    });

    it('caps the pixel ratio at 2 and every side at 4096', () => {
        Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
        try {
            const c = drawBarChart([{ label: 'a', value: 1 }], chartThemeFrom(), { width: 100, height: 50 });
            expect(c.width).toBe(200);
            const big = drawBarChart([{ label: 'a', value: 1 }], chartThemeFrom(), { width: 9000, height: 100 });
            expect(big.width).toBeLessThanOrEqual(4096);
        } finally {
            delete (window as any).devicePixelRatio;
        }
    });

    it('does not call the bar chart horizontal, nor the plugin ASCII', () => {
        const p = new CliChartCommandProcessor();
        expect(p.description).not.toContain('ASCII');
        expect(p.processors!.find((x) => x.command === 'bar')!.description).not.toContain('Horizontal');
    });

    it('draws and writes nothing after Ctrl+C', async () => {
        const writeImage = jasmine.createSpy('writeImage');
        const writeln = jasmine.createSpy('writeln');
        const abort = new AbortController();
        abort.abort();
        const context: any = {
            writer: { writeImage, writeln, writeError: () => undefined, wrapInColor: (t: string) => t },
            process: { output: () => undefined },
            terminal: { cols: 80, options: {} },
            signal: abort.signal,
        };
        for (const cmd of ['bar', 'line']) {
            const sub = new CliChartCommandProcessor().processors!.find((x) => x.command === cmd)!;
            await sub.processCommand!({ value: '1\n2', args: {} } as any, context);
        }
        expect(writeImage).not.toHaveBeenCalled();
        expect(writeln).not.toHaveBeenCalled();
    });
});
