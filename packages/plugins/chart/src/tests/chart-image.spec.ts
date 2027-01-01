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
        expect(result.images[0].alt).toBe('bar chart of 3 values');
        expect(result.images[0].width).toBeGreaterThan(0);
        expect(result.images[0].height).toBe(16);
        expect(result.output).not.toContain('\u2588');
    });

    it('chart line records one image', async () => {
        const result = await make().execute('chart line "1\n2\n3"');
        expect(result.images.length).toBe(1);
        expect(result.images[0].alt).toBe('line chart of 3 values');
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
});
