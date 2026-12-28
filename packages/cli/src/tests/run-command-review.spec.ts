import {
    CliProcessCommand,
    CliRunExitCode,
    ICliCommandGuard,
    ICliCommandGuard_TOKEN,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
    splitShellWords,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliProcessRegistry, CliProcessRegistry_TOKEN } from '../lib/services/cli-process-registry';
import { CliArgsParser } from '../lib/parsers/args-parser';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Spied = ICliCommandProcessor & { invoked: number };

/** A processor that counts how often it was invoked. */
function spied(
    command: string,
    run: (c: CliProcessCommand, ctx: ICliExecutionContext) => Promise<void> | void = () => undefined,
    extra: Partial<ICliCommandProcessor> = {},
): Spied {
    const p: any = {
        command,
        description: `test ${command}`,
        invoked: 0,
        async processCommand(c: CliProcessCommand, ctx: ICliExecutionContext) {
            p.invoked++;
            await run(c, ctx);
        },
        ...extra,
    };
    return p;
}

describe('run() review: an abort before the command hooks up its signal (C1)', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
    });

    it('an already aborted signal never starts the command (string form)', async () => {
        const p = spied('deleter');
        harness.registerProcessor(p);
        const ac = new AbortController();
        ac.abort();
        const result = await harness.run('deleter', { signal: ac.signal });
        await pause(20);
        expect(p.invoked).toBe(0);
        expect(result.exitCode).toBe(CliRunExitCode.Aborted);
        expect(result.error?.code).toBe('aborted');
    });

    it('an already aborted signal never starts the command (object form)', async () => {
        const p = spied('deleter');
        harness.registerProcessor(p);
        const ac = new AbortController();
        ac.abort();
        const result = await harness.run({ command: 'deleter', args: ['DELETE FROM orders'], options: { yes: true } }, { signal: ac.signal });
        await pause(20);
        expect(p.invoked).toBe(0);
        expect(result).toEqual(jasmine.objectContaining({ exitCode: 130 }));
        expect(result.error?.code).toBe('aborted');
    });

    it('an abort while an async guard runs is seen: the command is not invoked', async () => {
        let release!: () => void;
        let gate = new Promise<void>((resolve) => (release = resolve));
        const guard: ICliCommandGuard = { name: 'slow', canActivate: async () => (await gate, true) };
        harness.services.set({ provide: ICliCommandGuard_TOKEN, useValue: guard, multi: true });
        const p = spied('guarded');
        harness.registerProcessor(p);
        const ac = new AbortController();
        const pending = harness.run('guarded', { signal: ac.signal });
        await pause(10);
        ac.abort();
        const result = await pending;
        expect(result.error?.code).toBe('aborted');
        release();
        await pause(30);
        expect(p.invoked).toBe(0);

        gate = new Promise<void>((resolve) => (release = resolve));
        const object = spied('guarded2');
        harness.registerProcessor(object);
        const ac2 = new AbortController();
        const pending2 = harness.run({ command: 'guarded2' }, { signal: ac2.signal });
        await pause(10);
        ac2.abort();
        expect((await pending2).error?.code).toBe('aborted');
        release();
        await pause(30);
        expect(object.invoked).toBe(0);
    });

    it('a timeout during a guard is seen the same way', async () => {
        const guard: ICliCommandGuard = { name: 'slow', canActivate: async () => (await pause(80), true) };
        harness.services.set({ provide: ICliCommandGuard_TOKEN, useValue: guard, multi: true });
        const p = spied('guarded');
        harness.registerProcessor(p);
        const result = await harness.run('guarded', { timeoutMs: 20 });
        expect(result.error?.code).toBe('timeout');
        await pause(120);
        expect(p.invoked).toBe(0);
    });

    it('an abort that lands between the hooks and the command is seen: the command is not invoked', async () => {
        const ac = new AbortController();
        const p = spied('hooked', () => undefined, {
            hooks: [{ when: 'before', execute: () => ac.abort() }] as any,
        });
        harness.registerProcessor(p);
        const result = await harness.run('hooked', { signal: ac.signal });
        await pause(20);
        expect(p.invoked).toBe(0);
        expect(result.error?.code).toBe('aborted');
    });

    it('a command that is aborted while it runs sees its signal aborted', async () => {
        let first: boolean | undefined;
        const p = spied('slowpoke', async (_c, ctx) => {
            first = ctx.signal!.aborted;
            await new Promise<void>((resolve) => ctx.signal!.addEventListener('abort', () => resolve(), { once: true }));
            first = ctx.signal!.aborted;
        });
        harness.registerProcessor(p);
        const ac = new AbortController();
        const pending = harness.run('slowpoke', { signal: ac.signal });
        await pause(10);
        ac.abort();
        await pending;
        await pause(10);
        expect(first).toBeTrue();
    });

    it('after an abort or a timeout the process entry is ended, not left running', async () => {
        const registry = harness.services.get<CliProcessRegistry>(CliProcessRegistry_TOKEN)!;
        harness.registerProcessor(spied('hang', () => new Promise<void>(() => undefined)));
        await harness.run('hang', { timeoutMs: 20 });
        await harness.run({ command: 'hang' }, { timeoutMs: 20 });
        const entries = registry.list();
        expect(entries.length).toBe(2);
        expect(entries.every((e) => e.status !== 'running')).toBeTrue();
    });
});

