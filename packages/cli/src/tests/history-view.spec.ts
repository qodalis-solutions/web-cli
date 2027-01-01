import { CliTestHarness } from '@qodalis/cli-testing';
import { CliHistoryCommandProcessor } from '../lib/processors/system/cli-history-command-processor';
import { historyBody } from '../lib/processors/system/cli-history-body';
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

    // `history search <word>` does not resolve in the harness (a positional after a leaf sub-command), so the body runs directly
    async function search(commands: string[], cmd: any) {
        const history = new CliCommandHistory({ get: async () => undefined, set: async () => undefined } as any);
        for (const c of commands) await history.addCommand(c);
        const views: any[] = [];
        const info: string[] = [];
        const context: any = {
            services: { getRequired: () => history },
            writer: { writeInfo: (t: string) => info.push(t) },
            view: { table: async (...args: unknown[]) => views.push(args) },
        };
        await historyBody.search(cmd, context);
        return { views, info };
    }

    it('search shows the matches numbered among the matches, limited by --n', async () => {
        const { views } = await search(['git a', 'echo', 'git b', 'git c'], { command: 'search', positionals: ['git'], args: { n: 2 } });
        const [columns, rows, options] = views[0];
        expect(columns).toEqual([{ header: '#', align: 'right' }, { header: 'Command', truncate: 'end' }]);
        expect(rows).toEqual([[2, 'git b'], [3, 'git c']]);
        expect(options.title).toContain('3 matches');
        expect(options.title).toContain('"git"');
    });

    it('search with no match writes one info line', async () => {
        const { views, info } = await search(['echo'], { command: 'search', positionals: ['zzz'], args: {} });
        expect(views.length).toBe(0);
        expect(info).toEqual(['No history entries matching "zzz"']);
    });
});
