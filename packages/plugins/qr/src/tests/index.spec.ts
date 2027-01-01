import QRCodeStyling from 'qr-code-styling';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliQrCommandProcessor } from '../lib/processors/cli-qr-command-processor';

describe('CliQrModule', () => {
    let processor: CliQrCommandProcessor;

    beforeEach(() => {
        processor = new CliQrCommandProcessor();
    });

    it('processor instance should be created', () => {
        expect(processor).toBeDefined();
    });

    it('should have the correct command name', () => {
        expect(processor.command).toBe('qr');
    });

    it('should have a generate sub-processor', () => {
        expect(processor.processors).toBeDefined();
        expect(processor.processors!.length).toBe(1);
        expect(processor.processors![0].command).toBe('generate');
    });

    it('generate sub-processor should require text parameter', () => {
        const generateProcessor = processor.processors![0];
        const textParam = generateProcessor.parameters?.find(
            (p) => p.name === 'text',
        );
        expect(textParam).toBeDefined();
        expect(textParam!.required).toBe(true);
    });

    it('generate sub-processor should have optional fileName parameter', () => {
        const generateProcessor = processor.processors![0];
        const fileNameParam = generateProcessor.parameters?.find(
            (p) => p.name === 'fileName',
        );
        expect(fileNameParam).toBeDefined();
        expect(fileNameParam!.required).toBe(false);
    });
});

describe('qr generate shows the code', () => {
    let downloadSpy: jasmine.Spy;

    beforeEach(() => {
        const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
        spyOn(QRCodeStyling.prototype, 'getRawData').and.resolveTo(png);
        downloadSpy = spyOn(QRCodeStyling.prototype, 'download').and.resolveTo();
    });

    function make(): CliTestHarness {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliQrCommandProcessor());
        return harness;
    }

    it('records an image and downloads nothing by default', async () => {
        const result = await make().execute('qr generate --text hello');
        expect(result.images.length).toBe(1);
        expect(result.images[0].alt).toBe('QR code for hello');
        expect(result.images[0].height).toBeLessThanOrEqual(12);
        expect(result.output).toContain('Save it with --download');
        expect(downloadSpy).not.toHaveBeenCalled();
    });

    it('downloads with --download', async () => {
        const result = await make().execute('qr generate --text hello --download');
        expect(result.images.length).toBe(1);
        expect(downloadSpy).toHaveBeenCalledTimes(1);
    });

    it('downloads when --fileName names a file, without --download', async () => {
        const result = await make().execute('qr generate --text hello --fileName my-qr');
        expect(downloadSpy).toHaveBeenCalledTimes(1);
        expect(downloadSpy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ name: 'my-qr' }));
        expect(result.output).toContain('my-qr.png');
    });

    it('describes --download in the parameters', () => {
        const param = new CliQrCommandProcessor().processors![0].parameters!.find((p) => p.name === 'download');
        expect(param?.type).toBe('boolean');
        expect(param?.description).toBeTruthy();
    });
});

describe('qr generate edge cases', () => {
    const fake = (signal?: AbortSignal) => {
        const writeImage = jasmine.createSpy('writeImage').and.resolveTo();
        const writeError = jasmine.createSpy('writeError');
        const context: any = {
            writer: { writeImage, writeError, writeSuccess: () => undefined },
            notifier: { info: () => undefined },
            signal,
            options: {},
            state: undefined,
        };
        return { writeImage, writeError, context };
    };
    const run = (context: any, args: any) =>
        new CliQrCommandProcessor().processors![0].processCommand!({ args, value: '' } as any, context);

    it('passes only the height, so that the code stays square', async () => {
        spyOn(QRCodeStyling.prototype, 'getRawData').and.resolveTo(new Blob(['x'], { type: 'image/png' }));
        const { writeImage, context } = fake();
        await run(context, { text: 'hi' });
        expect(writeImage.calls.mostRecent().args[1]).toEqual({ alt: 'QR code for hi', height: 12 });
    });

    it('says so when the library returns no image', async () => {
        spyOn(QRCodeStyling.prototype, 'getRawData').and.resolveTo(null);
        const { writeImage, writeError, context } = fake();
        await run(context, { text: 'hi' });
        expect(writeImage).not.toHaveBeenCalled();
        expect(writeError).toHaveBeenCalledWith(jasmine.stringContaining('no image'));
    });

    it('draws and downloads nothing after Ctrl+C', async () => {
        spyOn(QRCodeStyling.prototype, 'getRawData').and.resolveTo(new Blob(['x'], { type: 'image/png' }));
        const download = spyOn(QRCodeStyling.prototype, 'download').and.resolveTo();
        const abort = new AbortController();
        abort.abort();
        const { writeImage, context } = fake(abort.signal);
        await run(context, { text: 'hi', download: true });
        expect(writeImage).not.toHaveBeenCalled();
        expect(download).not.toHaveBeenCalled();
    });

    it('makes a real PNG with the library (nothing stubbed)', async () => {
        const blob = (await new QRCodeStyling({ width: 100, height: 100, data: 'hello', type: 'svg' }).getRawData('png')) as Blob;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    });
});

describe('qr generate draws a quiet zone', () => {
    async function drawn(text: string): Promise<Blob> {
        const processor = new CliQrCommandProcessor();
        let image: Blob | undefined;
        const ctx: any = {
            writer: {
                writeError: (m: string) => fail(m),
                writeSuccess: () => {},
                writeImage: async (b: Blob) => void (image = b),
            },
            notifier: { info: () => {} },
            services: { get: () => undefined },
        };
        await processor.processors![0].processCommand({ args: { text } } as any, ctx);
        return image!;
    }

    async function pixels(blob: Blob) {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const g = canvas.getContext('2d')!;
        g.drawImage(bitmap, 0, 0);
        return { width: bitmap.width, height: bitmap.height, at: (x: number, y: number) => Array.from(g.getImageData(x, y, 1, 1).data) };
    }

    it('is square and white in the corners and along the edges, so it scans on a dark theme', async () => {
        const p = await pixels(await drawn('https://example.com/a/longer/address'));
        expect(p.width).toBe(p.height);
        const w = p.width;
        for (const [x, y] of [[0, 0], [w - 1, 0], [0, w - 1], [w - 1, w - 1], [Math.floor(w / 2), 0], [0, Math.floor(w / 2)]]) {
            expect(p.at(x, y)).withContext(`${x},${y}`).toEqual([255, 255, 255, 255]);
        }
    });

    it('keeps four modules of white before the first dark pixel', async () => {
        const p = await pixels(await drawn('hi'));
        // The first dark pixel on the middle row is the finder pattern: at least 4 modules (w / (count + 8) each) in
        let first = -1;
        const row = Math.floor(p.width / 2);
        for (let x = 0; x < p.width && first < 0; x++) if (p.at(x, row)[0] < 128) first = x;
        expect(first).toBeGreaterThanOrEqual(Math.floor((p.width * 4) / (21 + 8)) - 1);
    });
});
