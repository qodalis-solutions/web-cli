import { ICliExecutionContext } from '@qodalis/cli-core';
import {
    packageDisplayName,
    writePackageList,
} from '../lib/processors/system/packages/package-list';
import { createFakeView } from './fixtures/fake-view';

describe('pkg package listing', () => {
    let lines: string[];
    let context: ICliExecutionContext & { view: ReturnType<typeof createFakeView> };

    const rows = [
        {
            name: 'guid',
            version: 'v2.6.0',
            detail: '[jsdelivr]',
            status: { text: 'installed', status: 'success' as const },
            description: 'Generate and validate GUIDs',
        },
        {
            name: 'server-logs',
            version: 'v2.6.0',
            detail: '[unpkg]',
            status: { text: 'not installed', status: 'pending' as const },
        },
    ];

    beforeEach(() => {
        lines = [];
        context = { view: createFakeView((line) => lines.push(line)) } as any;
    });

    it('shortens the names of the CLI packages only', () => {
        expect(packageDisplayName('@qodalis/cli-guid', '@qodalis/cli-')).toBe('guid');
        expect(packageDisplayName('left-pad', '@qodalis/cli-')).toBe('left-pad');
    });

    it('writes one table: package, version, status, details (optional) and description', async () => {
        await writePackageList(context, rows, { title: 'Available (2):' });

        const [call] = context.view.views;
        expect(call.kind).toBe('table');
        const [columns, cells, options] = call.args as any[];
        expect(columns).toEqual([
            { header: 'Package', truncate: 'middle' },
            { header: 'Version' },
            { header: 'Status' },
            { header: 'Details', optional: true, truncate: 'end' },
            { header: 'Description', truncate: 'end' },
        ]);
        expect(cells[0]).toEqual([
            { text: 'guid', style: 'accent' },
            'v2.6.0',
            { text: 'installed', status: 'success' },
            '[jsdelivr]',
            'Generate and validate GUIDs',
        ]);
        expect(options).toEqual({ title: 'Available (2):' });
        expect(lines).toContain('server-logs\tv2.6.0\tnot installed\t[unpkg]\t–');
    });

    it('leaves out the columns no package fills', async () => {
        await writePackageList(context, [{ name: 'guid', version: '2.6.0' }, { name: 'qr', version: '2.6.0' }]);

        const [columns] = context.view.views[0].args as any[];
        expect(columns.map((c: any) => c.header)).toEqual(['Package', 'Version']);
    });
});