const flush = async () => {
    for (let i = 0; i < 100; i++) await Promise.resolve();
};

describe('run() review: a non-interactive run does not take over the terminal (I2)', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
    });

    const refused = async (name: string, act: (ctx: any) => unknown | Promise<unknown>) => {
        const p = spied(name, async (_c, ctx) => void (await act(ctx)));
        harness.registerProcessor(p);
        for (const form of [name, { command: name }] as const) {
            const result = await harness.run(form);
            expect(result.exitCode).withContext(name).toBe(1);
            expect(result.error?.code).withContext(name).toBe('interactive');
        }
    };

    it('full screen, a context processor and submitCommand are refused with code interactive', async () => {
        await refused('fs', (ctx) => ctx.enterFullScreenMode({ command: 'x' }));
        await refused('ctx', (ctx) => ctx.setContextProcessor({ command: 'x' }));
        await refused('submit', (ctx) => ctx.submitCommand('help'));
        await refused('terminal', (ctx) => ctx.terminal.onData(() => undefined));
    });

    it('the person\'s own terminal is untouched: nothing reached the host context', async () => {
        const calls: string[] = [];
        const original = (harness as any).createContext.bind(harness);
        (harness as any).createContext = (w: unknown) => {
            const c = original(w);
            c.enterFullScreenMode = () => calls.push('full');
            c.setContextProcessor = () => calls.push('ctx');
            c.submitCommand = async () => void calls.push('submit');
            c.showPrompt = () => calls.push('prompt');
            return c;
        };
        harness.registerProcessor(
            spied('greedy', (_c, ctx) => {
                ctx.showPrompt();
                ctx.clearLine();
                try {
                    ctx.enterFullScreenMode({ command: 'x' } as any);
                } catch {
                    // refused
                }
            }),
        );
        await harness.run('greedy');
        expect(calls).toEqual([]);
        // An interactive run reaches the terminal as before
        await harness.run('greedy', { interactive: true });
        expect(calls).toEqual(['prompt', 'full']);
    });

    it('terminal.write of a captured run lands in the output', async () => {
        harness.registerProcessor(spied('raw', (_c, ctx) => ctx.terminal.write('plain text')));
        const result = await harness.run('raw');
        expect(result.output).toContain('plain text');
    });

    describe('default timeout', () => {
        beforeEach(() => jasmine.clock().install());
        afterEach(() => jasmine.clock().uninstall());

        it('a non-interactive run stops after 60,000 ms by default', async () => {
            harness.registerProcessor(spied('stuck', () => new Promise<void>(() => undefined)));
            let done: any;
            const pending = harness.run('stuck').then((r) => (done = r));
            await flush();
            jasmine.clock().tick(59999);
            await flush();
            expect(done).toBeUndefined();
            jasmine.clock().tick(2);
            await pending;
            expect(done.error.code).toBe('timeout');
            expect(done.exitCode).toBe(124);
        });

        it('timeoutMs: 0 means no timeout, and so does an interactive run', async () => {
            harness.registerProcessor(spied('stuck', () => new Promise<void>(() => undefined)));
            let done: unknown;
            const ac = new AbortController();
            const a = harness.run('stuck', { timeoutMs: 0, signal: ac.signal }).then((r) => (done = r));
            const b = harness.run('stuck', { interactive: true, signal: ac.signal }).then((r) => (done = r));
            await flush();
            jasmine.clock().tick(10 * 60 * 1000);
            await flush();
            expect(done).toBeUndefined();
            ac.abort();
            await Promise.all([a, b]);
        });
    });
});

