import { ICliExecutionContext, ICliProcessEntry, ICliProcessRegistry_TOKEN } from '@qodalis/cli-core';
import { CliKillCommandProcessor, CliPsCommandProcessor } from '../lib/processors';

type Entry = Partial<ICliProcessEntry> & { pid: number; name: string };

const entry = (e: Entry): ICliProcessEntry => ({
    type: 'command',
    command: e.name,
    startTime: Date.now() - 1000,
    status: 'running',
    ...e,
});

/** A context that records what the command wrote and said through the view. */
function fake(processes: ICliProcessEntry[], options: { captured?: boolean; currentPid?: number } = {}) {
    const lines: string[] = [];
    const hints: string[] = [];
    const errors: { message: string; hint?: string }[] = [];
    const views: { kind: string; args: unknown[] }[] = [];
    const killed: number[] = [];
    let exitCode: number | undefined;
    const registry = {
        list: () => processes,
        currentPid: options.currentPid,
        kill: (pid: number) => {
            const p = processes.find((x) => x.pid === pid && x.status === 'running');
            if (p) killed.push(pid);
            return !!p;
        },
    };
    const context = {
        writer: {
            muted: options.captured === true,
            writeln: (t = '') => lines.push(t),
            writeInfo: (t: string) => lines.push(t),
            writeSuccess: (t: string) => lines.push(t),
            writeError: (t: string) => lines.push(t),
            wrapInColor: (t: string) => t,
        },
        translator: { t: (_k: string, f: string) => f },
        view: {
            table: async (...args: unknown[]) => void views.push({ kind: 'table', args }),
            hint: async (t: string) => void hints.push(t),
            error: async (message: string, o?: { hint?: string }) => void errors.push({ message, hint: o?.hint }),
        },
        services: {
            getRequired: (token: unknown) => {
                if (token === ICliProcessRegistry_TOKEN) return registry;
                throw new Error('missing');
            },
        },
        process: { exit: (c: number) => void (exitCode = c) },
    } as unknown as ICliExecutionContext;
    return { context, lines, hints, errors, views, killed, exit: () => exitCode };
}

const ps = (processes: ICliProcessEntry[], args: Record<string, unknown> = {}, options = {}) => {
    const f = fake(processes, options);
    const run = () => new CliPsCommandProcessor().processCommand({ args } as never, f.context);
    return { ...f, run };
};

const finished = (n: number, extra: Partial<ICliProcessEntry> = {}) =>
    Array.from({ length: n }, (_, i) =>
        entry({ pid: 100 + i, name: `job${i}`, status: 'completed', exitCode: 0, startTime: Date.now() - 100_000 + i * 1000, endTime: Date.now() - 99_000 + i * 1000, ...extra }),
    );

