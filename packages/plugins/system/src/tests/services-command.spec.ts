import { ICliBackgroundService } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { systemModule } from '../lib/module';
import { CliServicesCommandProcessor } from '../lib/processors';
import { formatDuration } from '../lib/processors/process-format';

const daemon = (name: string, extra: Partial<ICliBackgroundService> = {}): ICliBackgroundService => ({
    name,
    type: 'daemon',
    description: `The ${name} daemon`,
    onStart: (ctx) =>
        new Promise<void>((resolve) => {
            ctx.log(`${name} 1`);
            ctx.log(`${name} 2`, 'warn');
            ctx.log(`${name} 3`, 'error');
            ctx.log(`${name} 4`);
            ctx.log(`${name} 5`);
            ctx.signal.addEventListener('abort', () => resolve());
        }),
    ...extra,
} as ICliBackgroundService);

const job = (name: string, fail = false): ICliBackgroundService =>
    ({
        name,
        type: 'job',
        description: `Job ${name}`,
        onStart: async () => {
            if (fail) throw new Error('disk full');
        },
    }) as ICliBackgroundService;

describe('services command', () => {
    let harness: CliTestHarness;
    /** What the last `| sink` received, line by line. */
    let sunk: string[] = [];

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(systemModule.processors ?? []);
        // the harness gives its contexts the real registry once it exists
        void harness.backgroundServices;
        sunk = [];
        harness.registerProcessor({
            command: 'sink',
            description: 'records its input',
            processCommand: async (cmd: any) => {
                sunk = Array.isArray(cmd.data) ? cmd.data.map(String) : String(cmd.data ?? '').split('\n');
            },
        } as any);
    });

    /** What the command said through `context.view` (the harness view records hints and errors). */
    const said = (kind: 'hint' | 'error'): string =>
        harness.views
            .filter((v) => v.kind === kind)
            .map((v) => v.args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
            .join('\n');

    afterEach(async () => {
        await harness.backgroundServices.destroyAll();
    });

    async function seed() {
        const bg = harness.backgroundServices;
        bg.register(daemon('heartbeat'));
        bg.register(job('pkg-ok'));
        bg.register(job('pkg-bad', true));
        bg.register(daemon('old-sync'));
        await bg.start('pkg-ok');
        await bg.start('pkg-bad');
        await bg.start('old-sync');
        await bg.stop('old-sync');
        await bg.start('heartbeat');
    }

    describe('formatDuration', () => {
        it('uses 0.4s, 17s, 1m 17s and 2h 05m', () => {
            expect(formatDuration(400)).toBe('0.4s');
            expect(formatDuration(17_000)).toBe('17s');
            expect(formatDuration(77_000)).toBe('1m 17s');
            expect(formatDuration(2 * 3600_000 + 5 * 60_000)).toBe('2h 05m');
        });
    });

    it('services without a sub-command prints the same as services list', async () => {
        await seed();
        const list = await harness.execute('services list');
        const bare = await harness.execute('services');
        expect(bare.output).toBe(list.output);
        expect(bare.output).toContain('heartbeat');
    });

    it('lists running first, then failed, done, stopped, with a status word, summary and hint', async () => {
        await seed();
        const result = await harness.execute('services list');
        const names = result.output.split('\n').map((l) => l.split(/\s+/)[0]);
        const order = ['heartbeat', 'pkg-bad', 'pkg-ok', 'old-sync'].map((n) => names.indexOf(n));
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(result.output).toContain('1 running · 1 done · 1 failed · 1 stopped');
        expect(said('hint')).toContain('services info <name>');
        const [, rows] = harness.views.find((v) => v.kind === 'table')!.args as any[];
        expect(rows.find((r: any[]) => r[0] === 'pkg-ok')[2]).toEqual({ text: 'done', status: 'success' });
        expect(rows.find((r: any[]) => r[0] === 'pkg-bad')[2]).toEqual({ text: 'failed', status: 'error' });
        expect(rows.find((r: any[]) => r[0] === 'old-sync')[2]).toEqual({ text: 'stopped', status: 'off' });
    });

    it('declares the columns: Uptime right-aligned, Type, Mode and Description optional, never started shows a dash', async () => {
        harness.backgroundServices.register(job('waiting'));
        await harness.execute('services list');
        const [columns, rows] = harness.views.find((v) => v.kind === 'table')!.args as any[];
        expect(columns.find((c: any) => c.header === 'Uptime')).toEqual({ header: 'Uptime', align: 'right' });
        expect(columns.find((c: any) => c.header === 'Type')).toEqual({ header: 'Type', optional: true });
        expect(columns.find((c: any) => c.header === 'Mode')).toEqual({ header: 'Mode', optional: true });
        expect(rows[0][2]).toEqual({ text: 'pending', status: 'pending' });
        expect(rows[0][4]).toBe('\u2013');
    });

    it('says when nothing is registered', async () => {
        const result = await harness.execute('services list');
        expect(said('hint')).toContain('No background services registered');
    });

    it('keeps one row per line and no footer or hint when captured', async () => {
        await seed();
        harness.views.length = 0;
        const result = await harness.execute('services list | sink');
        expect(result.stderr).toEqual([]);
        const lines = sunk.filter((l) => l.trim());
        // the header and the four services
        expect(lines.length).toBe(5);
        expect(lines.find((l) => l.startsWith('heartbeat'))).toContain('running');
        expect(lines.join('\n')).not.toMatch(/[·◐✓✕]/);
        expect(said('hint')).toBe('');
    });

    describe('logs', () => {
        beforeEach(async () => {
            await seed();
        });

        it('--limit 4 and -n 4 take the number, not the name', async () => {
            for (const flag of ['--limit 4', '-n 4']) {
                const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');
                const result = await harness.execute(`services logs heartbeat ${flag}`);
                expect(result.stderr.join('|')).toBe('');
                const lines = result.output.split('\n').map(plain).filter((l) => l.trim());
                expect(lines.length).withContext(flag).toBe(4);
                expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d\s+warn\s+heartbeat 2$/);
                expect(lines[1]).toMatch(/\s+error\s+heartbeat 3$/);
            }
        });

        it('says so when there are no entries', async () => {
            harness.backgroundServices.register(job('quiet'));
            const result = await harness.execute('services logs quiet');
            expect(said('hint')).toContain('No log entries');
        });

        it('captured lines are plain HH:MM:SS level message', async () => {
            await harness.execute('services logs heartbeat -n 2 | sink');
            expect(sunk.filter((l) => l.trim())).toEqual([
                jasmine.stringMatching(/^\d\d:\d\d:\d\d info heartbeat 4$/),
                jasmine.stringMatching(/^\d\d:\d\d:\d\d info heartbeat 5$/),
            ]);
        });

        it('an unknown name is an error with a hint naming similar services', async () => {
            const result = await harness.execute('services logs heartb');
            expect(said('error')).toContain('No service named "heartb"');
            expect(said('error')).toContain('heartbeat');
            expect(result.exitCode).not.toBe(0);
        });

        it('--follow prints new entries until the command is aborted', async () => {
            const abort = new AbortController();
            const lines: string[] = [];
            const context = {
                signal: abort.signal,
                backgroundServices: harness.backgroundServices,
                writer: {
                    writeln: (t = '') => lines.push(t),
                    wrapInColor: (t: string) => t,
                },
                view: { error: async () => undefined, hint: async () => undefined },
                createInterval: (cb: () => void, ms: number) => {
                    const id = setInterval(cb, ms);
                    return { clear: () => clearInterval(id), setDelay: () => undefined };
                },
                process: { exit: () => undefined },
            } as any;
            const logs = new CliServicesCommandProcessor().processors!.find((p) => p.command === 'logs')!;
            const run = logs.processCommand({ value: 'heartbeat', args: { n: 1, follow: true } } as any, context);
            await new Promise((r) => setTimeout(r, 50));
            expect(lines.length).toBe(1);
            // a new entry arrives while following
            (harness.backgroundServices as any).entries.get('heartbeat').logBuffer.add('heartbeat 6');
            await new Promise((r) => setTimeout(r, 700));
            abort.abort();
            await run;
            expect(lines.length).toBe(2);
            expect(lines[1]).toContain('heartbeat 6');
        });
    });

    describe('info', () => {
        it('shows the service as a section with a badge and the details', async () => {
            await seed();
            const result = await harness.execute('services info heartbeat');
            expect(result.output).toContain('heartbeat');
            expect(result.output).toContain('running');
            expect(result.output).toContain('The heartbeat daemon');
            expect(result.output).toContain('Last log');
            expect(result.output).toContain('heartbeat 5');
            expect(result.output).toMatch(/PID/);
        });

        it('a failed job shows its error', async () => {
            await seed();
            const result = await harness.execute('services info pkg-bad');
            expect(result.output).toContain('failed');
            expect(result.output).toContain('Error');
            expect(result.output).toContain('disk full');
        });

        it('ends with a hint to browse it as tabs, on a terminal', async () => {
            await seed();
            await harness.execute('services info heartbeat');
            expect(said('hint')).toContain('services info heartbeat --tabs to browse');
            expect(harness.views.some((v) => v.kind === 'tabs')).toBeFalse();
        });

        it('gives programs no hint and no tabs', async () => {
            await seed();
            await harness.execute('services info heartbeat | sink');
            expect(said('hint')).not.toContain('--tabs');
            expect(sunk.join('\n')).toContain('Last log');
        });

        it('--tabs (-t) shows Overview and Logs with the count as a tabbed view', async () => {
            await seed();
            for (const flag of ['--tabs', '-t']) {
                harness.views.length = 0;
                await harness.execute(`services info heartbeat ${flag}`);
                const call = harness.views.find((v) => v.kind === 'tabs')!;
                expect(call).toBeDefined();
                const [tabs, options] = call.args as [any[], any];
                expect(tabs.map((t) => t.title)).toEqual(['Overview', 'Logs']);
                expect(tabs.map((t) => t.badge)).toEqual([undefined, '5']);
                expect(options.title).toBe('services \u00b7 heartbeat');
                expect(said('hint')).not.toContain('--tabs');
            }
        });

        it('--tabs captured prints the sections: the details, then the log', async () => {
            await seed();
            await harness.execute('services info heartbeat --tabs | sink');
            const text = sunk.join('\n');
            expect(text).toContain('Overview');
            expect(text).toContain('The heartbeat daemon');
            expect(text).toContain('Logs');
            expect(text).toMatch(/\d\d:\d\d:\d\d info heartbeat 5/);
        });

        it('--tabs on an unknown service is the same error', async () => {
            await harness.execute('services info nope --tabs');
            expect(said('error')).toContain('No service named "nope"');
            expect(harness.views.some((v) => v.kind === 'tabs')).toBeFalse();
        });

        it('an unknown service is an error with a hint', async () => {
            const result = await harness.execute('services info nope');
            expect(said('error')).toContain('No service named "nope"');
            expect(said('error')).toContain('services list');
        });
    });

    describe('start, stop, restart', () => {
        it('say so when the service is already in the wanted state, exit 0', async () => {
            await seed();
            const started = await harness.execute('services start heartbeat');
            expect(said('hint')).toContain('already running');
            expect(started.exitCode).toBe(0);
            const stopped = await harness.execute('services stop old-sync');
            expect(said('hint')).toContain('not running');
            expect(stopped.exitCode).toBe(0);
        });

        it('stops, starts and restarts a daemon', async () => {
            await seed();
            expect((await harness.execute('services stop heartbeat')).output).toContain("Service 'heartbeat' stopped");
            expect((await harness.execute('services start heartbeat')).output).toContain("Service 'heartbeat' started");
            expect((await harness.execute('services restart heartbeat')).output).toContain("Service 'heartbeat' restarted");
        });

        it('an unknown name is an error with a hint', async () => {
            const result = await harness.execute('services start ghost');
            expect(said('error')).toContain('No service named "ghost"');
            expect(result.exitCode).not.toBe(0);
        });
    });

    describe('review fixes', () => {
        it('services start reports a job that failed, with its error, not "started"', async () => {
            harness.backgroundServices.register(job('bad-job', true));
            const result = await harness.execute('services start bad-job');
            expect(result.output).not.toContain('started');
            expect(said('error')).toContain('disk full');
            expect(result.exitCode).not.toBe(0);
        });

        it('logs accepts --limit=4', async () => {
            await seed();
            const result = await harness.execute('services logs heartbeat --limit=4');
            expect(result.output.split('\n').filter((l) => l.trim()).length).toBe(4);
        });

        it('logs refuses a limit that is not a positive integer, with a hint', async () => {
            await seed();
            for (const flag of ['--limit=-3', '-n 2.5', '-n 0', '-n abc']) {
                harness.views.length = 0;
                const result = await harness.execute(`services logs heartbeat ${flag}`);
                expect(said('error')).withContext(flag).toContain('positive integer');
                expect(said('error')).withContext(flag).toContain('services logs');
                expect(result.exitCode).withContext(flag).not.toBe(0);
            }
        });

        it('--follow stops quietly when the log can no longer be read', async () => {
            await seed();
            const abort = new AbortController();
            let reads = 0;
            const context = {
                signal: abort.signal,
                backgroundServices: {
                    getStatus: () => ({ name: 'heartbeat' }),
                    getLogs: () => {
                        if (++reads > 1) throw new Error('gone');
                        return [];
                    },
                },
                writer: { writeln: () => undefined, wrapInColor: (t: string) => t },
                view: { error: async () => undefined, hint: async () => undefined },
                createInterval: (cb: () => void, ms: number) => {
                    const id = setInterval(cb, ms);
                    return { clear: () => clearInterval(id), setDelay: () => undefined };
                },
                process: { exit: () => undefined },
            } as any;
            const logs = new CliServicesCommandProcessor().processors!.find((p) => p.command === 'logs')!;
            await expectAsync(
                logs.processCommand({ value: 'heartbeat', args: { follow: true } } as any, context),
            ).toBeResolved();
        });
    });
});
