import { CliServerOutput, ICliCommandOffers_TOKEN } from '@qodalis/cli-core';
import { CliServerConnection } from '../lib/cli-server-connection';
import { executeOnServer, renderSingleOutput } from '../lib/cli-server-proxy-processor';
import { renderBlock, BlockRenderEnv } from '../lib/output/blocks';
import { renderCell, CellOptions } from '../lib/output/cells';
import { formatCellPlain, formatRelativeTime } from '../lib/output/format';
import { ServerOutputRenderer } from '../lib/output/live';
import { askServerPrompt } from '../lib/output/prompts';
import { pagerView } from '../lib/output/pager';
import { escapeControl } from '../lib/output/text';
import { truncateRendered } from '../lib/output/table';
import { CELL_VECTORS } from './server-output-v2-vectors';

/** Text as the user sees it: without colors and hyperlinks. */
function plain(text: string): string {
     
    return text.replace(/\x1b\]8;;[^\x07]*\x07/g, '').replace(/\x1b\[[0-9;]*m/g, '');
}

const translator = (locale = 'en') => ({
    t: (_key: string, fallback: string, params: Record<string, string | number> = {}) =>
        fallback.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')),
    getLocale: () => locale,
});

/**
 * A context whose writer keeps a simple screen: `writeln` adds a line,
 * `ESC[nA ESC[J` (the live region's erase) removes the last n lines.
 */
