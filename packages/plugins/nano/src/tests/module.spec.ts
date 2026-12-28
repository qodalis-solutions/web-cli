import { ICliExecutionContext, ICliSyntaxHighlightEngine, ICliSyntaxHighlighterRegistry_TOKEN, ICliWasmAccelerator, ICliWasmAccelerator_TOKEN, isLazyCommand } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { nanoModule } from '../lib/module';
import { CliNanoCommandProcessor } from '../lib/processors';
import { NanoEditorBuffer } from '../lib/editor/nano-editor-buffer';

describe('nanoModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(nanoModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(nanoModule.name).toBe('@qodalis/cli-nano');
    });

    it('offers exactly the nano command', () => {
        expect((nanoModule.processors ?? []).map((p) => p.command)).toEqual(['nano']);
    });

    it('registers the command as a stub that loads on first use', () => {
        for (const processor of nanoModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the alias', () => {
        expect(harness.registry.findProcessor('edit', [])?.command).toBe('nano');
    });

    it('replaces the stub with the real command after the first use', async () => {
        const stub = harness.registry.findProcessor('nano', [])!;
        expect(isLazyCommand(stub)).toBeTrue();
        const real = await harness.registry.resolveProcessor(stub);
        expect(real).toBeInstanceOf(CliNanoCommandProcessor);
        expect(isLazyCommand(harness.registry.findProcessor('nano', [])!)).toBeFalse();
    });
});

function fakeTerminal() {
    const written: string[] = [];
    return {
        written,
        terminal: {
            rows: 24,
            cols: 80,
            write: (d: string) => written.push(d),
            onResize: () => ({ dispose: () => undefined }),
        },
    };
}

describe('nano controls', () => {
    it('declares well-formed keys', () => {
        const keys = new CliNanoCommandProcessor().controls?.keys ?? [];
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) {
            expect(key.label).toBeTruthy();
            expect(key.data).toBeTruthy();
        }
        expect(new Set(keys.map((k) => k.label)).size).toBe(keys.length);
    });

    it('keeps the keyboard and lists its shortcuts', () => {
        const controls = new CliNanoCommandProcessor().controls!;
        expect(controls.textInput).toBeTrue();
        const byLabel = Object.fromEntries(controls.keys.map((k) => [k.label, k.data]));
        expect(byLabel['Save']).toBe('\x13');
        expect(byLabel['Exit']).toBe('\x18');
        expect(byLabel['Cut']).toBe('\x0b');
        expect(byLabel['Paste']).toBe('\x15');
    });
});

describe('nano highlighting and accelerator services', () => {
    function contextWith(services: Record<string, unknown>) {
        const { terminal } = fakeTerminal();
        const context = {
            terminal,
            services: { get: (t: string) => services[t], getRequired: (t: string) => services[t] },
            writer: { writeError: () => undefined },
            enterFullScreenMode: jasmine.createSpy('enterFullScreenMode'),
        };
        return context as unknown as ICliExecutionContext & { enterFullScreenMode: jasmine.Spy };
    }
    const engine: ICliSyntaxHighlightEngine = { invalidate: () => undefined, renderLine: (_i, line) => `<${line}>` };

    it('highlights a file with the engine the registry offers for its extension', async () => {
        const createEngine = jasmine.createSpy('createEngine').and.returnValue(engine);
        const context = contextWith({ [ICliSyntaxHighlighterRegistry_TOKEN]: { getByExtension: () => null, createEngine } });
        const nano = new CliNanoCommandProcessor();
        await nano.processCommand({ value: 'notes.JSON' } as never, context);
        expect(createEngine).toHaveBeenCalledWith('.json');
        expect((nano as any).renderer.highlightEngine).toBe(engine);
    });

    it('works without highlighting when the registry service is absent', async () => {
        const context = contextWith({});
        const nano = new CliNanoCommandProcessor();
        await nano.processCommand({ value: 'notes.json' } as never, context);
        expect(context.enterFullScreenMode).toHaveBeenCalledWith(nano);
        expect((nano as any).renderer.highlightEngine).toBeUndefined();
    });

    it('works without highlighting when no highlighter knows the extension', async () => {
        const context = contextWith({ [ICliSyntaxHighlighterRegistry_TOKEN]: { getByExtension: () => null, createEngine: () => null } });
        const nano = new CliNanoCommandProcessor();
        await nano.processCommand({ value: 'notes.xyz' } as never, context);
        expect((nano as any).renderer.highlightEngine).toBeUndefined();
    });

    it('gives the buffer the accelerator service', async () => {
        const accelerator = { textSearch: jasmine.createSpy('textSearch').and.returnValue([0, 1]) } as unknown as ICliWasmAccelerator;
        const context = contextWith({ [ICliWasmAccelerator_TOKEN]: accelerator });
        const nano = new CliNanoCommandProcessor();
        await nano.processCommand({ value: '' } as never, context);
        expect((nano as any).buffer.searchForward('x')).toBeTrue();
        expect(accelerator.textSearch).toHaveBeenCalled();
    });
});

describe('NanoEditorBuffer without an accelerator', () => {
    function buffer(text: string, accelerator?: ICliWasmAccelerator) {
        const b = new NanoEditorBuffer(accelerator);
        b.load(text);
        return b;
    }

    it('searches forward and wraps around, ignoring case by default', () => {
        const b = buffer('alpha\nBeta\nalpha beta');
        expect(b.searchForward('beta')).toBeTrue();
        expect([b.cursorRow, b.cursorCol]).toEqual([1, 0]);
        expect(b.searchForward('beta')).toBeTrue();
        expect([b.cursorRow, b.cursorCol]).toEqual([2, 6]);
        expect(b.searchForward('beta')).toBeTrue();
        expect([b.cursorRow, b.cursorCol]).toEqual([1, 0]);
        expect(b.searchForward('gamma')).toBeFalse();
        expect(b.searchForward('', true)).toBeFalse();
    });

    it('respects case when asked', () => {
        const b = buffer('Beta beta');
        expect(b.searchForward('beta', true)).toBeTrue();
        expect(b.cursorCol).toBe(5);
    });

    it('replaces every occurrence and counts them', () => {
        const b = buffer('a b a\nA');
        expect(b.replaceAll('a', 'x')).toBe(3);
        expect(b.getContent()).toBe('x b x\nx');
        expect(b.dirty).toBeTrue();
        expect(b.replaceAll('zzz', 'x')).toBe(0);
        expect(b.replaceAll('', 'x')).toBe(0);
    });
});
