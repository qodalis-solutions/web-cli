import { CliScpLsProcessor } from '../lib/processors/cli-scp-ls-processor';
import { CliScpStatProcessor } from '../lib/processors/cli-scp-stat-processor';

function fakeContext(transfer: unknown) {
    const lines: string[] = [];
    const views: { kind: string; args: unknown[] }[] = [];
    const record = (t = '') => lines.push(t);
    const context: any = {
        options: { servers: [{ name: 'node', url: 'http://srv/' }] },
        services: { getRequired: () => transfer, get: () => undefined },
        spinner: { show: () => undefined, hide: () => undefined },
        writer: { writeln: record, writeInfo: record, writeError: record, writeSuccess: record },
        view: {
            table: async (columns: unknown[], rows: unknown[][]) => void views.push({ kind: 'table', args: [columns, rows] }),
            keyValue: async (entries: unknown) => void views.push({ kind: 'keyValue', args: [entries] }),
        },
    };
    return { context, lines, views };
}

describe('scp through context.view', () => {
    it('ls is a table with the size right-aligned and the modified time optional', async () => {
        const { context, lines, views } = fakeContext({
            ls: async () => [
                { name: 'a.txt', type: 'file', size: 2048, modified: '2026-12-01' },
                { name: 'docs', type: 'directory', size: 0 },
            ],
        });
        await new CliScpLsProcessor().processCommand({ command: 'ls', value: 'node /app', args: {} } as any, context);
        const [columns, rows] = views[0].args as [any[], any[][]];
        expect(views[0].kind).toBe('table');
        expect(columns).toEqual([
            { header: 'Name', truncate: 'middle' },
            'Type',
            { header: 'Size', align: 'right' },
            { header: 'Modified', optional: true },
        ]);
        expect(rows).toEqual([
            ['a.txt', 'file', '2.0 KB', '2026-12-01'],
            ['docs', 'directory', '-', '-'],
        ]);
        expect(lines).toContain('2 item(s)');
    });

    it('stat is a key/value block', async () => {
        const { context, views } = fakeContext({
            stat: async () => ({ name: 'a.txt', type: 'file', size: 10, modified: '2026-12-01', permissions: 'rw-r--r--' }),
        });
        await new CliScpStatProcessor().processCommand({ command: 'stat', value: 'node /a.txt', args: {} } as any, context);
        expect(views[0].kind).toBe('keyValue');
        expect(views[0].args[0]).toEqual([
            ['Name', 'a.txt'],
            ['Type', 'file'],
            ['Size', '10 B'],
            ['Modified', '2026-12-01'],
            ['Created', '-'],
            ['Permissions', 'rw-r--r--'],
        ]);
    });
});