describe('ps', () => {
    it('does not list itself', async () => {
        const p = ps([entry({ pid: 1, name: 'ps' }), entry({ pid: 2, name: 'ticker', type: 'daemon' })], {}, { currentPid: 1 });
        await p.run();
        const rows = (p.views[0].args[1] as any[][]).map((r) => r[0]);
        expect(rows).toEqual(['2']);
    });

    it('lists running first (oldest first), then finished ones newest first, with the status words', async () => {
        const p = ps([
            entry({ pid: 3, name: 'new-done', status: 'completed', exitCode: 0, startTime: Date.now() - 5000, endTime: Date.now() - 4000 }),
            entry({ pid: 4, name: 'young', type: 'daemon', startTime: Date.now() - 2000 }),
            entry({ pid: 5, name: 'old-failed', status: 'failed', exitCode: -1, startTime: Date.now() - 50_000, endTime: Date.now() - 49_000 }),
            entry({ pid: 6, name: 'oldest', type: 'daemon', startTime: Date.now() - 90_000 }),
            entry({ pid: 7, name: 'gone', status: 'killed', exitCode: -9, startTime: Date.now() - 20_000, endTime: Date.now() - 19_000 }),
        ]);
        await p.run();
        const rows = p.views[0].args[1] as any[][];
        expect(rows.map((r) => r[1])).toEqual(['oldest', 'young', 'new-done', 'gone', 'old-failed']);
        const status = (name: string) => rows.find((r) => r[1] === name)![3];
        expect(status('oldest')).toEqual({ text: 'running', status: 'running' });
        expect(status('new-done')).toEqual({ text: 'done', status: 'success' });
        expect(status('old-failed')).toEqual({ text: 'failed', status: 'error' });
        expect(status('gone')).toEqual({ text: 'killed', status: 'off' });
    });

    it('shows Command only when it differs from Name, and the Exit column only for a non-zero exit', async () => {
        const quiet = ps([entry({ pid: 2, name: 'ticker', type: 'daemon', command: 'ticker' }), ...finished(1)]);
        await quiet.run();
        let headers = (quiet.views[0].args[0] as any[]).map((c) => (typeof c === 'string' ? c : c.header));
        expect(headers).toEqual(['PID', 'Name', 'Type', 'Status', 'Time', 'Command']);
        expect((quiet.views[0].args[1] as any[][])[0][5]).toBe('');

        const loud = ps([entry({ pid: 2, name: 'services logs', command: 'services logs x --limit 4', status: 'failed', exitCode: -1, endTime: Date.now() })]);
        await loud.run();
        headers = (loud.views[0].args[0] as any[]).map((c) => (typeof c === 'string' ? c : c.header));
        expect(headers).toEqual(['PID', 'Name', 'Type', 'Status', 'Exit', 'Time', 'Command']);
        expect((loud.views[0].args[1] as any[][])[0][6]).toBe('services logs x --limit 4');
    });

    it('shows how long a finished process ran, from its end time', async () => {
        const p = ps([entry({ pid: 2, name: 'x', status: 'completed', exitCode: 0, startTime: Date.now() - 600_000, endTime: Date.now() - 600_000 + 400 })]);
        await p.run();
        expect((p.views[0].args[1] as any[][])[0][4]).toBe('0.4s');
    });

    it('shows all running and the 10 latest finished; --all shows every one; --running only running', async () => {
        const all = [...finished(14), entry({ pid: 1, name: 'ticker', type: 'daemon' })];
        const def = ps(all);
        await def.run();
        expect((def.views[0].args[1] as any[][]).length).toBe(11);
        expect(def.lines.join('\n')).toContain('1 running · 14 finished (showing the last 10; ps --all for every one)');

        const every = ps(all, { all: true });
        await every.run();
        expect((every.views[0].args[1] as any[][]).length).toBe(15);
        expect(every.lines.join('\n')).toContain('1 running · 14 finished');
        expect(every.lines.join('\n')).not.toContain('showing the last');

        const short = ps(all, { r: true });
        await short.run();
        expect((short.views[0].args[1] as any[][]).length).toBe(1);

        const a = ps(all, { a: true });
        await a.run();
        expect((a.views[0].args[1] as any[][]).length).toBe(15);
    });

    it('ends with a hint about kill', async () => {
        const p = ps([entry({ pid: 2, name: 'ticker', type: 'daemon' })]);
        await p.run();
        expect(p.hints.join('\n')).toContain('kill <pid> stops a running process');
    });

    it('captured output has the rows only: no summary line and no hint', async () => {
        const p = ps([entry({ pid: 2, name: 'ticker', type: 'daemon' }), ...finished(2)], {}, { captured: true });
        await p.run();
        expect(p.views.length).toBe(1);
        expect(p.lines).toEqual([]);
        expect(p.hints).toEqual([]);
    });

    it('says when there are no processes', async () => {
        const p = ps([]);
        await p.run();
        expect(p.lines).toContain('No processes');
    });

    it('declares --all/-a and --running/-r', () => {
        const names = (new CliPsCommandProcessor().parameters ?? []).map((d) => [d.name, ...(d.aliases ?? [])]);
        expect(names).toEqual([['all', 'a'], ['running', 'r']]);
    });
});

describe('kill', () => {
    const run = (processes: ICliProcessEntry[], target: string) => {
        const f = fake(processes);
        return f.context && new CliKillCommandProcessor()
            .processCommand({ positionals: [target] } as never, f.context)
            .then(() => f);
    };
    const running = [entry({ pid: 6, name: 'ticker', type: 'daemon' }), entry({ pid: 7, name: 'twin', type: 'daemon' }), entry({ pid: 8, name: 'twin', type: 'daemon' })];

    it('kills by PID and names the process', async () => {
        const f = await run(running, '6');
        expect(f.killed).toEqual([6]);
        expect(f.lines).toContain('Killed 6 (ticker)');
    });

    it('kills by name when exactly one running process has it', async () => {
        const f = await run(running, 'ticker');
        expect(f.killed).toEqual([6]);
        expect(f.lines).toContain('Killed 6 (ticker)');
    });

    it('lists the PIDs when several running processes share the name', async () => {
        const f = await run(running, 'twin');
        expect(f.killed).toEqual([]);
        expect(f.errors[0].message).toContain('7');
        expect(f.errors[0].message).toContain('8');
        expect(f.exit()).toBe(-1);
    });

    it('an unknown PID or name is an error with the hint ps', async () => {
        for (const target of ['987654', 'nothing']) {
            const f = await run(running, target);
            expect(f.killed).toEqual([]);
            expect(f.errors[0].message).toContain(target);
            expect(f.errors[0].hint).toContain('ps');
            expect(f.exit()).toBe(-1);
        }
    });
});
