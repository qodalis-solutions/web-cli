import { CliThemeCommandProcessor } from '../lib/processors/theme/cli-theme-command-processor';
import { createFakeView } from './fixtures/fake-view';

function ctx(state: Record<string, unknown> = {}) {
    const lines: string[] = [];
    const view = createFakeView((l) => lines.push(l));
    const context = {
        view,
        signal: { aborted: false },
        spinner: { hide: () => undefined },
        options: { look: 'modern' },
        terminal: { cols: 120, options: { theme: { background: '#101010', foreground: '#eeeeee', red: '#ff0000', brightRed: '#ff8888' } } },
        writer: { writeError: () => undefined, writeWarning: (t: string) => lines.push(t), writeInfo: () => undefined, writeln: (t = '') => lines.push(t), wrapInColor: (t: string) => t },
        process: { exit: () => undefined, output: () => undefined },
        state: { getState: () => state },
    } as any;
    return { context, view, lines };
}

const run = (name: string, context: any, value?: string) =>
    new CliThemeCommandProcessor().processors!.find((p) => p.command === name)!.processCommand!({ command: name, value, positionals: [], args: {}, data: {} } as any, context);

describe('theme commands through context.view', () => {
    it('theme list: a table per kind, the current theme with a success badge, then a hint', async () => {
        const { context, view } = ctx({ selectedTheme: 'dracula' });
        await run('list', context);

        expect(view.views.map((v) => v.kind)).toEqual(['table', 'table', 'hint']);
        const [columns, rows, options] = view.views[0].args as any[];
        expect(columns.map((c: any) => (typeof c === 'string' ? c : c.header))).toEqual(['Theme', 'Kind', 'Colors', 'Tags', 'Description']);
        expect(options.title).toBe('Dark themes');
        expect(rows.every((r: any[]) => r[1] === 'dark')).toBeTrue();
        const dracula = rows.find((r: any[]) => r[0].text === 'dracula');
        expect(dracula[0]).toEqual({ text: 'dracula', status: 'success' });
        expect(rows.find((r: any[]) => r[0].text !== 'dracula')[0].status).toBeUndefined();
        expect((view.views[1].args[2] as any).title).toBe('Light themes');
    });

    it('theme current: key/value blocks for the terminal colors and the palettes', async () => {
        const { context, view } = ctx({ selectedTheme: 'dracula' });
        await run('current', context);

        expect(view.views.map((v) => v.kind)).toEqual(['keyValue', 'keyValue', 'keyValue']);
        const [entries, options] = view.views[0].args as any[];
        expect(options.title).toBe('Current theme');
        expect(entries[0]).toEqual(['Theme', { text: 'dracula', style: 'accent' }]);
        expect(entries.map((e: any[]) => e[0])).toEqual(['Theme', 'Background', 'Foreground']);
        expect(entries[1][1]).toContain('#101010');
        expect((view.views[1].args[0] as any[]).map((e) => e[0])).toEqual(['red']);
        expect((view.views[2].args[0] as any[]).map((e) => e[0])).toEqual(['brightRed']);
    });

    it('theme search: one table of the matches, with the tags', async () => {
        const { context, view } = ctx();
        await run('search', context, 'dracula');

        const [, rows, options] = view.views[0].args as any[];
        expect(options.title).toBe(`Found ${rows.length} theme${rows.length > 1 ? 's' : ''} matching "dracula":`);
        expect(rows.some((r: any[]) => r[0].text === 'dracula')).toBeTrue();
    });

    it('theme search marks the current theme like theme list', async () => {
        const { context, view } = ctx({ selectedTheme: 'dracula' });
        await run('search', context, 'dracula');

        const [, rows] = view.views[0].args as any[];
        expect(rows.find((r: any[]) => r[0].text === 'dracula')[0].status).toBe('success');
    });

    it('theme preview of an unknown theme is an error with the next step', async () => {
        const { context, view } = ctx();
        await run('preview', context, 'nope');

        expect(view.views[0].kind).toBe('error');
        expect(view.views[0].args[0]).toBe('Theme not found: nope');
        expect((view.views[0].args[1] as any).hint).toContain('theme list');
    });
});
