import { CliTestHarness } from '@qodalis/cli-testing';
import { CliHistoryCommandProcessor } from '../lib/processors/system/cli-history-command-processor';
import { CliCommandHistory } from '../lib/services/cli-command-history';
import { CliCommandHistory_TOKEN } from '../lib/tokens';

async function harnessWith(commands: string[]) {
    const harness = new CliTestHarness();
    const store: any = { get: async () => undefined, set: async () => undefined, remove: async () => undefined, clear: async () => undefined };
    const history = new CliCommandHistory(store);
    for (const c of commands) await history.addCommand(c);
    harness.services.set({ provide: CliCommandHistory_TOKEN, useValue: history });
    harness.registerProcessors([new CliHistoryCommandProcessor()]);
    return harness;
}

describe('history through context.view', () => {
    it('lists the entries as a numbered table', async () => {
        const harness = await harnessWith(['echo a', 'pkg list', 'help']);
        const result = await harness.execute('history');
        expect(harness.views.length).toBe(1);
        const [columns, rows, options] = harness.views[0].args as any[];
        expect(harness.views[0].kind).toBe('table');
        expect(columns).toEqual([{ header: '#', align: 'right' }, { header: 'Command', truncate: 'end' }]);
        expect(rows).toEqual([[1, 'echo a'], [2, 'pkg list'], [3, 'help']]);
        expect(options.title).toContain('3 entries');
        expect(result.output).toContain('pkg list');
    });

    it('says so when there is no history', async () => {
        const harness = await harnessWith([]);
        const result = await harness.execute('history');
        expect(harness.views.length).toBe(0);
        expect(result.output).toContain('No command history yet');
    });

    it('search shows the matches numbered among the matches, limited by --n', async () => {
        const harness = await harnessWith(['git a', 'echo', 'git b', 'git c']);
        const result = await harness.execute('history search git --n 2');
        expect(result.exitCode).toBe(0);
        const [columns, rows, options] = harness.views[0].args as any[];
        expect(columns).toEqual([{ header: '#', align: 'right' }, { header: 'Command', truncate: 'end' }]);
        expect(rows).toEqual([[2, 'git b'], [3, 'git c']]);
        expect(options.title).toContain('3 matches');
        expect(options.title).toContain('"git"');
    });

    it('search with no match writes one info line', async () => {
        const harness = await harnessWith(['echo']);
        const result = await harness.execute('history search zzz');
        expect(harness.views.length).toBe(0);
        expect(result.output).toContain('No history entries matching "zzz"');
    });
});
