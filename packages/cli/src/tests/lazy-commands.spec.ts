import {
    CliProcessCommand,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliModule,
    isJsonOutput,
    isLazyCommand,
    lazyCommands,
    writeJsonResult,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliAliasCommandProcessor } from '../lib/processors/cli-alias-command-processor';
import { CliEchoCommandProcessor } from '../lib/processors/cli-echo-command-processor';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliBoot } from '../lib/services/cli-boot';
import { resolveWithSpinner } from '../lib/executor/lazy-resolve';
import { CliParameterValueCompletionProvider } from '../lib/completion/cli-parameter-value-completion-provider';
import { CliCommandProcessorRegistry } from '../lib/registry';

const OFFLINE = 'Could not load the "lorem2" command. Check the connection and try again.';

/** A chunk of two real processors; `initialize` calls are counted. */
function makeChunk() {
    const initialize = jasmine.createSpy('initialize').and.resolveTo();
    const lorem2: ICliCommandProcessor = {
        command: 'lorem2',
        description: 'Writes the letter L',
        version: '2.0.0',
        examples: ['lorem2 --count 3'],
        supportsJsonOutput: true,
        parameters: [{ name: 'count', description: 'How many', required: false, type: 'number' }],
        metadata: { module: 'text', sealed: true },
        initialize,
        writeDescription: (context) => context.writer.writeln('LOREM2 DETAILS'),
        processCommand: async (command: CliProcessCommand, context: ICliExecutionContext) => {
            if (isJsonOutput(command.args)) {
                writeJsonResult(context, { letter: 'L' });
                return;
            }
            context.writer.writeln('L');
        },
    };
    const json2: ICliCommandProcessor = {
        command: 'json2',
        description: 'Upper-cases its input',
        acceptsRawInput: true,
        metadata: { module: 'text' },
        processCommand: async (command: CliProcessCommand, context: ICliExecutionContext) => {
            context.writer.writeln(String(command.data ?? command.value ?? '').trim().toUpperCase());
        },
    };
    return { processors: [lorem2, json2], initialize, lorem2, json2 };
}

/** What a stub keeps of a real processor: its data, never its functions. */
function manifestOf(p: ICliCommandProcessor) {
    return {
        command: p.command,
        description: p.description,
        version: p.version,
        acceptsRawInput: p.acceptsRawInput,
        examples: p.examples,
        supportsJsonOutput: p.supportsJsonOutput,
        parameters: p.parameters,
        metadata: p.metadata,
    };
}

function fakeFs() {
    const files: Record<string, string> = { '/w/t.sh': 'lorem2\nlorem2 | json2\n' };
    return {
        files,
        getCurrentDirectory: () => '/w',
        resolvePath: (p: string) => (p.startsWith('/') ? p : `/w/${p.replace(/^\.\//, '')}`),
        getNode: (p: string) => (p in files ? { type: 'file', permissions: 'rwxr-xr-x', content: files[p] } : null),
        readFile: (p: string) => files[p] ?? null,
        exists: (p: string) => p in files,
        isDirectory: () => false,
        listDirectory: () => [],
        writeFile: (p: string, c: string) => void (files[p] = c),
        createFile: (p: string, c: string) => void (files[p] = c),
        persist: async () => undefined,
    };
}

interface Setup {
    harness: CliTestHarness;
    chunk: ReturnType<typeof makeChunk>;
    load: jasmine.Spy;
    fs: ReturnType<typeof fakeFs>;
}

/** The same commands, registered as stubs (lazy) or as the real processors (eager). */
function setup(mode: 'lazy' | 'eager', loadFn?: () => Promise<{ processors: ICliCommandProcessor[] }>): Setup {
    const chunk = makeChunk();
    const load = jasmine.createSpy('load').and.callFake(loadFn ?? (async () => ({ processors: chunk.processors })));
    const harness = new CliTestHarness();
    const fs = fakeFs();
    harness.registerService('cli-file-system-service', fs);
    harness.registerProcessors([new CliEchoCommandProcessor(), new CliAliasCommandProcessor(), new CliHelpCommandProcessor()]);
    if (mode === 'eager') harness.registerProcessors(chunk.processors);
    else harness.registerProcessors(lazyCommands(chunk.processors.map(manifestOf), load));
    return { harness, chunk, load, fs };
}

async function run(mode: 'lazy' | 'eager', lines: string[]) {
    const { harness, fs } = setup(mode);
    const results: { out: string; err: string; code: unknown; data: unknown }[] = [];
    for (const line of lines) {
        const r = await harness.execute(line);
        results.push({ out: r.stdout.join('\n'), err: r.stderr.join('\n'), code: r.exitCode, data: r.data });
    }
    return { results, files: { ...fs.files } };
}