describe('run() review: commands resolve from the root registry (I3)', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
        const original = (harness as any).createContext.bind(harness);
        (harness as any).createContext = (w: unknown) => {
            const c = original(w);
            c.contextProcessor = {
                command: 'repl',
                description: 'repl',
                processors: [
                    spied('inner', (_c, ctx) => ctx.process.output('inner')),
                    spied('give', (_c, ctx) => ctx.process.output('from the context')),
                ],
                processCommand: async () => undefined,
            };
            return c;
        };
        harness.registerProcessor(spied('give', (_c, ctx) => ctx.process.output('from the root')));
    });

    it('both forms ignore the person\'s context processor by default', async () => {
        expect((await harness.run('give')).data).toBe('from the root');
        expect((await harness.run({ command: 'give' })).data).toBe('from the root');
        expect((await harness.run('inner')).error?.code).toBe('not_found');
        expect((await harness.run({ command: 'inner' })).exitCode).toBe(127);
    });

    it('inContext: true uses the context\'s commands, in both forms', async () => {
        expect((await harness.run('give', { inContext: true })).data).toBe('from the context');
        expect((await harness.run({ command: 'give' }, { inContext: true })).data).toBe('from the context');
        expect((await harness.run('inner', { inContext: true })).data).toBe('inner');
    });
});

describe('run() review: a command that throws (I4)', () => {
    it('reports its own message and name, in both forms', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(
            spied('boom', () => {
                throw new TypeError('kaboom');
            }),
        );
        for (const form of ['boom', { command: 'boom' }] as const) {
            const result = await harness.run(form);
            expect(result.exitCode).toBe(1);
            expect(result.error).toEqual({ message: 'kaboom', code: 'failed', name: 'TypeError' });
        }
    });
});

describe('run() review: the object form never guesses (I5)', () => {
    let harness: CliTestHarness;
    let seen: CliProcessCommand | undefined;
    beforeEach(() => {
        harness = new CliTestHarness();
        seen = undefined;
        harness.registerProcessor(
            spied(
                'grp',
                undefined,
                {
                    aliases: ['g'],
                    processors: [
                        spied('sub', (c) => void (seen = c), { acceptsRawInput: true, aliases: ['s'] }),
                        spied('leaf', (c) => void (seen = c), { acceptsRawInput: true }),
                    ],
                },
            ),
        );
        harness.registerProcessor(spied('echo2', (c) => void (seen = c), { acceptsRawInput: true }));
    });

    it('the command is a string or an array of words, aliases included', async () => {
        for (const command of ['grp sub', ['grp', 'sub'], 'g s', ['G', 'S']]) {
            seen = undefined;
            const result = await harness.run({ command, args: ['x'] });
            expect(result.exitCode).withContext(JSON.stringify(command)).toBe(0);
            expect((seen as CliProcessCommand | undefined)?.positionals).toEqual(['x']);
        }
    });

    it('a word that names no command or sub-command is 127 and names the word', async () => {
        const missing = await harness.run({ command: 'grp nope' });
        expect(missing.exitCode).toBe(127);
        expect(missing.error?.code).toBe('not_found');
        expect(missing.error?.message).toContain('nope');
        expect(seen).toBeUndefined();
        const dropped = await harness.run({ command: 'echo2 dropped words', args: ['a'] });
        expect(dropped.exitCode).toBe(127);
        expect(dropped.error?.message).toContain('dropped');
        expect((await harness.run({ command: ['grp', 'sub', 'extra'] })).error?.message).toContain('extra');
        expect((await harness.run({ command: [] })).exitCode).toBe(127);
    });

    it('args are positionals, one by one; value is quoted so the words survive a re-parse', async () => {
        const args = ['a b', 'c', "it's", '$HOME', '--x', '"quoted"', ''];
        await harness.run({ command: 'echo2', args });
        expect((seen as CliProcessCommand | undefined)?.positionals).toEqual(args);
        expect(splitShellWords((seen as CliProcessCommand).value!)).toEqual(args);
        await harness.run({ command: 'echo2' });
        expect((seen as CliProcessCommand | undefined)?.value).toBeUndefined();
        expect((seen as CliProcessCommand | undefined)?.positionals).toEqual([]);
    });
});

