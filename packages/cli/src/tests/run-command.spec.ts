import {
    CliProcessCommand,
    CliRunExitCode,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A processor from a function. */
function proc(
    command: string,
    run: (c: CliProcessCommand, ctx: ICliExecutionContext) => Promise<void> | void,
    extra: Partial<ICliCommandProcessor> = {},
): ICliCommandProcessor {
    return {
        command,
        description: `test ${command}`,
        async processCommand(c, ctx) {
            await run(c, ctx);
        },
        ...extra,
    };
}

describe('run(): a command called from code', () => {
    let harness: CliTestHarness;
    beforeEach(() => {
        harness = new CliTestHarness();
    });

    it('returns the data and exit code 0 of a command', async () => {
        harness.registerProcessor(proc('give', (_c, ctx) => ctx.process.output({ a: 1 })));
        const result = await harness.run('give');
        expect(result).toEqual(jasmine.objectContaining({ exitCode: 0, data: { a: 1 } }));
        expect(result.error).toBeUndefined();
    });

    it('returns a failure with its exit code, message and the errorCode of the failure object', async () => {
        harness.registerProcessor(
            proc('bad', (_c, ctx) => {
                ctx.process.output({ success: false, error: 'it broke', errorCode: 'read_only' });
                ctx.process.exit(3, { silent: true });
            }),
        );
        const result = await harness.run('bad');
        expect(result.exitCode).toBe(3);
        expect(result.error).toEqual({ message: 'it broke', code: 'read_only' });
        expect(result.data).toEqual({ success: false, error: 'it broke', errorCode: 'read_only' });
    });

    it('a command that throws, and one that is not there', async () => {
        harness.registerProcessor(
            proc('boom', () => {
                throw new Error('kaboom');
            }),
        );
        const thrown = await harness.run('boom');
        expect(thrown.exitCode).toBe(1);
        expect(thrown.error?.message).toContain('kaboom');
        const missing = await harness.run('nothing-here');
        expect(missing.exitCode).toBe(CliRunExitCode.NotFound);
        expect(missing.error?.code).toBe('not_found');
        const missingObject = await harness.run({ command: 'nothing-here', args: [] });
        expect(missingObject.error?.code).toBe('not_found');
    });

    it('capture (default) collects the output and prints nothing; capture:false prints it', async () => {
        harness.registerProcessor(
            proc('talk', (_c, ctx) => {
                ctx.writer.writeln('\x1b[32mhello\x1b[0m');
                ctx.writer.writeError('careful');
            }),
        );
        let seen: any;
        harness.registerProcessor(
            proc('caller', async (_c, ctx) => {
                seen = await ctx.run!('talk');
                await ctx.run!('talk', { capture: false });
            }),
        );
        const typed = await harness.execute('caller');
        expect(seen.output).toBe('hello\ncareful');
        // The captured run printed nothing; the uncaptured one printed its line
        expect(typed.stdout.filter((l) => l.includes('hello')).length).toBe(1);
        expect(typed.stderr.filter((l) => l.includes('careful')).length).toBe(1);
        const direct = await harness.run('talk', { capture: false });
        expect(direct.output).toBeUndefined();
    });

    it('two concurrent runs keep separate results, and the caller\'s own process is untouched', async () => {
        harness.registerProcessor(
            proc(
                'echo-later',
                async (c, ctx) => {
                    await pause(Number(c.positionals?.[1] ?? 0));
                    ctx.process.output(c.positionals?.[0]);
                    if (c.positionals?.[0] === 'bad') ctx.process.exit(5, { silent: true });
                },
                { acceptsRawInput: true },
            ),
        );
        let seen: any;
        let callerData: unknown;
        let callerExit: number | undefined;
        harness.registerProcessor(
            proc('caller', async (_c, ctx) => {
                ctx.process.output('mine');
                const [a, b] = await Promise.all([
                    ctx.run!({ command: 'echo-later', args: ['first', '40'] }),
                    ctx.run!({ command: 'echo-later', args: ['bad', '5'] }),
                ]);
                seen = { a, b };
                callerData = ctx.process.data;
                callerExit = ctx.process.exitCode;
            }),
        );
        await harness.execute('caller');
        expect(seen.a).toEqual(jasmine.objectContaining({ exitCode: 0, data: 'first' }));
        expect(seen.b).toEqual(jasmine.objectContaining({ exitCode: 5, data: 'bad' }));
        expect(callerData).toBe('mine');
        expect(callerExit).toBeUndefined();
    });

    it('the object form passes values verbatim: no parsing, quoting or conversion', async () => {
        harness.registerProcessor(
            proc(
                'inspect',
                (c, ctx) => ctx.process.output({ args: c.args, raw: c.rawArgs, positionals: c.positionals, value: c.value }),
                { parameters: [{ name: 'cursor', aliases: ['c'], type: 'string', description: 'd', required: false }] },
            ),
        );
        const options = {
            cursor: '0042',
            big: '12345678901234567890',
            quoted: `say "hi" there  and 'you'`,
            dashed: '--not-a-flag',
            count: 7,
            on: true,
        };
        const result = await harness.run({ command: 'inspect', args: ['a b', '--x', '$HOME', '1 | 2'], options });
        const data = result.data as any;
        expect(data.args.cursor).toBe('0042');
        expect(data.args.c).toBe('0042');
        expect(data.args.big).toBe('12345678901234567890');
        expect(data.args.quoted).toBe(options.quoted);
        expect(data.args.dashed).toBe('--not-a-flag');
        expect(data.args.count).toBe(7);
        expect(data.args.on).toBeTrue();
        expect(data.raw.cursor).toBe('0042');
        expect(data.raw.count).toBe('7');
        expect(data.raw.on).toBeUndefined();
        expect(data.positionals).toEqual(['a b', '--x', '$HOME', '1 | 2']);
    });

    it('input is the command\'s piped data', async () => {
        harness.registerProcessor(proc('sink', (c, ctx) => ctx.process.output({ got: c.data })));
        expect((await harness.run('sink', { input: 'abc' })).data).toEqual({ got: 'abc' });
        expect((await harness.run({ command: 'sink' }, { input: { q: 1 } })).data).toEqual({ got: { q: 1 } });
    });

    it('guards, required parameters and validation still apply to the object form', async () => {
        harness.registerProcessor(
            proc('need', (_c, ctx) => ctx.process.output('ran'), {
                parameters: [{ name: 'x', description: 'x', required: true, type: 'string' }],
            }),
        );
        const missing = await harness.run({ command: 'need' });
        expect(missing.exitCode).not.toBe(0);
        expect(missing.output).toContain('Missing required parameters');
        expect((await harness.run({ command: 'need', options: { x: '1' } })).data).toBe('ran');
    });

    describe('prompts', () => {
        it('a prompt in a run that is not interactive rejects at once, with a clear error', async () => {
            let asked: unknown;
            harness.registerProcessor(
                proc('ask', async (_c, ctx) => {
                    try {
                        await ctx.reader.readLine('Name?');
                    } catch (e) {
                        asked = e;
                        throw e;
                    }
                }),
            );
            const result = await harness.run('ask');
            expect((asked as Error).message).toContain('asked a question (readLine)');
            expect(result.exitCode).toBe(1);
            expect(result.error?.code).toBe('prompt');
            for (const method of ['readConfirm', 'readSelect', 'readPassword', 'readMultiSelect']) {
                harness.registerProcessor(proc(`ask-${method}`, async (_c, ctx) => void (await (ctx.reader as any)[method]('x', []))));
                expect((await harness.run(`ask-${method}`)).error?.code).withContext(method).toBe('prompt');
            }
        });

        it('with interactive: true the reader answers', async () => {
            harness.registerProcessor(proc('ask', async (_c, ctx) => ctx.process.output(await ctx.reader.readLine('Name?'))));
            harness.setReaderResponses('Ada');
            const result = await harness.run('ask', { interactive: true });
            expect(result.data).toBe('Ada');
        });

        it('the command sees context.interactive as the run says', async () => {
            harness.registerProcessor(proc('who', (_c, ctx) => ctx.process.output(ctx.interactive)));
            expect((await harness.run('who')).data).toBe(false);
            expect((await harness.run('who', { interactive: true })).data).toBe(true);
        });
    });

    describe('cancellation', () => {
        const waitsForSignal = (seen: { aborted: boolean }): ICliCommandProcessor =>
            proc('hang', async (_c, ctx) => {
                await new Promise<void>((resolve) => ctx.signal!.addEventListener('abort', () => resolve(), { once: true }));
                seen.aborted = true;
            });

        it('aborting the caller\'s signal fires the command\'s signal and ends the run as aborted (130)', async () => {
            const seen = { aborted: false };
            harness.registerProcessor(waitsForSignal(seen));
            const controller = new AbortController();
            const pending = harness.run('hang', { signal: controller.signal });
            await pause(10);
            controller.abort();
            const result = await pending;
            expect(result.exitCode).toBe(CliRunExitCode.Aborted);
            expect(result.exitCode).toBe(130);
            expect(result.error?.code).toBe('aborted');
            await pause(10);
            expect(seen.aborted).toBeTrue();
        });

        it('an already aborted signal does not start waiting', async () => {
            harness.registerProcessor(waitsForSignal({ aborted: false }));
            const controller = new AbortController();
            controller.abort();
            expect((await harness.run('hang', { signal: controller.signal })).error?.code).toBe('aborted');
        });

        it('a pending prompt of an interactive run is rejected when the run is aborted', async () => {
            let rejected = false;
            harness.registerProcessor(
                proc('wait-answer', async (_c, ctx) => {
                    try {
                        await ctx.reader.readLine('x');
                    } catch {
                        rejected = true;
                    }
                }),
            );
            (harness as any).setReaderResponses();
            const controller = new AbortController();
            // The harness reader answers at once, so ask through a reader that waits
            const original = (harness as any).createContext.bind(harness);
            (harness as any).createContext = (w: unknown) => {
                const c = original(w);
                c.reader = { readLine: () => new Promise(() => undefined) };
                return c;
            };
            const pending = harness.run('wait-answer', { interactive: true, signal: controller.signal });
            await pause(10);
            controller.abort();
            const result = await pending;
            expect(result.error?.code).toBe('aborted');
            await pause(10);
            expect(rejected).toBeTrue();
        });

        it('timeoutMs ends a command that ignores its signal (124), and aborts it', async () => {
            let signalFired = false;
            harness.registerProcessor(
                proc('stuck', (_c, ctx) => {
                    ctx.signal!.addEventListener('abort', () => (signalFired = true));
                    return new Promise<void>(() => undefined);
                }),
            );
            const started = Date.now();
            const result = await harness.run('stuck', { timeoutMs: 40 });
            expect(Date.now() - started).toBeLessThan(1000);
            expect(result.exitCode).toBe(CliRunExitCode.Timeout);
            expect(result.error?.code).toBe('timeout');
            expect(signalFired).toBeTrue();
        });

        it('a command that finishes in time is not touched by the timeout', async () => {
            harness.registerProcessor(proc('quick', (_c, ctx) => ctx.process.output(1)));
            const result = await harness.run('quick', { timeoutMs: 1000 });
            expect(result.exitCode).toBe(0);
        });

        it('an abort of the caller\'s own context reaches the commands it runs', async () => {
            const seen = { aborted: false };
            harness.registerProcessor(waitsForSignal(seen));
            let child: any;
            harness.registerProcessor(
                proc('caller', async (_c, ctx) => {
                    const pending = ctx.run!('hang');
                    setTimeout(() => ctx.onAbort.next(), 10);
                    child = await pending;
                }),
            );
            await harness.execute('caller');
            expect(child.error?.code).toBe('aborted');
            expect(seen.aborted).toBeTrue();
        });

        it('a run inside a run nests under its scope', async () => {
            const seen = { aborted: false };
            harness.registerProcessor(waitsForSignal(seen));
            harness.registerProcessor(proc('middle', async (_c, ctx) => ctx.process.output(await ctx.run!('hang'))));
            const controller = new AbortController();
            const pending = harness.run('middle', { signal: controller.signal });
            await pause(10);
            controller.abort();
            expect((await pending).error?.code).toBe('aborted');
            await pause(10);
            expect(seen.aborted).toBeTrue();
        });
    });

    it('a command line with pipes and && runs as typed, with the result of the last command', async () => {
        harness.registerProcessor(proc('one', (_c, ctx) => ctx.process.output('x')));
        harness.registerProcessor(proc('two', (c, ctx) => ctx.process.output(`${c.data}y`)));
        expect((await harness.run('one | two')).data).toBe('xy');
        harness.registerProcessor(
            proc('fail', (_c, ctx) => {
                ctx.process.exit(4, { silent: true });
            }),
        );
        expect((await harness.run('fail && one')).exitCode).toBe(4);
    });

    it('executeCommand still shares the caller\'s process, as before', async () => {
        harness.registerProcessor(proc('give', (_c, ctx) => ctx.process.output('v')));
        const result = await harness.execute('give');
        expect(result.data).toBe('v');
    });
});