describe('lazy commands through the engine', () => {
    let warn: jasmine.Spy;
    beforeEach(() => {
        // The failure paths warn on purpose
        warn = spyOn(console, 'warn');
    });

    it('lists both commands in help before any load', async () => {
        const { harness, load } = setup('lazy');
        const result = await harness.execute('help');
        const text = result.stdout.join('\n');
        expect(text).toContain('lorem2');
        expect(text).toContain('Writes the letter L');
        expect(text).toContain('json2');
        expect(load).not.toHaveBeenCalled();
    });

    it('runs the command, swaps the stub and initializes once', async () => {
        const { harness, chunk, load } = setup('lazy');
        expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeTrue();
        const first = await harness.execute('lorem2');
        expect(first.stdout.join('\n')).toBe('L');
        expect(harness.registry.findProcessor('lorem2', [])).toBe(chunk.lorem2);
        expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeFalse();
        await harness.execute('lorem2');
        expect(load).toHaveBeenCalledTimes(1);
        expect(chunk.initialize).toHaveBeenCalledTimes(1);
    });

    it('loads once for a pipe of two lazy commands', async () => {
        const { harness, load, chunk } = setup('lazy');
        const result = await harness.execute('lorem2 | json2');
        expect(result.stdout.join('\n')).toBe('L');
        expect(load).toHaveBeenCalledTimes(1);
        expect(harness.registry.findProcessor('json2', [])).toBe(chunk.json2);
    });

    describe('gives the result of the same line with the processors registered eagerly', () => {
        const equivalent = async (lines: string[]) => {
            const eager = await run('eager', lines);
            const lazy = await run('lazy', lines);
            expect(lazy.results).toEqual(eager.results);
            expect(lazy.files).toEqual(eager.files);
            return lazy;
        };

        it('lorem2 && lorem2', async () => {
            const lazy = await equivalent(['lorem2 && lorem2']);
            expect(lazy.results[0].out).toBe('L\nL');
        });

        it('lorem2 > out.txt', async () => {
            const lazy = await equivalent(['lorem2 > out.txt']);
            expect(lazy.files['/w/out.txt']).toBe('L\n');
        });

        it('a script', async () => {
            const lazy = await equivalent(['./t.sh']);
            expect(lazy.results[0].out).toBe('L\nL');
        });

        it('an alias', async () => {
            const lazy = await equivalent(['alias x=lorem2', 'x']);
            expect(lazy.results[1].out).toBe('L');
        });

        it('lorem2 --help', async () => {
            const lazy = await equivalent(['lorem2 --help']);
            expect(lazy.results[0].out).toContain('LOREM2 DETAILS');
        });

        it('lorem2 --json', async () => {
            const lazy = await equivalent(['lorem2 --json']);
            expect(lazy.results[0].out).toContain('"letter"');
        });
    });

    it('lets the sealed real processor replace its stub, and still refuses a third one', async () => {
        const { harness, chunk } = setup('lazy');
        await harness.execute('lorem2');
        expect(harness.registry.findProcessor('lorem2', [])).toBe(chunk.lorem2);
        const intruder: ICliCommandProcessor = { command: 'lorem2', description: 'intruder', processCommand: async () => undefined };
        harness.registry.registerProcessor(intruder);
        expect(harness.registry.findProcessor('lorem2', [])).toBe(chunk.lorem2);
        expect(warn).toHaveBeenCalled();
    });

    describe('when the chunk cannot be loaded', () => {
        it('fails the command, keeps the stub and works after a retry', async () => {
            let broken = true;
            const chunk = makeChunk();
            const { harness, load } = setup('lazy', async () => {
                if (broken) throw new Error('offline');
                return { processors: chunk.processors };
            });
            const failed = await harness.execute('lorem2');
            expect(failed.exitCode).not.toBe(0);
            expect(failed.stderr.join('\n')).toContain(OFFLINE);
            expect(failed.stdout.join('\n')).not.toContain('L\n');
            expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeTrue();

            broken = false;
            const retried = await harness.execute('lorem2');
            expect(retried.exitCode).toBe(0);
            expect(retried.stdout.join('\n')).toBe('L');
            expect(load).toHaveBeenCalledTimes(2);
            expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeFalse();
        });

        it('fails a command the chunk does not deliver, and keeps its stub', async () => {
            const chunk = makeChunk();
            const { harness } = setup('lazy', async () => ({ processors: [chunk.json2] }));
            const result = await harness.execute('lorem2');
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr.join('\n')).toContain('The "lorem2" command is not in the package that was loaded.');
            expect(result.stderr.join('\n')).not.toContain('Check the connection');
            expect(result.stderr.join('\n')).not.toContain('was not resolved'); // the stub never ran
            expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeTrue();
            expect(harness.registry.findProcessor('json2', [])).toBe(chunk.json2);
        });
    });

    describe('help <command>', () => {
        it('loads the chunk and calls the real writeDescription', async () => {
            const { harness, load } = setup('lazy');
            const result = await harness.execute('help lorem2');
            expect(load).toHaveBeenCalledTimes(1);
            expect(result.stdout.join('\n')).toContain('LOREM2 DETAILS');
        });

        it('falls back to the stub (description, parameters, examples) when the load fails', async () => {
            const { harness } = setup('lazy', async () => {
                throw new Error('offline');
            });
            const result = await harness.execute('help lorem2');
            const text = result.stdout.join('\n');
            expect(text).not.toContain('LOREM2 DETAILS');
            expect(text).toContain('Writes the letter L');
            expect(text).toContain('count');
            expect(text).toContain('lorem2 --count 3');
        });
    });

    describe('registering modules', () => {
        const moduleOf = (name: string, processors: ICliCommandProcessor[]): ICliModule => ({
            apiVersion: 3,
            name,
            version: '1.0.0',
            description: name,
            processors,
        });
        const noop = () => undefined;
        const store = { getState: () => ({}), updateState: noop, select: () => ({ subscribe: () => ({ unsubscribe: noop }) }), subscribe: () => ({ unsubscribe: noop }), persist: async () => undefined, initialize: async () => undefined };
        const kv = { get: async () => undefined, set: async () => undefined, remove: async () => undefined, clear: async () => undefined };
        const services: any = {
            get: (token: string) => (token === 'cli-state-store-manager' ? { getProcessorStateStore: () => store, getStateStore: () => store, getStoreEntries: () => [] } : kv),
            getAll: () => [],
            getRequired: () => kv,
            set: noop,
        };
        const context: any = {
            writer: { write: noop, writeln: noop, writeWarning: noop, writeError: noop, writeSuccess: noop, writeInfo: noop, wrapInColor: (t: string) => t },
            logger: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
            spinner: { show: noop, hide: noop },
            translator: { addTranslations: noop },
            services,
            process: { exit: noop },
            onAbort: { subscribe: () => ({ unsubscribe: noop }) },
            options: undefined,
            createInterval: () => ({ clear: noop }),
            createTimeout: () => ({ clear: noop }),
            backgroundServices: {},
        };
        const bootModule = (boot: CliBoot, m: ICliModule) => (boot as any).bootModule(m, context) as Promise<void>;

        it('leaves one lorem2 and one load for the same module registered twice', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const chunk = makeChunk();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: chunk.processors });
            const stubs = lazyCommands(chunk.processors.map(manifestOf), load);
            const module = moduleOf('text-module', stubs);
            await bootModule(boot, module);
            await bootModule(boot, module);
            expect(registry.processors.filter((p) => p.command === 'lorem2').length).toBe(1);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(load).toHaveBeenCalledTimes(1);
            expect(registry.findProcessor('lorem2', [])).toBe(chunk.lorem2);
        });

        it('leaves one lorem2 and one load for a second module of the same name', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const chunk = makeChunk();
            const loadA = jasmine.createSpy('loadA').and.resolveTo({ processors: chunk.processors });
            const loadB = jasmine.createSpy('loadB').and.resolveTo({ processors: makeChunk().processors });
            await bootModule(boot, moduleOf('text-module', lazyCommands(chunk.processors.map(manifestOf), loadA)));
            await bootModule(boot, moduleOf('text-module', lazyCommands(chunk.processors.map(manifestOf), loadB)));
            expect(registry.processors.filter((p) => p.command === 'lorem2').length).toBe(1);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(loadA).toHaveBeenCalledTimes(1);
            expect(loadB).not.toHaveBeenCalled();
        });

        it('keeps one stub when two modules of different names share the same stubs', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const chunk = makeChunk();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: chunk.processors });
            const stubs = lazyCommands(chunk.processors.map(manifestOf), load);
            await bootModule(boot, moduleOf('one', stubs));
            await bootModule(boot, moduleOf('two', stubs));
            expect(registry.processors.filter((p) => p.command === 'lorem2').length).toBe(1);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(load).toHaveBeenCalledTimes(1);
        });
    });

    describe('registry.resolveProcessor', () => {
        it('returns a real processor as it is', async () => {
            const registry = new CliCommandProcessorRegistry();
            const real = makeChunk().lorem2;
            registry.registerProcessor(real);
            expect(await registry.resolveProcessor(real)).toBe(real);
        });

        it('resolves a nested stub to the real sub-command', async () => {
            const registry = new CliCommandProcessorRegistry();
            const sub: ICliCommandProcessor = { command: 'next', description: 'n', processCommand: async () => undefined };
            const host: ICliCommandProcessor = { command: 'cal2', description: 'c', processors: [sub], processCommand: async () => undefined };
            const stubs = lazyCommands([{ command: 'cal2', processors: [{ command: 'next' }] }], async () => ({ processors: [host] }));
            registry.registerProcessor(stubs[0]);
            const nestedStub = registry.findProcessor('cal2', ['next'])!;
            expect(isLazyCommand(nestedStub)).toBeTrue();
            const resolved = await registry.resolveProcessor(nestedStub);
            expect(resolved).toBe(sub);
            expect(registry.findProcessor('cal2', [])).toBe(host);
        });

        it('registers a real processor of the chunk that has no stub', async () => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const stubs = lazyCommands([manifestOf(chunk.lorem2)], async () => ({ processors: chunk.processors }));
            registry.registerProcessor(stubs[0]);
            await registry.resolveProcessor(stubs[0]);
            expect(registry.findProcessor('json2', [])).toBe(chunk.json2);
        });
    });

    describe('the spinner', () => {
        const spinner = () => {
            const s = { isRunning: false, show: jasmine.createSpy('show'), hide: jasmine.createSpy('hide'), setText: () => undefined };
            s.show.and.callFake(() => (s.isRunning = true));
            s.hide.and.callFake(() => (s.isRunning = false));
            return s;
        };
        const registryWith = (load: () => Promise<{ processors: ICliCommandProcessor[] }>) => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const [stub] = lazyCommands([manifestOf(chunk.lorem2)], async () => {
                const m = await load();
                return m.processors.length ? m : { processors: chunk.processors };
            });
            registry.registerProcessor(stub);
            return { registry, stub, chunk };
        };
        const after = (ms: number) => new Promise<{ processors: ICliCommandProcessor[] }>((r) => setTimeout(() => r({ processors: [] }), ms));

        it('shows for a load slower than the delay and hides when it works', async () => {
            const sp = spinner();
            const { registry, stub, chunk } = registryWith(() => after(60));
            const real = await resolveWithSpinner(registry, stub, sp, 10);
            expect(real).toBe(chunk.lorem2);
            expect(sp.show).toHaveBeenCalledTimes(1);
            expect(sp.hide).toHaveBeenCalledTimes(1);
            expect(sp.isRunning).toBeFalse();
        });

        it('hides again when the slow load fails', async () => {
            const sp = spinner();
            const { registry, stub } = registryWith(() => new Promise((_, reject) => setTimeout(() => reject(new Error('offline')), 60)));
            await expectAsync(resolveWithSpinner(registry, stub, sp, 10)).toBeRejected();
            expect(sp.show).toHaveBeenCalledTimes(1);
            expect(sp.hide).toHaveBeenCalledTimes(1);
        });

        it('never shows for a load that ends sooner', async () => {
            const sp = spinner();
            const { registry, stub } = registryWith(() => after(0));
            await resolveWithSpinner(registry, stub, sp, 200);
            await new Promise((r) => setTimeout(r, 250));
            expect(sp.show).not.toHaveBeenCalled();
            expect(sp.hide).not.toHaveBeenCalled();
        });

        it('leaves a spinner that is already running alone', async () => {
            const sp = spinner();
            sp.isRunning = true;
            const { registry, stub } = registryWith(() => after(60));
            await resolveWithSpinner(registry, stub, sp, 10);
            expect(sp.show).not.toHaveBeenCalled();
            expect(sp.hide).not.toHaveBeenCalled();
        });
    });

    describe('completion of parameter values', () => {
        const completion = (tokens: string[], token: string) => ({ tokens, tokenIndex: tokens.length, token } as any);

        const real = (): ICliCommandProcessor => ({
            command: 'fmt2',
            description: 'f',
            parameters: [{ name: 'format', description: 'f', required: false, type: 'string', allowedValues: ['table', 'json'] }],
            processCommand: async () => undefined,
        });

        it('does not load for an undeclared flag in the --flag value form (almost always a typo)', async () => {
            const registry = new CliCommandProcessorRegistry();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [real()] });
            const [stub] = lazyCommands([{ command: 'fmt2', parameters: [] }], load);
            registry.registerProcessor(stub);
            const provider = new CliParameterValueCompletionProvider(registry);
            expect(await provider.getCompletions(completion(['fmt2', '--format'], 'j'))).toEqual([]);
            expect(load).not.toHaveBeenCalled();
        });

        it('loads the command for an undeclared --flag=value too', async () => {
            const registry = new CliCommandProcessorRegistry();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [real()] });
            const [stub] = lazyCommands([{ command: 'fmt2' }], load);
            registry.registerProcessor(stub);
            const provider = new CliParameterValueCompletionProvider(registry);
            expect(await provider.getCompletions(completion(['fmt2'], '--format=t'))).toEqual(['--format=table']);
            expect(load).toHaveBeenCalledTimes(1);
        });

        it('does not load for a free-text flag the stub declares (--flag value)', async () => {
            const registry = new CliCommandProcessorRegistry();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [real()] });
            const [stub] = lazyCommands([{ command: 'fmt2', parameters: [{ name: 'name', description: 'n', required: false, type: 'string' }] }], load);
            registry.registerProcessor(stub);
            const provider = new CliParameterValueCompletionProvider(registry);
            expect(await provider.getCompletions(completion(['fmt2', '--name'], 'a'))).toEqual([]);
            expect(await provider.getCompletions(completion(['fmt2', '--name'], ''))).toEqual([]);
            expect(load).not.toHaveBeenCalled();
        });

        it('does not load for a free-text flag the stub declares (--flag=value, and an alias)', async () => {
            const registry = new CliCommandProcessorRegistry();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [real()] });
            const [stub] = lazyCommands(
                [{ command: 'fmt2', parameters: [{ name: 'name', aliases: ['n'], description: 'n', required: false, type: 'string' }] }],
                load,
            );
            registry.registerProcessor(stub);
            const provider = new CliParameterValueCompletionProvider(registry);
            expect(await provider.getCompletions(completion(['fmt2'], '--name=a'))).toEqual([]);
            expect(await provider.getCompletions(completion(['fmt2'], '-n=a'))).toEqual([]);
            expect(await provider.getCompletions(completion(['fmt2', '-n'], 'a'))).toEqual([]);
            expect(load).not.toHaveBeenCalled();
        });

        it('does not load when the stub already lists the values', async () => {
            const registry = new CliCommandProcessorRegistry();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [] });
            const [stub] = lazyCommands(
                [{ command: 'fmt2', parameters: [{ name: 'format', description: 'f', required: false, type: 'string', allowedValues: ['table', 'json'] }] }],
                load,
            );
            registry.registerProcessor(stub);
            const provider = new CliParameterValueCompletionProvider(registry);
            expect(await provider.getCompletions(completion(['fmt2', '--format'], 't'))).toEqual(['table']);
            expect(load).not.toHaveBeenCalled();
        });
    });

    describe('groups', () => {
        it('loads only the chunk of the command used', async () => {
            const harness = new CliTestHarness();
            const one = makeChunk();
            const loadOne = jasmine.createSpy('loadOne').and.resolveTo({ processors: one.processors });
            const other: ICliCommandProcessor = { command: 'other2', description: 'o', processCommand: async (_c, ctx) => ctx.writer.writeln('O') };
            const loadOther = jasmine.createSpy('loadOther').and.resolveTo({ processors: [other] });
            harness.registerProcessors(lazyCommands(one.processors.map(manifestOf), loadOne));
            harness.registerProcessors(lazyCommands([manifestOf(other)], loadOther));

            expect((await harness.execute('lorem2')).stdout.join('\n')).toBe('L');
            expect(loadOne).toHaveBeenCalledTimes(1);
            expect(loadOther).not.toHaveBeenCalled();
            expect(isLazyCommand(harness.registry.findProcessor('other2', [])!)).toBeTrue();
            expect(isLazyCommand(harness.registry.findProcessor('json2', [])!)).toBeFalse();

            expect((await harness.execute('other2')).stdout.join('\n')).toBe('O');
            expect(loadOther).toHaveBeenCalledTimes(1);
            expect(loadOne).toHaveBeenCalledTimes(1);
        });
    });

    describe('commands that extend another command', () => {
        const parts = () => {
            const own: ICliCommandProcessor = { command: 'own', description: 'own sub', processCommand: async (_c, ctx) => ctx.writer.writeln('OWN') };
            const base: ICliCommandProcessor = {
                command: 'base2',
                description: 'A base',
                processors: [own],
                processCommand: async (_c, ctx) => ctx.writer.writeln('BASE'),
            };
            const logs: ICliCommandProcessor = { command: 'logs2', description: 'logs sub', processCommand: async (_c, ctx) => ctx.writer.writeln('LOGS') };
            const ext: ICliCommandProcessor = { command: 'base2', description: 'ext', extendsProcessor: true, processors: [logs], processCommand: async () => undefined };
            return { base, ext, own, logs };
        };
        const baseManifest = (base: ICliCommandProcessor) => ({
            command: 'base2',
            description: base.description,
            processors: [{ command: 'own', description: 'own sub' }],
        });
        const LINES = ['help base2', 'base2 logs2', 'base2 logs2', 'base2 own', 'base2'];
        const subsOf = (h: CliTestHarness) => h.registry.findProcessor('base2', [])!.processors!.map((p) => p.command);

        const runLines = async (h: CliTestHarness) => {
            const out: unknown[] = [];
            for (const line of LINES) {
                const r = await h.execute(line);
                out.push([r.stdout.join('\n'), r.stderr.join('\n'), r.exitCode]);
            }
            return out;
        };

        it('an eager extension of a base that is still a stub merges before and after the load', async () => {
            const e = parts();
            const eager = new CliTestHarness();
            eager.registerProcessors([new CliHelpCommandProcessor(), e.base, e.ext]);
            const eagerOut = await runLines(eager);

            const l = parts();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: [l.base] });
            const lazy = new CliTestHarness();
            const [stub] = lazyCommands([baseManifest(l.base)], load);
            lazy.registerProcessors([new CliHelpCommandProcessor(), stub, l.ext]);
            const heldStub = (h: CliTestHarness) => h.registry.processors.find((p) => p.command === 'base2')!;
            const registeredStub = heldStub(lazy);
            // before any load the extension's sub-command is known
            expect(subsOf(lazy)).toEqual(['own', 'logs2']);
            expect(lazy.registry.findProcessor('base2', ['logs2'])).toBe(l.logs);
            expect(load).not.toHaveBeenCalled();

            expect(await runLines(lazy)).toEqual(eagerOut);
            expect(load).toHaveBeenCalledTimes(1);
            // the real command is shared by every registry of the page: with an extension merged, this registry
            // holds a view of it (the real one as prototype, its own sub-command list) and the real one is untouched
            const registered = lazy.registry.findProcessor('base2', [])!;
            expect(Object.getPrototypeOf(registered)).toBe(l.base);
            expect(l.base.processors).toEqual([l.own]);
            expect(subsOf(lazy)).toEqual(subsOf(eager));
            expect(subsOf(lazy)).toEqual(['own', 'logs2']);
            // the extension's sub-command is shared too, so it points at the shared command, not at this registry's view
            expect((l.logs as any).parent).toBe(l.base);
            // a terminal that holds the registered stub as its context processor sees the real sub-commands, extensions included
            expect(registeredStub.processors).toBe(registered.processors);
        });

        it('an eager extension is removed again with its own unregistration, after the swap', async () => {
            const l = parts();
            const lazy = new CliTestHarness();
            lazy.registerProcessors([new CliHelpCommandProcessor(), ...lazyCommands([baseManifest(l.base)], async () => ({ processors: [l.base] })), l.ext]);
            await lazy.execute('base2 own');
            expect(subsOf(lazy)).toEqual(['own', 'logs2']);
            lazy.registry.unregisterProcessor(l.ext);
            expect(subsOf(lazy)).toEqual(['own']);
        });

        it('a stub held after the swap does not show an extension sub-command that was unregistered', async () => {
            const l = parts();
            const lazy = new CliTestHarness();
            const [stub] = lazyCommands([baseManifest(l.base)], async () => ({ processors: [l.base] }));
            lazy.registerProcessors([new CliHelpCommandProcessor(), stub, l.ext]);
            // the stub the registry holds (its copy of the module's)
            const held = lazy.registry.processors.find((p) => p.command === 'base2')!;
            await lazy.execute('base2 own');
            expect(held.processors!.map((p) => p.command)).toEqual(['own', 'logs2']);
            lazy.registry.unregisterProcessor(l.ext);
            expect(held.processors!.map((p) => p.command)).toEqual(['own']);
        });

        it('a lazy extension merges as an eager one does', async () => {
            const e = parts();
            const eager = new CliTestHarness();
            eager.registerProcessors([new CliHelpCommandProcessor(), e.base, e.ext]);
            const eagerOut = await runLines(eager);

            const l = parts();
            const loadExt = jasmine.createSpy('loadExt').and.resolveTo({ processors: [l.ext] });
            const lazy = new CliTestHarness();
            lazy.registerProcessors([
                new CliHelpCommandProcessor(),
                l.base,
                ...lazyCommands([{ command: 'base2', extendsProcessor: true, description: 'ext', processors: [{ command: 'logs2', description: 'logs sub' }] }], loadExt),
            ]);
            expect(subsOf(lazy)).toEqual(['own', 'logs2']);
            expect(lazy.registry.processors.filter((p) => p.command === 'base2').length).toBe(1);
            expect(isLazyCommand(lazy.registry.findProcessor('base2', ['logs2'])!)).toBeTrue();
            expect(loadExt).not.toHaveBeenCalled();

            expect(await runLines(lazy)).toEqual(eagerOut);
            expect(loadExt).toHaveBeenCalledTimes(1);
            expect(lazy.registry.findProcessor('base2', [])).toBe(l.base);
            expect(subsOf(lazy)).toEqual(subsOf(eager));
            expect(lazy.registry.findProcessor('base2', ['logs2'])).toBe(l.logs);
            expect((l.logs as any).parent).toBe(l.base);
        });
    });

    describe('commands of one chunk used at the same time', () => {
        const deferred = () => {
            let resolve!: (v: { processors: ICliCommandProcessor[] }) => void;
            let reject!: (e: unknown) => void;
            const promise = new Promise<{ processors: ICliCommandProcessor[] }>((res, rej) => {
                resolve = res;
                reject = rej;
            });
            return { promise, resolve, reject };
        };
        const settle = () => new Promise((r) => setTimeout(r, 20));

        it('loads once and runs both when the load works', async () => {
            const gate = deferred();
            const chunk = makeChunk();
            const { harness, load } = setup('lazy', () => gate.promise);
            const first = harness.execute('lorem2');
            const second = harness.execute('json2 abc');
            await settle();
            expect(load).toHaveBeenCalledTimes(1);
            gate.resolve({ processors: chunk.processors });
            const [a, b] = await Promise.all([first, second]);
            expect(a.stdout.join('\n')).toBe('L');
            expect(b.stdout.join('\n')).toBe('ABC');
            expect(load).toHaveBeenCalledTimes(1);
            expect(isLazyCommand(harness.registry.findProcessor('lorem2', [])!)).toBeFalse();
            expect(isLazyCommand(harness.registry.findProcessor('json2', [])!)).toBeFalse();
        });

        it('fails both with the message when the load fails, and retries later', async () => {
            const gate = deferred();
            const chunk = makeChunk();
            let attempt = 0;
            const { harness, load } = setup('lazy', () => (++attempt === 1 ? gate.promise : Promise.resolve({ processors: chunk.processors })));
            const first = harness.execute('lorem2');
            const second = harness.execute('json2 abc');
            await settle();
            gate.reject(new Error('offline'));
            const [a, b] = await Promise.all([first, second]);
            expect(a.exitCode).not.toBe(0);
            expect(a.stderr.join('\n')).toContain(OFFLINE);
            expect(b.exitCode).not.toBe(0);
            expect(b.stderr.join('\n')).toContain('Could not load the "json2" command. Check the connection and try again.');
            expect(load).toHaveBeenCalledTimes(1);
            const retried = await harness.execute('lorem2');
            expect(retried.stdout.join('\n')).toBe('L');
            expect(load).toHaveBeenCalledTimes(2);
        });
    });

    describe('registry details', () => {
        it('initializes once when the first load fails and the second works', async () => {
            let attempt = 0;
            const chunk = makeChunk();
            const { harness } = setup('lazy', async () => {
                if (++attempt === 1) throw new Error('offline');
                return { processors: chunk.processors };
            });
            expect((await harness.execute('lorem2')).exitCode).not.toBe(0);
            expect(chunk.initialize).not.toHaveBeenCalled();
            expect((await harness.execute('lorem2')).stdout.join('\n')).toBe('L');
            expect(chunk.initialize).toHaveBeenCalledTimes(1);
            await harness.execute('lorem2');
            expect(chunk.initialize).toHaveBeenCalledTimes(1);
        });

        it('hands the processors to the initialization again when the swap is retried', async () => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const [stub] = lazyCommands([manifestOf(chunk.lorem2)], async () => ({ processors: [chunk.lorem2] }));
            registry.registerProcessor(stub);
            const seen: ICliCommandProcessor[][] = [];
            registry.onProcessorsLoaded = async (ps) => {
                seen.push(ps);
                if (seen.length === 1) throw new Error('init failed');
            };
            await expectAsync(registry.resolveProcessor(stub)).toBeRejected();
            await registry.resolveProcessor(stub);
            expect(seen).toEqual([[chunk.lorem2], [chunk.lorem2]]);
            await registry.resolveProcessor(stub);
            expect(seen.length).toBe(2);
        });

        it('retries a swap whose initialization failed', async () => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const [stub] = lazyCommands([manifestOf(chunk.lorem2)], async () => ({ processors: [chunk.lorem2] }));
            registry.registerProcessor(stub);
            let fail = true;
            registry.onProcessorsLoaded = async () => {
                if (fail) throw new Error('init failed');
            };
            await expectAsync(registry.resolveProcessor(stub)).toBeRejectedWithError('init failed');
            fail = false;
            expect(await registry.resolveProcessor(stub)).toBe(chunk.lorem2);
        });

        it('keeps the loaded command when the same stubs are registered again', async () => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const lorem2 = { ...chunk.lorem2, metadata: { module: 'text' } };
            const stubs = lazyCommands([manifestOf(lorem2)], async () => ({ processors: [lorem2] }));
            registry.registerProcessor(stubs[0]);
            await registry.resolveProcessor(stubs[0]);
            registry.registerProcessor(stubs[0]);
            expect(registry.findProcessor('lorem2', [])).toBe(lorem2);
        });

        it('returns what is registered when another registration replaced the stub while it loaded', async () => {
            const registry = new CliCommandProcessorRegistry();
            const chunk = makeChunk();
            const lorem2 = { ...chunk.lorem2, metadata: { module: 'text' } };
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            const [stub] = lazyCommands([{ command: 'lorem2', description: 'l' }], async () => {
                await gate;
                return { processors: [lorem2] };
            });
            registry.registerProcessor(stub);
            const resolving = registry.resolveProcessor(stub);
            const replacement: ICliCommandProcessor = { command: 'lorem2', description: 'replacement', processCommand: async () => undefined };
            registry.registerProcessor(replacement);
            release();
            expect(await resolving).toBe(replacement);
            expect(registry.findProcessor('lorem2', [])).toBe(replacement);
        });
    });

    describe('an eager command of the same name as a stub (the files plugin has its own `diff`)', () => {
        const eager = (command: string): ICliCommandProcessor => ({
            command,
            description: `eager ${command}`,
            processCommand: async () => undefined,
        });
        const realOf = (command: string): ICliCommandProcessor => ({
            command,
            description: `real ${command}`,
            processCommand: async () => undefined,
        });
        const stubsOf = () =>
            lazyCommands(
                [
                    { command: 'a2', description: 'a2' },
                    { command: 'b2', description: 'b2' },
                ],
                async () => ({ processors: [realOf('a2'), realOf('b2')] }),
            );

        it('registered after the stubs replaces the stub, and stays when the group loads', async () => {
            const registry = new CliCommandProcessorRegistry();
            const [stubA, stubB] = stubsOf();
            registry.registerProcessor(stubA);
            registry.registerProcessor(stubB);
            const eagerA = eager('a2');
            registry.registerProcessor(eagerA);
            expect(registry.findProcessor('a2', [])).toBe(eagerA);

            const real = await registry.resolveProcessor(stubB);
            expect(real.description).toBe('real b2');
            expect(registry.findProcessor('b2', [])).toBe(real);
            expect(registry.findProcessor('a2', [])).toBe(eagerA);
        });

        it('is replaced by stubs registered after it, as a later plugin would', async () => {
            const registry = new CliCommandProcessorRegistry();
            const eagerA = eager('a2');
            registry.registerProcessor(eagerA);
            const [stubA, stubB] = stubsOf();
            registry.registerProcessor(stubA);
            registry.registerProcessor(stubB);
            // the registry holds its own copy of the stub
            expect(registry.findProcessor('a2', [])).not.toBe(eagerA);
            expect(isLazyCommand(registry.findProcessor('a2', [])!)).toBeTrue();

            const real = await registry.resolveProcessor(stubA);
            expect(real.description).toBe('real a2');
            expect(registry.findProcessor('a2', [])).toBe(real);
        });
    });

    describe('through the boot service', () => {
        const noop = () => undefined;
        const store = { getState: () => ({}), updateState: noop, select: () => ({ subscribe: () => ({ unsubscribe: noop }) }), subscribe: () => ({ unsubscribe: noop }), persist: async () => undefined, initialize: async () => undefined };
        const kv = { get: async () => undefined, set: async () => undefined, remove: async () => undefined, clear: async () => undefined, register: noop, unregister: noop };
        const stateManager = { getProcessorStateStore: () => store, getStateStore: () => store, getStoreEntries: () => [] };
        const services: any = {
            get: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
            getAll: () => [],
            getRequired: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
            set: noop,
            remove: noop,
        };
        const context: any = {
            writer: { write: noop, writeln: noop, writeWarning: noop, writeError: noop, writeSuccess: noop, writeInfo: noop, wrapInColor: (t: string) => t },
            logger: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
            spinner: { show: noop, hide: noop },
            translator: { addTranslations: noop },
            services,
            process: { exit: noop },
            onAbort: { subscribe: () => ({ unsubscribe: noop }) },
            options: undefined,
            createInterval: () => ({ clear: noop }),
            createTimeout: () => ({ clear: noop }),
            backgroundServices: {},
        };
        const factory = (name: string, load: jasmine.Spy, chunk: ReturnType<typeof makeChunk>): ICliModule => ({
            apiVersion: 3,
            name,
            version: '1.0.0',
            description: name,
            processors: lazyCommands(chunk.processors.map(manifestOf), load),
        });

        it('initializes the real processor once, with a context, and never the stub', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const chunk = makeChunk();
            const load = jasmine.createSpy('load').and.resolveTo({ processors: chunk.processors });
            const module = factory('text-module', load, chunk);
            await boot.boot(context, [module]);
            const stub = registry.findProcessor('lorem2', [])!;
            expect(isLazyCommand(stub)).toBeTrue();
            expect(stub.initialize).toBeUndefined();
            expect(chunk.initialize).not.toHaveBeenCalled();

            await Promise.all([registry.resolveProcessor(stub), registry.resolveProcessor(registry.findProcessor('json2', [])!)]);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(chunk.initialize).toHaveBeenCalledTimes(1);
            expect(chunk.initialize.calls.argsFor(0)[0]).toBeDefined();
        });

        it('removes the loaded commands with the module, and boots stubs again after a new registration', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const chunk = makeChunk();
            // a chunk command that has no stub
            const extra: ICliCommandProcessor = { command: 'extra2', description: 'x', processCommand: async () => undefined };
            const load = jasmine.createSpy('load').and.callFake(async () => ({ processors: [...chunk.processors, extra] }));
            // lorem2 is sealed: make it removable for this spec
            chunk.lorem2.metadata = { module: 'text' };
            const module = factory('text-module', load, chunk);
            await boot.boot(context, [module]);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(registry.findProcessor('extra2', [])).toBe(extra);

            boot.getModuleRegistry().unregister('text-module');
            for (const name of ['lorem2', 'json2', 'extra2']) {
                expect(registry.findProcessor(name, [])).toBeUndefined();
            }
            expect((boot as any).initializedProcessors.has(chunk.lorem2)).toBeFalse();
            expect((boot as any).initializedProcessors.has(extra)).toBeFalse();

            // registered again (a new package of the same name): stubs again, a new load on use
            const again = factory('text-module', load, chunk);
            await boot.getModuleRegistry().register(again);
            expect(isLazyCommand(registry.findProcessor('lorem2', [])!)).toBeTrue();
            expect(load).toHaveBeenCalledTimes(1);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(load).toHaveBeenCalledTimes(2);
            expect(chunk.initialize).toHaveBeenCalledTimes(2);
        });

        const baseModule = (): { module: ICliModule; base: ICliCommandProcessor; own: ICliCommandProcessor } => {
            const own: ICliCommandProcessor = { command: 'own', description: 'own sub', processCommand: async () => undefined };
            const base: ICliCommandProcessor = { command: 'base2', description: 'A base', processors: [own], processCommand: async () => undefined };
            return { module: { apiVersion: 3, name: 'base-module', version: '1.0.0', description: 'b', processors: [base] }, base, own };
        };
        const subNames = (registry: CliCommandProcessorRegistry) => registry.findProcessor('base2', [])!.processors!.map((p) => p.command);

        it('removes the sub-commands of a lazy extension with its module, after its first use', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const { module, base } = baseModule();
            const logs: ICliCommandProcessor = { command: 'logs2', description: 'logs sub', processCommand: async () => undefined };
            const ext: ICliCommandProcessor = { command: 'base2', description: 'ext', extendsProcessor: true, processors: [logs], processCommand: async () => undefined };
            const load = jasmine.createSpy('load').and.callFake(async () => ({ processors: [ext] }));
            const extModule = (): ICliModule => ({
                apiVersion: 3,
                name: 'ext-module',
                version: '1.0.0',
                description: 'e',
                processors: lazyCommands([{ command: 'base2', extendsProcessor: true, processors: [{ command: 'logs2' }] }], load),
            });
            await boot.boot(context, [module, extModule()]);
            expect(subNames(registry)).toEqual(['own', 'logs2']);
            await registry.resolveProcessor(registry.findProcessor('base2', ['logs2'])!);
            expect(registry.findProcessor('base2', ['logs2'])).toBe(logs);

            boot.getModuleRegistry().unregister('ext-module');
            expect(registry.findProcessor('base2', [])).toBe(base);
            expect(subNames(registry)).toEqual(['own']);
            expect(registry.findProcessor('base2', ['logs2'])).toBeUndefined();
            expect(registry.describe({ command: 'base2' })[0].commands.map((c) => c.name)).toEqual(['own']);

            await boot.getModuleRegistry().register(extModule());
            expect(isLazyCommand(registry.findProcessor('base2', ['logs2'])!)).toBeTrue();
            expect(load).toHaveBeenCalledTimes(1);
            await registry.resolveProcessor(registry.findProcessor('base2', ['logs2'])!);
            expect(load).toHaveBeenCalledTimes(2);
        });

        it('initializes an extension of the chunk that has no stub once, and removes it with the module', async () => {
            const registry = new CliCommandProcessorRegistry();
            const boot = new CliBoot(registry, services);
            const { module } = baseModule();
            const chunk = makeChunk();
            chunk.lorem2.metadata = { module: 'text' }; // sealed commands stay until a reload
            const init = jasmine.createSpy('extInit').and.resolveTo();
            const logs: ICliCommandProcessor = { command: 'logs2', description: 'logs sub', processCommand: async () => undefined };
            const ext: ICliCommandProcessor = { command: 'base2', description: 'ext', extendsProcessor: true, initialize: init, processors: [logs], processCommand: async () => undefined };
            const lazyModule: ICliModule = {
                apiVersion: 3,
                name: 'lazy-module',
                version: '1.0.0',
                description: 'l',
                processors: lazyCommands([manifestOf(chunk.lorem2)], async () => ({ processors: [chunk.lorem2, ext] })),
            };
            await boot.boot(context, [module, lazyModule]);
            expect(subNames(registry)).toEqual(['own']);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            await registry.resolveProcessor(registry.findProcessor('lorem2', [])!);
            expect(subNames(registry)).toEqual(['own', 'logs2']);
            expect(init).toHaveBeenCalledTimes(1);

            boot.getModuleRegistry().unregister('lazy-module');
            expect(subNames(registry)).toEqual(['own']);
            expect(registry.findProcessor('lorem2', [])).toBeUndefined();
        });
    });
});