describe('repeatable options (I7)', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
        const params: ICliCommandParameterDescriptor[] = [
            { name: 'tag', aliases: ['t'], type: 'string', repeatable: true, description: 'tag', required: false },
            { name: 'label', type: 'string', description: 'label', required: false },
            { name: 'kind', type: 'array', description: 'kind', required: false },
        ];
        harness.registerProcessor(spied('rep', (c, ctx) => ctx.process.output({ args: c.args }), { parameters: params, acceptsRawInput: true }));
    });

    it('typed: several values give an array, one value gives a one-element array, text stays text', async () => {
        expect((await harness.execute('rep --tag a --tag=b -t 3')).data.args.tag).toEqual(['a', 'b', '3']);
        expect((await harness.execute('rep --tag 0042')).data.args.tag).toEqual(['0042']);
        expect((await harness.execute('rep --tag 0042')).data.args.t).toEqual(['0042']);
    });

    it('a non-repeatable option keeps the last value', async () => {
        expect((await harness.execute('rep --label a --label b')).data.args.label).toBe('b');
    });

    it('the object form agrees', async () => {
        expect((await harness.run({ command: 'rep', options: { tag: ['a', 'b'] } })).data).toEqual({ args: jasmine.objectContaining({ tag: ['a', 'b'] }) } as any);
        expect(((await harness.run({ command: 'rep', options: { tag: 'a' } })).data as any).args.tag).toEqual(['a']);
        expect(((await harness.run({ command: 'rep', options: { kind: 'x' } })).data as any).args.kind).toEqual(['x']);
        expect(((await harness.run({ command: 'rep', options: { label: 'a' } })).data as any).args.label).toBe('a');
    });
});

describe('option values without a declared type behave as before (I8)', () => {
    it('a declared string option takes the typed text; without raw, the parsed value passes through', () => {
        const processor = { command: 'p', description: '', parameters: [{ name: 'port', type: 'string', required: false, description: '' }] } as any;
        const raw = { name: 'port', value: 8080 } as any;
        Object.defineProperty(raw, 'raw', { value: '8080', enumerable: false });
        expect(CliArgsParser.convertToRecord([raw], processor)['port']).toBe('8080');
        expect(CliArgsParser.convertToRecord([{ name: 'port', value: 8080 }], processor)['port']).toBe(8080);
    });

    it('options that are undeclared or declared with another type convert exactly as at HEAD', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(
            spied('conv', (c, ctx) => ctx.process.output(c.args), {
                acceptsRawInput: true,
                parameters: [{ name: 'obj', type: 'object', required: false, description: 'o' }],
            }),
        );
        const { data } = await harness.execute('conv --port=8080 --flag=true --id=007 --obj=12 --huge=12345678901234567890');
        expect(data.port).toBe(8080);
        expect(data.flag).toBe(true);
        expect(data.id).toBe(7);
        expect(data.obj).toBe(12);
        expect(data.huge).toBe(Number('12345678901234567890'));
    });
});

describe('run() result and the person\'s status (Minor)', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
    });

    it('data is only what process.output returned; text written to the terminal is output', async () => {
        harness.registerProcessor(spied('texty', (_c, ctx) => ctx.writer.writeln('just text')));
        harness.registerProcessor(spied('typed', (_c, ctx) => (ctx.writer.writeln('text'), ctx.process.output({ n: 1 }))));
        const texty = await harness.run('texty');
        expect(texty.data).toBeUndefined();
        expect(texty.output).toBe('just text');
        const typed = await harness.run('typed');
        expect(typed.data).toEqual({ n: 1 });
        expect(typed.output).toBe('text');
        // The same through a failure: a failing command that only wrote text has no data
        harness.registerProcessor(spied('texty-fail', (_c, ctx) => (ctx.writer.writeln('{"error":"fake"}'), ctx.process.exit(2, { silent: true }))));
        const failed = await harness.run('texty-fail');
        expect(failed.data).toBeUndefined();
        expect(failed.exitCode).toBe(2);
    });

    it('a run leaves the person\'s $? and last result alone', async () => {
        harness.registerProcessor(spied('bad', (_c, ctx) => ctx.process.exit(5, { silent: true })));
        harness.registerProcessor(spied('good'));
        await harness.execute('good');
        expect(harness.executor.exitStatus).toBe(0);
        await harness.run('bad');
        await harness.run('nothing-here');
        await harness.run({ command: 'bad' });
        expect(harness.executor.exitStatus).toBe(0);
        await harness.execute('bad');
        expect(harness.executor.exitStatus).toBe(5);
        await harness.run('good');
        expect(harness.executor.exitStatus).toBe(5);
    });

    it('not found is 127 in run(), in both forms', async () => {
        expect((await harness.run('nothing-here')).exitCode).toBe(127);
        expect((await harness.run({ command: 'nothing-here' })).exitCode).toBe(127);
    });
});

