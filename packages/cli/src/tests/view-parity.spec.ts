import { CliTestHarness } from '@qodalis/cli-testing';
import { render, ViewEnv } from '../lib/view/view-renderer';

// The harness keeps its own copy of the captured shapes (it cannot import the lazy renderer). This spec feeds both the
// same data. Status words: the harness uses the English defaults, so `t` returns the fallback.
const env: ViewEnv = { cols: Infinity, color: false, captured: true, t: (_k, f) => f };

const link = '\x1b]8;;http://x.test\x07name\x1b]8;;\x07';
const cases: [string, string, unknown[]][] = [
    ['table', 'plain', [['A', 'B'], [['1', 2], ['x']], undefined]],
    ['table', 'title, footer, empty cells', [['A', 'B'], [[null, ''], [undefined, 'y']], { title: 'T', footer: 'F' }]],
    ['table', 'status, link, plain, ANSI', [['A', 'B', 'C', 'D'], [[{ text: 'up', status: 'success' }, { status: 'error', text: '' }, { text: 'docs', link: 'https://x.test' }, { text: 'NULL', style: 'muted', plain: '' }], ['\x1b[31mred\x1b[0m', link, 'a\nb', { text: 'w', status: 'warning', link: 'https://y.test' }]], undefined]],
    ['table', 'no rows', [['A'], [], { empty: 'none' }]],
    ['table', 'ANSI in headers and titles', [['\x1b[1mA\x1b[0m'], [['x']], { title: link, footer: link }]],
    ['keyValue', 'entries', [[['Size', '12'], ['Empty', null], ['N', 5]], undefined]],
    ['keyValue', 'record and title', [{ Server: 'local', Status: { text: 'up', status: 'success' } }, { title: 'T' }]],
    ['keyValue', 'multi-line values', [[['Note', 'a\nb'], ['Obj', { text: 'c\nd' }], ['Key\x1b[1m', '\x1b[31mred']], undefined]],
    ['keyValue', 'plain text of a cell', [[['V', { text: 'NULL', style: 'muted', plain: '' }]], undefined]],
    ['list', 'items', [['a', { text: 'b', status: 'pending' }, null], undefined]],
    ['list', 'title and line breaks', [['a\nb', { text: 'c\nd' }, '\x1b[32mg\x1b[0m'], { title: 'T', ordered: true }]],
    ['section', 'title', ['Title']],
    ['section', 'ANSI title', [link]],
    ['hint', 'nothing', ['advice']],
    ['tree', 'details', [[{ label: 'server', children: [{ label: 'list', detail: 'Linked servers' }, { label: 'add <name> <url>', detail: 'Link a server' }, { label: 'health' }] }], undefined]],
    ['tree', 'title', [[{ label: 'a' }], { title: 'T' }]],
    ['tree', 'wide labels', [[{ label: '日本語', detail: 'd1' }, { label: '😀 x', detail: 'd2' }, { label: 'abc', detail: 'd3' }], undefined]],
    ['tree', 'line breaks, ANSI and nesting', [[{ label: 'a\nb', children: [{ label: { text: 'c\nd' }, children: [{ label: '\x1b[31mred\x1b[0m', detail: '\x1b[1mdet\x1b[0m' }] }, { label: 'last' }] }], undefined]],
];

describe('harness view and the captured renderer', () => {
    for (const [kind, name, args] of cases) {
        it(`${kind}: ${name}`, async () => {
            const harness = new CliTestHarness();
            harness.registerProcessor({
                command: 'go',
                description: 'go',
                async processCommand(_c, context) {
                    await (context.view as any)[kind](...args);
                },
            });
            const result = await harness.execute('go');
            expect(result.stdout).toEqual(render(kind, args, env));
        });
    }

    it('error: the harness writes the plain lines to stderr', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor({
            command: 'go',
            description: 'go',
            async processCommand(_c, context) {
                await context.view.error('Boom', { detail: ['because', 'and'], hint: 'try again' });
            },
        });
        const result = await harness.execute('go');
        expect(result.stderr).toEqual(['[error] Boom', '[error] because', '[error] and', '[error] try again']);
    });
});
