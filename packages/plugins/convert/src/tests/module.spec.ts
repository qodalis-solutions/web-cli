import { isLazyCommand } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { convertModule } from '../lib/module';

const COMMANDS = ['color', 'convert'];

describe('convertModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(convertModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(convertModule.name).toBe('@qodalis/cli-convert');
    });

    it('offers exactly the unit and color commands', () => {
        const names = (convertModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of convertModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the `colour` alias of color', () => {
        expect(harness.registry.findProcessor('colour', [])?.command).toBe('color');
    });

    it('convert reads a quoted amount', async () => {
        const result = await harness.execute('convert "100 km" to m');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('100000');
    });

    it('convert converts temperatures', async () => {
        const result = await harness.execute('convert 100 c to f');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('212');
    });

    it('color shows a hex color as rgb and hsl', async () => {
        const result = await harness.execute('color #ff0000');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('rgb(255, 0, 0)');
        expect(result.output).toContain('hsl(0, 100%, 50%)');
    });

    it('color rejects an unknown format', async () => {
        const result = await harness.execute('color banana');
        expect(result.output + result.stderr.join('')).toContain('Unrecognized color format');
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        await harness.execute('convert 1 km to m');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });
});
