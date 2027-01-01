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

    it('describes --download in the parameters', () => {
        const param = new CliQrCommandProcessor().processors![0].parameters!.find((p) => p.name === 'download');
        expect(param?.type).toBe('boolean');
        expect(param?.description).toBeTruthy();
    });
});