function fakeContext(options: { cols?: number; interactive?: boolean; ascii?: boolean; reader?: any } = {}) {
    const screen: string[] = [];
    const raw: string[] = [];
    const tables: any[] = [];
    const writer: any = {
        write: (text: string) => {
            raw.push(text);
             
            const erase = /^\x1b\[(\d+)A\r\x1b\[J$/.exec(text);
            if (erase) screen.splice(screen.length - Number(erase[1]));
        },
        writeln: (text = '') => {
            raw.push(text);
            screen.push(plain(text));
        },
        writeSuccess: (t: string) => screen.push(`ok ${t}`),
        writeError: (t: string) => screen.push(`error ${t}`),
        writeInfo: (t: string) => screen.push(`info ${t}`),
        writeWarning: (t: string) => screen.push(`warn ${t}`),
        writeTable: (h: string[], rows: string[][]) => tables.push({ h, rows }),
        writeList: (items: string[]) => items.forEach((i) => screen.push(`- ${i}`)),
        writeJson: (v: any) => screen.push(JSON.stringify(v)),
        writeKeyValue: (r: Record<string, string>) => Object.entries(r).forEach(([k, v]) => screen.push(`${k}=${v}`)),
        wrapInColor: (t: string) => t,
    };
    const view: any = {
        ready: async () => undefined,
        table: async (h: any[], rows: any[][]) => void tables.push({ h, rows }),
        keyValue: async (entries: [string, string][]) => entries.forEach(([k, v]) => screen.push(`${k}=${v}`)),
    };
    const exits: number[] = [];
    const offered: { value?: string[] } = {};
    const context: any = {
        writer,
        view,
        terminal: { cols: options.cols ?? 100, rows: 40 },
        translator: translator(),
        options: { asciiIcons: !!options.ascii },
        interactive: options.interactive ?? false,
        reader: options.reader,
        notifier: { info: () => undefined },
        process: { exit: (code: number) => exits.push(code) },
        // A local fake of the engine's offers (the cli-core token): it records what a command offered
        services: {
            get: (token: string) =>
                token === ICliCommandOffers_TOKEN
                    ? { offer: (_c: unknown, commands: string[]) => { offered.value = commands.length ? [...commands] : undefined; } }
                    : undefined,
        },
        spinner: { show: () => undefined, hide: () => undefined },
    };
    return { context, screen, raw, tables, exits, offered };
}

function env(overrides: Partial<BlockRenderEnv> = {}, cell: Partial<CellOptions> = {}): BlockRenderEnv {
    return {
        cell: { ascii: false, locale: 'en', ...cell },
        cols: 100,
        t: translator() as any,
        numbered: [],
        ...overrides,
    };
}

const render = (block: CliServerOutput, e = env()) => renderBlock(block, e).map(plain);

describe('Server output v2: cell formatting', () => {
    it('formats every shared cell vector like the servers', () => {
        for (const v of CELL_VECTORS) {
            expect(formatCellPlain(v.type, v.value)).withContext(`${v.type} ${JSON.stringify(v.value)}`).toBe(v.plain);
        }
    });

    it('groups numbers by the CLI language', () => {
        expect(renderCell('number', 1234.5, { ascii: false, locale: 'en' })).toBe('1,234.5');
        expect(renderCell('number', 1234.5, { ascii: false, locale: 'de' })).toBe('1.234,5');
    });

    it('shows bytes and durations as plain text', () => {
        expect(renderCell('bytes', 1536, { ascii: false, locale: 'en' })).toBe('1.5 KB');
        expect(renderCell('duration', 303000, { ascii: false, locale: 'de' })).toBe('5m 3s');
    });

    it('shows datetimes relative in the CLI language, older ones as a date', () => {
        const now = Date.parse('2026-12-03T10:18:00Z');
        expect(formatRelativeTime('2026-12-03T10:15:00Z', 'en', now)).toBe('3 minutes ago');
        expect(formatRelativeTime('2026-12-03T10:15:00Z', 'de', now)).toBe('vor 3 Minuten');
        expect(formatRelativeTime('2026-12-03T12:18:00Z', 'en', now)).toBe('in 2 hours');
        expect(formatRelativeTime('2026-10-01T10:15:00Z', 'en', now)).toBe(new Date('2026-10-01T10:15:00Z').toLocaleDateString('en'));
        expect(formatRelativeTime('not a date', 'en', now)).toBe('not a date');
        expect(plain(renderCell('datetime', '2026-12-03T10:15:00Z', { ascii: false, locale: 'en', absolute: true })))
            .toBe(new Date('2026-12-03T10:15:00Z').toLocaleString('en'));
    });

    it('draws status dots, booleans and tags, with an ASCII fallback', () => {
        const unicode: CellOptions = { ascii: false, locale: 'en' };
        const ascii: CellOptions = { ascii: true, locale: 'en' };
        expect(plain(renderCell('status', 'running', unicode, { running: 'success' }))).toBe('● running');
        expect(renderCell('status', 'running', unicode, { running: 'success' })).toContain('\x1b[32m');
        expect(plain(renderCell('status', 'odd', unicode, { running: 'success' }))).toBe('odd');
        expect(plain(renderCell('bool', true, unicode))).toBe('✓');
        expect(plain(renderCell('bool', false, unicode))).toBe('✗');
        expect(plain(renderCell('bool', true, ascii))).toBe('+');
        expect(plain(renderCell('bool', false, ascii))).toBe('x');
        expect(plain(renderCell('status', 'up', ascii, { up: 'success' }))).toBe('* up');
        expect(plain(renderCell('tags', ['db', 'nightly'], unicode))).toBe('[db] [nightly]');
    });

    it('makes links clickable', () => {
        const cell = renderCell('link', { text: 'Docs', url: 'https://cli.qodalis.com' }, { ascii: false, locale: 'en' });
        expect(cell).toContain('\x1b]8;;https://cli.qodalis.com\x07');
        expect(plain(cell)).toBe('Docs');
        // Only http(s) and mailto links
        expect(renderCell('link', 'javascript:alert(1)', { ascii: false, locale: 'en' })).not.toContain('\x1b]8');
    });

    it('shows a value of the wrong type as text', () => {
        expect(renderCell('number', 'n/a', { ascii: false, locale: 'en' })).toBe('n/a');
        expect(renderCell('bool', 'maybe', { ascii: false, locale: 'en' })).toBe('maybe');
    });
});

describe('Server output v2: escaping', () => {
    it('shows escape sequences from the server instead of running them', () => {
        expect(escapeControl('a\x1b[31mred\x1b]0;title\x07')).toBe('a␛[31mred␛]0;title�');
        const lines = renderBlock(
            { type: 'text', value: 'x', spans: [{ text: 'evil\x1b[2J', tone: 'error' }] },
            env(),
        );
        expect(lines.join('')).not.toContain('\x1b[2J');
        expect(plain(lines.join(''))).toBe('evil␛[2J');
    });

    it('escapes every new string field', () => {
        const evil = '\x1b[2J';
        const blocks: CliServerOutput[] = [
            { type: 'heading', text: evil },
            { type: 'panel', title: evil, blocks: [{ type: 'text', value: evil, spans: [{ text: evil }] }] },
            { type: 'badges', items: [{ label: evil }] },
            { type: 'tree', nodes: [{ label: evil, children: [{ label: evil }] }] },
            { type: 'progress', id: 'p', label: evil, done: true },
            { type: 'code', value: evil, title: evil },
            { type: 'diff', value: `+${evil}`, title: evil },
            { type: 'chart', kind: 'bar', title: evil, unit: evil, items: [{ label: evil, value: 1 }] },
            { type: 'callout', tone: 'info', title: evil, value: evil },
            { type: 'link', text: evil, url: 'https://x.test' },
            { type: 'actions', items: [{ label: evil, command: 'a' }] },
            { type: 'key-value', entries: [{ key: evil, value: evil, type: 'status' }] },
            { type: 'table', headers: [evil], columns: [{ title: evil, type: 'text' }], rows: [[evil]] },
            { type: 'list', items: [evil], id: 'l' },
        ];
        for (const block of blocks) {
            expect(renderBlock(block, env()).join('\n')).withContext(block.type).not.toContain(evil);
        }
    });
});

describe('Server output v2: blocks', () => {
    it('renders text spans, headings, badges and links', () => {
        expect(render({ type: 'text', value: '2 failed', spans: [{ text: '2', bold: true }, { text: ' failed', tone: 'error' }] }))
            .toEqual(['2 failed']);
        expect(render({ type: 'text', value: 'ok', style: 'success' })).toEqual(['✔ ok']);
        expect(render({ type: 'heading', text: 'Jobs', level: 2, icon: 'clock' })).toEqual(['◷ Jobs']);
        expect(render({ type: 'badges', items: [{ label: 'node', tone: 'accent' }, { label: 'beta', icon: 'star' }] }))
            .toEqual(['[node] [★ beta]']);
        expect(render({ type: 'link', text: 'Docs', url: 'https://cli.qodalis.com/docs' })).toEqual(['Docs https://cli.qodalis.com/docs']);
        expect(render({ type: 'link', url: 'https://qodalis.com' })).toEqual(['https://qodalis.com']);
    });

    it('renders a panel around its blocks', () => {
        expect(
            render({
                type: 'panel',
                title: 'Server',
                tone: 'info',
                blocks: [
                    { type: 'key-value', entries: [{ key: 'Uptime', value: 250, type: 'duration' }] },
                    { type: 'badges', items: [{ label: 'node' }] },
                ],
            }),
        ).toEqual(['┌─ Server', '│   Uptime : 250 ms', '│ [node]', '└─']);
    });

    it('renders a tree with connectors (ASCII too)', () => {
        const tree: CliServerOutput = {
            type: 'tree',
            nodes: [
                { label: 'src', children: [{ label: 'index.ts' }, { label: 'lib', children: [{ label: 'a.ts' }] }] },
                { label: 'README.md' },
            ],
        };
        expect(render(tree)).toEqual(['src', '├── index.ts', '└── lib', '    └── a.ts', 'README.md']);
        expect(render(tree, env({}, { ascii: true }))).toEqual(['src', '|-- index.ts', '`-- lib', '    `-- a.ts', 'README.md']);
    });

    it('renders typed key-values', () => {
        expect(
            render({
                type: 'key-value',
                entries: [
                    { key: 'Memory', value: 1610612736, type: 'bytes' },
                    { key: 'State', value: 'running', type: 'status', tones: { running: 'success' } },
                    { key: 'Version', value: '1.0.0' },
                ],
            }),
        ).toEqual(['  Memory  : 1.5 GB', '  State   : ● running', '  Version : 1.0.0']);
    });

    it('renders progress, code, diff, charts and callouts', () => {
        expect(render({ type: 'progress', id: 'g', label: 'Copying', value: 3, total: 10 })[0]).toContain('30% (3/10)');
        expect(render({ type: 'progress', id: 'g', label: 'Copied', done: true })).toEqual(['✓ Copied']);
        expect(render({ type: 'progress', id: 'g', label: 'Failed', done: true, tone: 'error' })).toEqual(['✗ Failed']);
        expect(render({ type: 'progress', id: 'g', done: true })).toEqual([]);
        expect(render({ type: 'code', value: 'SELECT 1;', language: 'sql', title: 'Query' })).toEqual(['Query', '│ SELECT 1;']);
        const diff = renderBlock({ type: 'diff', value: '-a\n+b' }, env());
        expect(diff.map(plain)).toEqual(['-a', '+b']);
        expect(diff[0]).toContain('\x1b[31m');
        expect(diff[1]).toContain('\x1b[32m');
        expect(render({ type: 'chart', kind: 'sparkline', title: 'CPU', unit: '%', values: [1, 2.5, 3] })).toEqual([
            'CPU ▁▆█ 1% – 3% · last 3%',
        ]);
        const bars = render({ type: 'chart', kind: 'bar', unit: ' GB', items: [{ label: 'data', value: 12 }, { label: 'logs', value: 6 }] });
        expect(bars[0]).toMatch(/^data {2}█+\s+12 GB$/);
        expect((bars[0].match(/█/g) ?? []).length).toBe(2 * (bars[1].match(/█/g) ?? []).length);
        expect(render({ type: 'callout', tone: 'warning', title: 'Heads up', value: '2 jobs failed' })).toEqual([
            '▌ ⚠ Heads up',
            '▌ 2 jobs failed',
        ]);
        expect(render({ type: 'callout', tone: 'tip', value: 'Use --json', spans: [{ text: 'Use ' }, { text: '--json', code: true }] }))
            .toEqual(['▌ ★ Use --json']);
    });

    it('numbers actions when someone can type the number, lists them otherwise', () => {
        const numbered: string[] = [];
        const actions: CliServerOutput = {
            type: 'actions',
            items: [
                { label: 'Restart', command: 'admin restart' },
                { label: 'Logs', command: 'server logs', tone: 'muted' },
            ],
        };
        expect(render(actions, env({ numbered }))).toEqual(['1 Restart · 2 Logs']);
        expect(numbered).toEqual(['admin restart', 'server logs']);
        expect(render(actions, env({ numbered: undefined }))).toEqual(['  • Restart: admin restart', '  • Logs: server logs']);
    });

    it('still renders v1 blocks through the writer', async () => {
        const { context, screen, tables } = fakeContext();
        await renderSingleOutput({ type: 'text', value: 'hi', style: 'success' }, context);
        await renderSingleOutput({ type: 'table', headers: ['A'], rows: [['1']] }, context);
        expect(screen).toEqual(['ok hi']);
        expect(tables.length).toBe(1);
    });
});

describe('Server output v2: tables', () => {
    const jobs: CliServerOutput = {
        type: 'table',
        headers: ['Name', 'State', 'Size', 'On'],
        columns: [
            { key: 'name', title: 'Name', type: 'text' },
            { key: 'state', title: 'State', type: 'status', tones: { running: 'success', failed: 'error' } },
            { key: 'size', title: 'Size', type: 'bytes' },
            { key: 'on', title: 'On', type: 'bool' },
        ],
        rows: [
            ['backup', 'running', 1048576, true],
            ['prune', 'failed', null, false],
        ],
        rowCommands: ['jobs show backup', 'jobs show prune'],
    };

    it('aligns typed columns (numbers right) and numbers rows with commands', () => {
        const numbered: string[] = [];
        expect(render(jobs, env({ numbered }))).toEqual([
            '  Name    State        Size  On',
            '  ─────────────────────────────',
            '1 backup  ● running  1.0 MB  ✓ ',
            '2 prune   ● failed           ✗ ',
        ]);
        expect(numbered).toEqual(['jobs show backup', 'jobs show prune']);
    });

    it('does not number rows when nobody can type a number or there are more than 20', () => {
        expect(render(jobs, env({ numbered: undefined }))[2]).toBe('backup  ● running  1.0 MB  ✓ ');
        const many = { ...jobs, rows: Array.from({ length: 21 }, () => ['x', 'running', 1, true]), rowCommands: Array(21).fill('a') };
        const numbered: string[] = [];
        render(many as CliServerOutput, env({ numbered }));
        expect(numbered).toEqual([]);
    });

    it('prints cards on a narrow terminal', () => {
        expect(render(jobs, env({ cols: 50, numbered: undefined }))).toEqual([
            'backup',
            '  State  ● running',
            '  Size   1.0 MB',
            '  On     ✓',
            '',
            'prune',
            '  State  ● failed',
            '  On     ✗',
        ]);
    });

    it('lines up the header, the divider and the rows', () => {
        const lines = render(jobs, env({ numbered: [] }));
        const widths = lines.map((l) => [...l].length);
        expect(new Set(widths).size).withContext(lines.join('\n')).toBe(1);
        expect(lines[1].indexOf('─')).toBe(lines[0].indexOf('N'));
        const withEmptyLast = render(
            { type: 'table', headers: ['A', 'B'], columns: [{ title: 'A', type: 'text' }, { title: 'B', type: 'text' }], rows: [['x', null]] },
            env(),
        );
        expect(withEmptyLast).toEqual(['A  B', '────', 'x   ']);
    });

    const config: CliServerOutput = {
        type: 'table',
        headers: ['Key', 'Value', 'State', 'Size'],
        columns: [
            { title: 'Key', type: 'text' },
            { title: 'Value', type: 'text' },
            { title: 'State', type: 'status', tones: { set: 'success' } },
            { title: 'Size', type: 'bytes' },
        ],
        rows: [
            ['server.url', 'https://example.test/' + 'a'.repeat(80), 'set', 2048],
            ['name', 'short', 'set', 10],
        ],
    };

    it('cuts the widest text columns with an ellipsis before turning to cards', () => {
        const lines = render(config, env({ cols: 80 }));
        expect(lines.length).toBe(4);
        expect(lines.every((l) => [...l].length <= 80)).withContext(lines.join('\n')).toBeTrue();
        expect(lines[2]).toContain('…');
        expect(lines[2]).toContain('● set');
        expect(lines[2]).toContain('2.0 KB');
        expect(lines[3]).toContain('short');
    });

    it('never cuts a text column below 12 characters: cards then', () => {
        const wide: CliServerOutput = {
            type: 'table',
            headers: ['A', 'B', 'C'],
            columns: [{ title: 'A', type: 'text' }, { title: 'B', type: 'text' }, { title: 'C', type: 'duration' }],
            rows: [['x'.repeat(40), 'y'.repeat(40), 1500]],
        };
        const cut = render(wide, env({ cols: 60 }));
        expect(cut.length).toBe(3);
        expect([...cut[2]].length).toBeLessThanOrEqual(60);
        expect(cut[2]).toMatch(/^x+… {2}y+… {2}1\.5 s$/);
        const tooWide: CliServerOutput = {
            ...wide,
            columns: [{ title: 'A', type: 'text' }, { title: 'B', type: 'text' }, { title: 'C', type: 'status' }],
            rows: [['x'.repeat(40), 'y'.repeat(40), 'z'.repeat(40)]],
        };
        expect(render(tooWide, env({ cols: 60 }))).toEqual(['x'.repeat(40), `  B  ${'y'.repeat(40)}`, `  C  ${'z'.repeat(40)}`]);
    });

    it('keeps cards under 60 columns even when a cut would fit', () => {
        expect(render(config, env({ cols: 59 }))[0]).toBe('server.url');
    });

    it('reads object rows by column key and keeps the page footer', () => {
        const table: CliServerOutput = {
            type: 'table',
            headers: ['Name'],
            columns: [{ key: 'name', title: 'Name', type: 'text' }],
            rows: [{ name: 'a' } as any],
            page: { skip: 0, take: 1, total: 3, hasMore: true },
        };
        expect(render(table, env({ rawCommand: 'jobs list' }))).toEqual(['Name', '────', 'a   ', 'Rows 1–1 of 3 · next: jobs list --skip 1']);
    });

    it('filters and sorts the pager view', () => {
        const table: any = {
            type: 'table',
            headers: ['Name', 'Size'],
            columns: [{ title: 'Name', type: 'text' }, { title: 'Size', type: 'bytes' }],
            rows: [['b', 2048], ['a', null], ['c', 10]],
        };
        expect(pagerView(table, '', -1)).toEqual([0, 1, 2]);
        expect(pagerView(table, '', 0)).toEqual([1, 0, 2]);
        expect(pagerView(table, '', 1)).toEqual([2, 0, 1]);
        expect(pagerView(table, '2.0 k', -1)).toEqual([0]);
    });
});

describe('Server output v2: live updates', () => {
    it('keeps the progress area away while a legacy block is still being drawn, then draws it once', async () => {
        const { context, screen, raw } = fakeContext({ interactive: true });
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => (finish = resolve));
        const renderer = new ServerOutputRenderer(context, {
            live: true,
            interactive: true,
            isLegacy: (b) => b.type === 'table',
            // the view chunk is still loading: the table appears when the gate opens
            renderLegacy: async () => {
                await gate;
                context.writer.writeln('TABLE');
                context.writer.writeln('ROW');
            },
        });
        renderer.write({ type: 'progress', id: 'g', label: 'Working' } as any);
        renderer.write({ type: 'table', headers: ['A'], rows: [['1']] });
        renderer.write({ type: 'table', headers: ['B'], rows: [['2']] });
        const erasesBefore = raw.filter((t) => /^\x1b\[\d+A\r\x1b\[J$/.test(t)).length;
        // the spinner ticks (120 ms) while the tables are pending: it must not draw or erase
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(raw.filter((t) => /^\x1b\[\d+A\r\x1b\[J$/.test(t)).length).toBe(erasesBefore);
        expect(screen.filter((l) => l.includes('Working')).length).toBe(0);
        finish();
        await renderer.settled();
        expect(screen.filter((l) => l !== '').slice(0, 4)).toEqual(['TABLE', 'ROW', 'TABLE', 'ROW']);
        expect(screen.filter((l) => l.includes('Working')).length).toBe(1);
        renderer.finish();
    });

    it('redraws a block in place when its id comes again and it is the last thing', () => {
        const { context, screen } = fakeContext({ interactive: true });
        const renderer = new ServerOutputRenderer(context, { live: true, interactive: true });
        renderer.write({ type: 'text', id: 's', value: '3 running' });
        renderer.write({ type: 'text', id: 's', value: '4 running' });
        renderer.finish();
        expect(screen).toEqual(['4 running']);
    });

    it('prints the new version below when other output followed', () => {
        const { context, screen } = fakeContext({ interactive: true });
        const renderer = new ServerOutputRenderer(context, { live: true, interactive: true });
        renderer.write({ type: 'text', id: 's', value: '3 running' });
        renderer.write({ type: 'text', value: 'bye' });
        renderer.write({ type: 'text', id: 's', value: '4 running' });
        renderer.finish();
        expect(screen).toEqual(['3 running', 'bye', '4 running']);
    });

    it('keeps running progress at the bottom until it is done', () => {
        const { context, screen } = fakeContext({ interactive: true });
        const renderer = new ServerOutputRenderer(context, { live: true, interactive: true });
        renderer.write({ type: 'progress', id: 'g', label: 'Working', value: 1, total: 4 });
        expect(screen.length).toBe(1);
        expect(screen[0]).toContain('Working');
        renderer.write({ type: 'text', value: 'step 1' });
        expect(screen[0]).toBe('step 1');
        expect(screen[1]).toContain('25%');
        renderer.write({ type: 'progress', id: 'g', label: 'Working', value: 2, total: 4 });
        expect(screen.length).toBe(2);
        expect(screen[1]).toContain('50%');
        renderer.write({ type: 'progress', id: 'g', label: 'Finished', value: 4, total: 4, done: true });
        renderer.write({ type: 'text', value: 'bye' });
        renderer.finish();
        expect(screen).toEqual(['step 1', '✓ Finished', 'bye']);
    });

    it('without live updates prints every version and only finished progress', () => {
        const { context, screen } = fakeContext();
        const renderer = new ServerOutputRenderer(context, { live: false });
        renderer.write({ type: 'text', id: 's', value: '3 running' });
        renderer.write({ type: 'progress', id: 'g', label: 'Working', value: 1, total: 2 });
        renderer.write({ type: 'text', id: 's', value: '4 running' });
        renderer.write({ type: 'progress', id: 'g', label: 'Finished', done: true });
        renderer.finish();
        expect(screen).toEqual(['3 running', '4 running', '✓ Finished']);
    });

    it('turns a spinner and stops it when the output ends', async () => {
        jasmine.clock().install();
        try {
            const { context, raw } = fakeContext({ interactive: true });
            const renderer = new ServerOutputRenderer(context, { live: true, interactive: true });
            renderer.write({ type: 'progress', id: 'g', label: 'Waiting' });
            const before = raw.length;
            jasmine.clock().tick(250);
            expect(raw.length).toBeGreaterThan(before);
            renderer.finish();
            const after = raw.length;
            jasmine.clock().tick(500);
            expect(raw.length).toBe(after);
        } finally {
            jasmine.clock().uninstall();
        }
    });
});

/** A streamed response the test feeds event by event. */
function sseStream() {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    const encoder = new TextEncoder();
    return {
        response: new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
        send: (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
        close: () => controller.close(),
    };
}

describe('Server output v2: requests and prompts', () => {
    function connection(): CliServerConnection {
        const c = new CliServerConnection({ name: 'node', url: 'http://srv' });
        (c as any)._basePath = 'http://srv/api/v1/qd';
        return c;
    }

    it('asks for output v2 on /execute', async () => {
        const fetchSpy = spyOn(globalThis, 'fetch').and.callFake(async () =>
            new Response(JSON.stringify({ exitCode: 0, outputs: [] }), { status: 200 }),
        );
        await connection().execute({ command: 'x', rawCommand: 'x', args: {} } as any);
        const body = JSON.parse(String((fetchSpy.calls.mostRecent().args[1] as RequestInit).body));
        expect(body.outputVersion).toBe(2);
        expect(body.interactive).toBeUndefined();
    });

    it('answers a prompt and posts the answer', async () => {
        const stream = sseStream();
        const posted: any[] = [];
        let requestBody: any;
        spyOn(globalThis, 'fetch').and.callFake(async (input: any, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith('/execute/stream')) {
                requestBody = JSON.parse(String(init?.body));
                return stream.response;
            }
            if (url.endsWith('/execute/stream/answer')) {
                posted.push(JSON.parse(String(init?.body)));
                stream.send('output', { type: 'text', value: 'deleted' });
                stream.send('done', { exitCode: 0 });
                stream.close();
                return new Response(null, { status: 204 });
            }
            return new Response('', { status: 404 });
        });
        const reader = { readConfirm: jasmine.createSpy('readConfirm').and.resolveTo(true) };
        const { context } = fakeContext({ interactive: true, reader });
        const outputs: CliServerOutput[] = [];
        const run = connection().executeStream({ command: 'runs', rawCommand: 'runs prune', args: {} } as any, (o) => outputs.push(o), {
            interactive: true,
            onPrompt: (p) => askServerPrompt(p, context),
        });
        stream.send('prompt', { streamId: 'abc', id: 'p1', kind: 'confirm', message: 'Delete 14 runs?', default: false });
        const result = await run;

        expect(requestBody.outputVersion).toBe(2);
        expect(requestBody.interactive).toBe(true);
        expect(reader.readConfirm).toHaveBeenCalledWith('Delete 14 runs?', false);
        expect(posted).toEqual([{ streamId: 'abc', id: 'p1', value: true }]);
        expect(outputs).toEqual([{ type: 'text', value: 'deleted' }]);
        expect(result.exitCode).toBe(0);
    });

    it('posts cancelled when the user presses Esc', async () => {
        const reader = { readSelect: jasmine.createSpy('readSelect').and.resolveTo(null) };
        const { context } = fakeContext({ interactive: true, reader });
        const answer = await askServerPrompt(
            { streamId: 's', id: 'p2', kind: 'select', message: 'Where?', options: [{ label: 'Staging', value: 'stg' }] },
            context,
        );
        expect(answer).toEqual({ streamId: 's', id: 'p2', cancelled: true });
    });

    it('maps each prompt kind to the reader', async () => {
        const reader = {
            readMultiSelect: jasmine.createSpy().and.resolveTo(['a']),
            readLine: jasmine.createSpy().and.resolveTo('bob'),
            readPassword: jasmine.createSpy().and.resolveTo('secret'),
        };
        const { context } = fakeContext({ interactive: true, reader });
        const options = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }];
        expect(await askServerPrompt({ streamId: 's', id: 'p1', kind: 'multiselect', message: 'Pick', options, default: ['b'] }, context))
            .toEqual({ streamId: 's', id: 'p1', value: ['a'] });
        expect(reader.readMultiSelect.calls.mostRecent().args[1]).toEqual([
            { label: 'A', value: 'a', checked: false },
            { label: 'B', value: 'b', checked: true },
        ]);
        expect(await askServerPrompt({ streamId: 's', id: 'p2', kind: 'input', message: 'Name', default: 'x', placeholder: 'who' }, context))
            .toEqual({ streamId: 's', id: 'p2', value: 'bob' });
        expect(reader.readLine).toHaveBeenCalledWith('Name: ', { default: 'x', placeholder: 'who' });
        expect(await askServerPrompt({ streamId: 's', id: 'p3', kind: 'password', message: 'Password' }, context))
            .toEqual({ streamId: 's', id: 'p3', value: 'secret' });
    });

    it('maps the number, date and text prompt kinds to the reader', async () => {
        const reader = {
            readNumber: jasmine.createSpy('readNumber').and.resolveTo(15),
            readDate: jasmine.createSpy('readDate').and.resolveTo('2027-02-03'),
            readText: jasmine.createSpy('readText').and.resolveTo('a\nb'),
            readLine: jasmine.createSpy('readLine').and.resolveTo('fallback'),
        };
        const { context } = fakeContext({ interactive: true, reader });
        expect(
            await askServerPrompt(
                { streamId: 's', id: 'p1', kind: 'number', message: 'Count', default: 10, min: 0, max: 100, step: 5 } as any,
                context,
            ),
        ).toEqual({ streamId: 's', id: 'p1', value: 15 });
        expect(reader.readNumber).toHaveBeenCalledWith('Count', { default: 10, min: 0, max: 100, step: 5 });
        expect(
            await askServerPrompt(
                { streamId: 's', id: 'p2', kind: 'date', message: 'When', default: '2027-01-01', min: '2027-01-01', max: '2027-12-31' } as any,
                context,
            ),
        ).toEqual({ streamId: 's', id: 'p2', value: '2027-02-03' });
        expect(reader.readDate).toHaveBeenCalledWith('When', { default: '2027-01-01', min: '2027-01-01', max: '2027-12-31' });
        expect(
            await askServerPrompt(
                { streamId: 's', id: 'p3', kind: 'text', message: 'Notes', default: 'x', placeholder: 'say' } as any,
                context,
            ),
        ).toEqual({ streamId: 's', id: 'p3', value: 'a\nb' });
        expect(reader.readText).toHaveBeenCalledWith('Notes', { default: 'x', placeholder: 'say' });
        expect(
            await askServerPrompt({ streamId: 's', id: 'p4', kind: 'weird', message: 'Name' } as any, context),
        ).toEqual({ streamId: 's', id: 'p4', value: 'fallback' });
        expect(reader.readLine).toHaveBeenCalled();
    });

    it('asks a form prompt with one readForm and posts the record', async () => {
        const reader = { readForm: jasmine.createSpy('readForm').and.resolveTo({ name: 'ada', admin: true }) };
        const { context } = fakeContext({ interactive: true, reader });
        const fields = [
            { name: 'name', label: 'Name', kind: 'text', required: true, placeholder: 'who', help: 'The sign-in name' },
            { name: 'admin', label: 'Admin', kind: 'confirm', default: false },
            { name: 'role', label: 'Role', kind: 'select', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
            { name: 'age', label: 'Age', kind: 'number', min: 0, max: 120, step: 1 },
            { name: 'bad', label: 'Bad', kind: 'nonsense' },
            { label: 'No name', kind: 'text' },
        ];
        const answer = await askServerPrompt({ streamId: 's', id: 'p1', kind: 'form', message: 'New user', fields } as any, context);
        expect(answer).toEqual({ streamId: 's', id: 'p1', value: { name: 'ada', admin: true } } as any);
        const [title, asked, options] = reader.readForm.calls.mostRecent().args as any[];
        expect(title).toBe('New user');
        expect(asked.map((f: any) => f.name)).toEqual(['name', 'admin', 'role', 'age']);
        expect(asked[0]).toEqual(jasmine.objectContaining({ label: 'Name', kind: 'text', required: true, placeholder: 'who', help: 'The sign-in name' }));
        expect(asked[3]).toEqual(jasmine.objectContaining({ min: 0, max: 120, step: 1 }));
        expect(options).toBeUndefined();
    });

    it('cancels a form prompt without fields or cancelled by the user', async () => {
        const reader = { readForm: jasmine.createSpy('readForm').and.resolveTo(null) };
        const { context } = fakeContext({ interactive: true, reader });
        expect(await askServerPrompt({ streamId: 's', id: 'p1', kind: 'form', message: 'F' } as any, context))
            .toEqual({ streamId: 's', id: 'p1', cancelled: true });
        expect(reader.readForm).not.toHaveBeenCalled();
        expect(await askServerPrompt({ streamId: 's', id: 'p2', kind: 'form', message: 'F', fields: [{ name: 'a', label: 'A', kind: 'text' }] } as any, context))
            .toEqual({ streamId: 's', id: 'p2', cancelled: true });
    });

    it('cancels a number prompt the user cancelled', async () => {
        const reader = { readNumber: jasmine.createSpy().and.resolveTo(null) };
        const { context } = fakeContext({ interactive: true, reader });
        expect(await askServerPrompt({ streamId: 's', id: 'p1', kind: 'number', message: 'N' } as any, context))
            .toEqual({ streamId: 's', id: 'p1', cancelled: true });
    });

    it('cancels prompts of a request that is not interactive without asking', async () => {
        const stream = sseStream();
        const posted: any[] = [];
        spyOn(globalThis, 'fetch').and.callFake(async (input: any, init?: RequestInit) => {
            if (String(input).endsWith('/execute/stream')) return stream.response;
            posted.push(JSON.parse(String(init?.body)));
            stream.send('done', { exitCode: 1 });
            stream.close();
            return new Response(null, { status: 204 });
        });
        const run = connection().executeStream({ command: 'x', args: {} } as any, () => undefined);
        stream.send('prompt', { streamId: 'z', id: 'p1', kind: 'confirm', message: 'Sure?' });
        expect((await run).exitCode).toBe(1);
        expect(posted).toEqual([{ streamId: 'z', id: 'p1', cancelled: true }]);
    });
});

describe('Server output v2: numbered actions', () => {
    function fakeConnection(outputs: CliServerOutput[]): any {
        return {
            connected: true,
            capabilities: { streaming: true },
            config: {},
            executeStream: async (_cmd: any, onOutput: (o: CliServerOutput) => void) => {
                outputs.forEach(onOutput);
                return { exitCode: 0 };
            },
        };
    }

    const actions: CliServerOutput = {
        type: 'actions',
        items: [
            { label: 'Restart', command: 'admin restart' },
            { label: 'Logs', command: 'server logs' },
        ],
    };

    it('offers the actions by number after the command', async () => {
        const { context, screen, offered } = fakeContext({ interactive: true });
        await executeOnServer(fakeConnection([actions]), 'node', { command: 'admin' }, { command: 'admin', rawCommand: 'admin status', args: {} } as any, context);
        expect(screen).toEqual(['1 Restart · 2 Logs', 'Type its number and Enter to run it']);
        expect(offered.value).toEqual(['admin restart', 'server logs']);
    });

    it('offers nothing when the command is not interactive', async () => {
        const { context, screen, offered } = fakeContext({ interactive: false });
        await executeOnServer(fakeConnection([actions]), 'node', { command: 'admin' }, { command: 'admin', args: {} } as any, context);
        expect(offered.value).toBeUndefined();
        expect(screen).toEqual(['  • Restart: admin restart', '  • Logs: server logs']);
    });
});

describe('Server output v2: spacing', () => {
    function show(blocks: CliServerOutput[], live = false) {
        const { context, screen } = fakeContext({ interactive: live });
        const renderer = new ServerOutputRenderer(context, { live, interactive: live });
        blocks.forEach((b) => renderer.write(b));
        renderer.finish();
        return screen;
    }

    const table: CliServerOutput = { type: 'table', headers: ['A'], columns: [{ title: 'A', type: 'text' }], rows: [['1']] };

    it('puts one blank line before headings and around boxy blocks, none after a heading', () => {
        expect(
            show([
                { type: 'heading', text: 'Server' },
                { type: 'text', value: 'one', spans: [{ text: 'one' }] },
                { type: 'text', value: 'two', spans: [{ text: 'two' }] },
                table,
                { type: 'key-value', entries: [{ key: 'K', value: 1, type: 'number' }] },
                { type: 'heading', text: 'Jobs', level: 2 },
                table,
                { type: 'text', value: 'bye', spans: [{ text: 'bye' }] },
            ]),
        ).toEqual(['Server', 'one', 'two', '', 'A', '─', '1', '', '  K : 1', '', 'Jobs', 'A', '─', '1', '', 'bye']);
    });

    it('spaces plain v1 blocks the same way', () => {
        const { context, screen, tables } = fakeContext();
        const renderer = new ServerOutputRenderer(context, {
            isLegacy: (b) => b.type === 'text' || b.type === 'table',
            renderLegacy: (b) => (b.type === 'table' ? context.writer.writeTable(b.headers, b.rows) : context.writer.writeln((b as any).value)),
        });
        renderer.write({ type: 'text', value: 'a' });
        renderer.write({ type: 'table', headers: ['A'], rows: [['1']] });
        renderer.write({ type: 'text', value: 'b' });
        expect(screen).toEqual(['a', '', '', 'b']);
        expect(tables.length).toBe(1);
    });

    it('never starts with a blank line and never writes two', () => {
        const screen = show([table, { type: 'heading', text: 'H' }, { type: 'actions', items: [{ label: 'X', command: 'x' }] }]);
        expect(screen[0]).toBe('A');
        expect(screen.join('\n')).not.toContain('\n\n\n');
        expect(screen).toEqual(['A', '─', '1', '', 'H', '  • X: x']);
    });

    it('keeps the blank line when a block is redrawn in place', () => {
        const screen = show(
            [
                { type: 'text', value: 'start', spans: [{ text: 'start' }] },
                { ...table, id: 't' },
                { ...table, id: 't', rows: [['2']] },
            ],
            true,
        );
        expect(screen).toEqual(['start', '', 'A', '─', '2']);
    });
});

describe('Server output v2: truncation and numbering', () => {
    it('cuts rendered text and closes colors and links', () => {
        const link = '\x1b]8;;https://x.test\x07\x1b[32mabcdefghij\x1b[0m\x1b]8;;\x07';
        const cut = truncateRendered(link, 5);
        expect(plain(cut)).toBe('abcd…');
        expect(cut.endsWith('\x1b]8;;\x07')).toBeTrue();
        expect(truncateRendered('short', 10)).toBe('short');
    });

    it('draws row and action numbers alike and says what the numbers are', async () => {
        const { context, screen, raw, offered } = fakeContext({ interactive: true });
        const connection: any = {
            connected: true,
            capabilities: { streaming: true },
            config: {},
            executeStream: async (_c: any, onOutput: (o: CliServerOutput) => void) => {
                onOutput({
                    type: 'table',
                    headers: ['Name'],
                    columns: [{ title: 'Name', type: 'text' }],
                    rows: [['a'], ['b']],
                    rowCommands: ['show a', 'show b'],
                });
                onOutput({ type: 'actions', items: [{ label: 'Restart', command: 'restart' }] });
                return { exitCode: 0 };
            },
        };
        await executeOnServer(connection, 'node', { command: 'x' }, { command: 'x', args: {} } as any, context);
        expect(screen).toEqual([
            '  Name',
            '  ────',
            '1 a   ',
            '2 b   ',
            '',
            '3 Restart',
            'Type a row or action number and Enter to run it',
        ]);
        const rowNumber = raw.find((l) => plain(l).startsWith('1 a'))!.split(' ')[0];
        const actionNumber = raw.find((l) => plain(l).startsWith('3 Restart'))!.split(' ')[0];
        expect(actionNumber.replace(/m3\x1b/, 'm1\x1b')).toBe(rowNumber);
        expect(offered.value).toEqual(['show a', 'show b', 'restart']);
    });

    it('says row numbers when only rows are numbered', async () => {
        const { context, screen } = fakeContext({ interactive: true });
        const connection: any = {
            connected: true,
            capabilities: { streaming: true },
            config: {},
            executeStream: async (_c: any, onOutput: (o: CliServerOutput) => void) => {
                onOutput({ type: 'table', headers: ['N'], columns: [{ title: 'N', type: 'text' }], rows: [['a']], rowCommands: ['show a'] });
                return { exitCode: 0 };
            },
        };
        await executeOnServer(connection, 'node', { command: 'x' }, { command: 'x', args: {} } as any, context);
        expect(screen[screen.length - 1]).toBe('Type a row number and Enter to open it');
    });
});