describe('describe() is deterministic (Minor 9)', () => {
    it('sorts commands, sub-commands, options and aliases by name, and drops defaults that are not data', () => {
        const a = new CliTestHarness();
        const b = new CliTestHarness();
        const build = (order: number) => {
            const subs = [spied('zeta'), spied('alpha')];
            const params: ICliCommandParameterDescriptor[] = [
                { name: 'zed', type: 'string', description: 'z', required: false, aliases: ['y', 'x'], defaultValue: () => 1 },
                { name: 'amy', type: 'string', description: 'a', required: false, defaultValue: { ok: 1 } },
            ];
            const group = spied('group', undefined, { processors: order ? subs.reverse() : subs, parameters: order ? params.reverse() : params });
            return [spied('mid'), group, spied('abc')].sort(() => order - 0.5);
        };
        build(0).forEach((p) => a.registerProcessor(p));
        build(1).forEach((p) => b.registerProcessor(p));
        const left = a.registry.describe();
        const right = b.registry.describe();
        expect(JSON.stringify(left)).toBe(JSON.stringify(right));
        const names = left.map((c) => c.name);
        expect(names).toEqual([...names].sort());
        const group = left.find((c) => c.name === 'group')!;
        expect(group.commands.map((c) => c.name)).toEqual(['alpha', 'zeta']);
        expect(group.parameters.map((p) => p.name)).toEqual(['amy', 'zed']);
        expect(group.parameters[1].aliases).toEqual(['x', 'y']);
        expect(group.parameters[0].default).toEqual({ ok: 1 });
        expect('default' in group.parameters[1]).toBeFalse();
    });

    it('describing in another language does not switch the translator\'s locale', () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(spied('thing'));
        const translator = harness.translator as any;
        const setLocale = spyOn(translator, 'setLocale').and.callThrough();
        harness.registry.describe({ locale: 'en' });
        harness.registry.describe({ locale: 'de' });
        expect(setLocale).not.toHaveBeenCalled();
    });
});

describe('run() is not cancelled by the idle prompt (N1)', () => {
    let harness: CliTestHarness;
    let host: any;
    beforeEach(() => {
        harness = new CliTestHarness();
        const original = (harness as any).createContext.bind(harness);
        (harness as any).createContext = (w: unknown) => (host = original(w));
        harness.registerProcessor(spied('slow', async (_c, ctx) => {
            await pause(60);
            ctx.process.output('done');
        }));
    });

    it('Esc / Ctrl+C at the idle prompt and a typed command\'s process.exit (the root onAbort) leave a root-started run running', async () => {
        const pending = harness.run('slow');
        await pause(15);
        host.onAbort.next();
        await pause(5);
        host.onAbort.next();
        const result = await pending;
        expect(result.exitCode).toBe(0);
        expect(result.data).toBe('done');
    });

    it('an interactive run may still be interrupted by Ctrl+C', async () => {
        const pending = harness.run('slow', { interactive: true });
        await pause(15);
        host.onAbort.next();
        expect((await pending).error?.code).toBe('aborted');
    });

    it('a run started inside a command is cancelled when that command is aborted', async () => {
        let child: any;
        harness.registerProcessor(spied('parent', async (_c, ctx) => {
            const pending = ctx.run!('slow');
            setTimeout(() => ctx.onAbort.next(), 15);
            child = await pending;
        }));
        await harness.execute('parent');
        expect(child.error?.code).toBe('aborted');
    });
});