describe('stubs shared by several registries (two engines on one page)', () => {
    /** One `lazyCommands` result, as a module file evaluated once hands out; the chunk has a command with a sub-command. */
    function sharedModule() {
        const initialize = jasmine.createSpy('initialize').and.resolveTo();
        const sub: ICliCommandProcessor = {
            command: 'sub',
            description: 'sub command',
            processCommand: async (_c, ctx) => ctx.writer.writeln('SUB'),
        };
        const base: ICliCommandProcessor = {
            command: 'shared',
            description: 'A shared base',
            initialize,
            processors: [sub],
            processCommand: async (_c, ctx) => ctx.writer.writeln('BASE'),
        };
        const manifest = [{ command: 'shared', description: base.description, processors: [{ command: 'sub', description: 'sub command' }] }];
        const load = jasmine.createSpy('load').and.callFake(async () => ({ processors: [base] }));
        const stubs = lazyCommands(manifest, load);
        const stubProcessors = stubs.map((s) => s.processors);
        const stubSubs = stubs.flatMap((s) => s.processors ?? []);
        return { base, sub, initialize, load, stubs, stubProcessors, stubSubs };
    }

    const engine = (...processors: ICliCommandProcessor[]) => {
        const harness = new CliTestHarness();
        harness.registerProcessors([new CliHelpCommandProcessor(), ...processors]);
        return harness;
    };
    const subsOf = (h: CliTestHarness) => h.registry.findProcessor('shared', [])!.processors!.map((p) => p.command);

    it('a swap in one engine leaves the other lazy; its own swap and initialize happen once each', async () => {
        const m = sharedModule();
        const a = engine(...m.stubs);
        const b = engine(...m.stubs);

        expect((await a.execute('shared sub')).stdout.join('\n')).toBe('SUB');
        expect(m.initialize).toHaveBeenCalledTimes(1);
        expect(isLazyCommand(a.registry.findProcessor('shared', [])!)).toBeFalse();
        // B is untouched: the command and its sub-command are still stubs
        expect(isLazyCommand(b.registry.findProcessor('shared', [])!)).toBeTrue();
        expect(isLazyCommand(b.registry.findProcessor('shared', ['sub'])!)).toBeTrue();

        expect((await b.execute('shared sub')).stdout.join('\n')).toBe('SUB');
        expect(isLazyCommand(b.registry.findProcessor('shared', [])!)).toBeFalse();
        expect(m.initialize).toHaveBeenCalledTimes(2);
        const [ctxA] = m.initialize.calls.argsFor(0);
        const [ctxB] = m.initialize.calls.argsFor(1);
        expect(ctxA).toBeDefined();
        expect(ctxB).toBeDefined();
        expect(ctxB).not.toBe(ctxA);
        // the chunk loaded once for the page
        expect(m.load).toHaveBeenCalledTimes(1);

        await a.execute('shared sub');
        await b.execute('shared sub');
        expect(m.initialize).toHaveBeenCalledTimes(2);
    });

    it('an eager extension registered in one engine is not seen by the other, before and after the load', async () => {
        const m = sharedModule();
        const logs: ICliCommandProcessor = { command: 'logs3', description: 'logs sub', processCommand: async (_c, ctx) => ctx.writer.writeln('LOGS') };
        const ext: ICliCommandProcessor = { command: 'shared', description: 'ext', extendsProcessor: true, processors: [logs], processCommand: async () => undefined };
        const a = engine(...m.stubs, ext);
        const b = engine(...m.stubs);

        expect(subsOf(a)).toEqual(['sub', 'logs3']);
        expect(subsOf(b)).toEqual(['sub']);

        await a.execute('shared sub');
        await b.execute('shared sub');
        expect(subsOf(a)).toEqual(['sub', 'logs3']);
        expect(subsOf(b)).toEqual(['sub']);
        expect((await a.execute('shared logs3')).stdout.join('\n')).toBe('LOGS');
        expect((await b.execute('shared logs3')).stderr.length).toBeGreaterThan(0);
    });

    it('a sub-command two engines share has one parent for both, whichever engine loaded the command last', async () => {
        const m = sharedModule();
        const logs: ICliCommandProcessor = { command: 'logs3', description: 'logs sub', processCommand: async (_c, ctx) => ctx.writer.writeln('LOGS') };
        const ext: ICliCommandProcessor = { command: 'shared', description: 'ext', extendsProcessor: true, processors: [logs], processCommand: async () => undefined };
        // both engines hold the one module object: the extension and its sub-command are shared
        const a = engine(...m.stubs, ext);
        const b = engine(...m.stubs, ext);

        await a.execute('shared sub');
        await b.execute('shared sub');

        // the parent is the command the chunk delivered (the same object in both engines), not a view one engine made
        expect((logs as any).parent).toBe(m.base);
        expect((m.sub as any).parent).toBe(m.base);
        expect(a.registry.getRootProcessor(logs as any)).toBe(m.base);
        expect(b.registry.getRootProcessor(logs as any)).toBe(m.base);
        expect((await a.execute('shared logs3')).stdout.join('\n')).toBe('LOGS');
        expect((await b.execute('shared logs3')).stdout.join('\n')).toBe('LOGS');
    });

    it('unloading the module in one engine leaves the commands of the other working', async () => {
        const m = sharedModule();
        const a = engine(...m.stubs);
        const b = engine(...m.stubs);
        await a.execute('shared sub');

        for (const stub of m.stubs) a.registry.unregisterProcessor(stub);
        expect(a.registry.findProcessor('shared', [])).toBeUndefined();

        expect(isLazyCommand(b.registry.findProcessor('shared', [])!)).toBeTrue();
        expect((await b.execute('shared sub')).stdout.join('\n')).toBe('SUB');
        expect((await b.execute('shared')).stdout.join('\n')).toBe('BASE');
        expect(subsOf(b)).toEqual(['sub']);
    });

    it('registering the same stubs again in one registry keeps its copy', async () => {
        const m = sharedModule();
        const a = engine(...m.stubs);
        const copy = a.registry.findProcessor('shared', [])!;
        a.registerProcessors(m.stubs);
        expect(a.registry.findProcessor('shared', [])).toBe(copy);
        expect(a.registry.processors.filter((p) => p.command === 'shared').length).toBe(1);
    });

    it('unloading the module through the boot service in one engine leaves the other working', async () => {
        const m = sharedModule();
        const module: ICliModule = { apiVersion: 3, name: 'shared-module', version: '1.0.0', description: 'shared', processors: m.stubs };
        const noop = () => undefined;
        const store = { getState: () => ({}), updateState: noop, select: () => ({ subscribe: () => ({ unsubscribe: noop }) }), subscribe: () => ({ unsubscribe: noop }), persist: async () => undefined, initialize: async () => undefined };
        const kv = { get: async () => undefined, set: async () => undefined, remove: async () => undefined, clear: async () => undefined, register: noop, unregister: noop };
        const stateManager = { getProcessorStateStore: () => store, getStateStore: () => store, getStoreEntries: () => [] };
        const services: any = {
            get: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
            getAll: () => [],
            getRequired: (token: string) => (token === 'cli-state-store-manager' ? stateManager : kv),
            set: noop,
            remove: noop,
        };
        const context: any = {
            writer: { write: noop, writeln: noop, writeWarning: noop, writeError: noop, writeSuccess: noop, writeInfo: noop, wrapInColor: (t: string) => t },
            logger: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
            spinner: { show: noop, hide: noop },
            translator: { addTranslations: noop },
            services,
            process: { exit: noop },
            onAbort: { subscribe: () => ({ unsubscribe: noop }) },
            options: undefined,
            createInterval: () => ({ clear: noop }),
            createTimeout: () => ({ clear: noop }),
            backgroundServices: {},
        };
        const registryA = new CliCommandProcessorRegistry();
        const bootA = new CliBoot(registryA, services);
        await bootA.boot(context, [module]);
        await registryA.resolveProcessor(registryA.findProcessor('shared', ['sub'])!);

        const b = engine(...m.stubs);
        bootA.getModuleRegistry().unregister('shared-module');
        expect(registryA.findProcessor('shared', [])).toBeUndefined();

        expect(isLazyCommand(b.registry.findProcessor('shared', [])!)).toBeTrue();
        expect((await b.execute('shared sub')).stdout.join('\n')).toBe('SUB');
        expect((await b.execute('shared')).stdout.join('\n')).toBe('BASE');
        m.stubs.forEach((stub, i) => expect(stub.processors).toBe(m.stubProcessors[i]));
    });

    it('registers a copy: the stubs the module holds are never the registered objects', () => {
        const m = sharedModule();
        const a = engine(...m.stubs);
        const registered = a.registry.findProcessor('shared', [])!;
        expect(registered).not.toBe(m.stubs[0]);
        expect(isLazyCommand(registered)).toBeTrue();
        expect((registered as any).group).toBe((m.stubs[0] as any).group);
        expect(registered.processors![0]).not.toBe(m.stubs[0].processors![0]);
        expect((registered.processors![0] as any).parent).toBe(registered);
    });

    it('leaves the stubs the module holds unchanged after swaps, extensions and unloading', async () => {
        const m = sharedModule();
        const logs: ICliCommandProcessor = { command: 'logs3', description: 'logs sub', processCommand: async () => undefined };
        const ext: ICliCommandProcessor = { command: 'shared', description: 'ext', extendsProcessor: true, processors: [logs], processCommand: async () => undefined };
        const a = engine(...m.stubs, ext);
        const b = engine(...m.stubs);
        await a.execute('shared sub');
        await b.execute('shared sub');
        a.registry.unregisterProcessor(ext);
        for (const stub of m.stubs) b.registry.unregisterProcessor(stub);

        m.stubs.forEach((stub, i) => {
            expect(stub.processors).toBe(m.stubProcessors[i]);
            expect(Object.getOwnPropertyDescriptor(stub, 'processors')!.get).toBeUndefined();
            expect(stub.processors!.map((p) => p.command)).toEqual(['sub']);
        });
        m.stubSubs.forEach((sub) => expect((sub as any).parent).toBe(m.stubs[0]));
        expect(isLazyCommand(m.stubs[0])).toBeTrue();
    });
});

