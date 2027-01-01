import { stripAnsi as strip, visibleLength } from '@qodalis/cli-core';
import { renderBadge, renderTable, ViewEnv } from '../lib/view/view-renderer';

const env: ViewEnv = { cols: 80, color: true, t: (_k, f) => f };
const plainEnv: ViewEnv = { ...env, color: false };
const rows = [
    ['cli-guid', '3.7.0'],
    ['cli-files', '3.7.0'],
];

describe('view table', () => {
    it('lays out header, rule and rows', () => {
        const lines = renderTable(['Name', 'Version'], rows, undefined, env);
        expect(lines.map(strip)).toEqual([
            'Name       Version',
            '──────────────────',
            'cli-guid   3.7.0',
            'cli-files  3.7.0',
        ]);
        expect(lines[0]).toContain('\x1b[1mName');
        expect(lines[1].startsWith('\x1b[90m')).toBeTrue();
    });

    it('writes no escape codes without colour', () => {
        const lines = renderTable(['Name', 'Version'], [['a', { text: 'ok', status: 'success' }]], { title: 'T', footer: 'F' }, plainEnv);
        expect(lines.some((l) => l.includes('\x1b'))).toBeFalse();
    });

    it('right-aligns a column', () => {
        const lines = renderTable([{ header: 'Size', align: 'right' }], [[5], [120]], undefined, env).map(strip);
        expect(lines[2]).toBe('   5');
        expect(lines[3]).toBe(' 120');
    });

    it('draws empty and missing cells as a muted dash', () => {
        const lines = renderTable(['A', 'B'], [['a', null], ['b']], undefined, env);
        expect(strip(lines[2])).toBe('a  –');
        expect(strip(lines[3])).toBe('b  –');
        expect(lines[3]).toContain('\x1b[90m–');
        const all = renderTable(['A', 'B'], [[undefined, '']], undefined, env).map(strip).join('\n');
        expect(all).not.toContain('undefined');
    });

    it('draws status cells as badges and badges by status', () => {
        const lines = renderTable(['S'], [[{ text: 'loaded', status: 'success' }]], undefined, env);
        expect(strip(lines[2])).toBe('● loaded');
        expect(lines[2]).toContain('\x1b[32m●');
        expect(strip(renderBadge('error', undefined, env))).toBe('✕ failed');
        expect(renderBadge('warning', undefined, plainEnv)).toBe('▲ warning');
        expect(renderBadge('off', undefined, env)).toContain('\x1b[90m○');
    });

    it('writes OSC 8 only for http, https and mailto links without control characters (E4)', () => {
        const hostile = { text: 'docs', link: 'https://x.test\x07\x1b[2Jevil' };
        const drawn = renderTable(['L'], [[hostile]], undefined, env)[2];
        expect(drawn).not.toContain('\x1b[2J');
        expect(drawn).not.toContain('\x1b]8');
        expect(strip(drawn)).toBe('docs (https://x.test[2Jevil)');
        const script = renderTable(['L'], [[{ text: 'docs', link: 'javascript:alert(1)' }]], undefined, env)[2];
        expect(script).not.toContain('\x1b]8');
        expect(strip(script)).toBe('docs (javascript:alert(1))');
        expect(renderTable(['L'], [[{ text: 'm', link: 'mailto:a@b.test' }]], undefined, env)[2]).toContain('\x1b]8;;mailto:a@b.test\x07');
        expect(renderTable(['L'], [[hostile]], undefined, plainEnv)[2]).toBe('docs (https://x.test[2Jevil)');
    });

    it('draws links as OSC 8, or with the address without colour', () => {
        const cell = { text: 'docs', link: 'https://x.test' };
        expect(renderTable(['L'], [[cell]], undefined, env)[2]).toContain('\x1b]8;;https://x.test\x07docs\x1b]8;;\x07');
        expect(renderTable(['L'], [[cell]], undefined, plainEnv)[2]).toBe('docs (https://x.test)');
    });

    it('keeps columns aligned with wide characters and ANSI', () => {
        const wide = renderTable(['A', 'B'], [['日本', 'x'], ['ab', 'y']], undefined, env).map(strip);
        const before = (l: string, c: string) => visibleLength(l.slice(0, l.indexOf(c)));
        expect(before(wide[2], 'x')).toBe(before(wide[3], 'y'));
        const ansi = renderTable(['A', 'B'], [['\x1b[31mred\x1b[0m', 'x'], ['green', 'y']], undefined, env).map(strip);
        expect(before(ansi[2], 'x')).toBe(before(ansi[3], 'y'));
    });

    it('truncates a column at its end to fit', () => {
        const cell = 'x'.repeat(59) + 'z';
        const lines = renderTable(['Name', { header: 'Description', truncate: 'end' }], [['a', cell]], undefined, { ...env, cols: 30 }).map(strip);
        expect(lines.every((l) => visibleLength(l) <= 30)).toBeTrue();
        expect(lines[2].endsWith('…')).toBeTrue();
    });

    it('truncates in the middle', () => {
        const lines = renderTable([{ header: 'Name', truncate: 'middle', minWidth: 7 }], [['abcdefghijklmnop']], undefined, { ...env, cols: 7 }).map(strip);
        expect(lines[2]).toBe('abc…nop');
    });

    it('drops the right-most optional column when it does not fit', () => {
        const cols = ['A', 'B', { header: 'C', optional: true }];
        const data = [['aaaaaaaa', 'bbbbbbbb', 'cccccccc']];
        const natural = 8 * 3 + 4;
        const lines = renderTable(cols, data, undefined, { ...env, cols: natural - 1 }).map(strip);
        expect(lines[0]).toBe('A         B');
        expect(lines.join('\n')).not.toContain('cccccccc');
    });

    it('folds into records on a narrow terminal', () => {
        const cols = ['Name', 'Kind', 'State', 'Owner', 'Place'];
        const data = [
            ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc', 'dddddddddd', 'eeeeeeeeee'],
            ['ffffffffff', 'gggggggggg', 'hhhhhhhhhh', 'iiiiiiiiii', 'jjjjjjjjjj'],
        ];
        const lines = renderTable(cols, data, undefined, { ...env, cols: 24 }).map(strip);
        expect(lines.every((l) => visibleLength(l) <= 24)).toBeTrue();
        for (const h of cols) expect(lines.filter((l) => l.startsWith(h)).length).toBe(2);
        expect(lines.filter((l) => l === '').length).toBe(1);
        expect(lines[0]).toBe('Name   aaaaaaaaaa');
    });

    it('wraps a long value in a record under its own column', () => {
        const lines = renderTable(['Name', 'Note'], [['a', 'one two three four five six seven eight']], undefined, { ...env, cols: 16 }).map(strip);
        expect(lines.every((l) => visibleLength(l) <= 16)).toBeTrue();
        expect(lines.slice(2).every((l) => l.startsWith('      '))).toBeTrue();
    });

    it('never truncates or folds at infinite width', () => {
        const cell = 'x'.repeat(200);
        const lines = renderTable(['A', { header: 'B', truncate: 'end' }], [['a', cell]], undefined, { ...env, cols: Infinity }).map(strip);
        expect(lines[2]).toBe('a  ' + cell);
    });

    it('writes title, footer and the empty line', () => {
        const lines = renderTable(['A'], [['x']], { title: 'Title', footer: '1 item' }, env);
        expect(lines.map(strip)).toEqual(['', 'Title', 'A', '─', 'x', '1 item']);
        expect(lines[1]).toContain('\x1b[1mTitle');
        expect(lines[5]).toContain('\x1b[90m');
        expect(renderTable(['A'], [], { empty: 'No packages' }, env).map(strip)).toEqual(['No packages']);
        expect(renderTable(['A'], [], undefined, env).map(strip)).toEqual(['Nothing to show']);
        expect(renderTable(['A'], [], { title: 'T' }, env).map(strip)).toEqual(['', 'T', 'Nothing to show']);
    });

    const startOf = (l: string, c: string) => visibleLength(l.slice(0, l.indexOf(c)));

    it('keeps the next column aligned after an error badge', () => {
        const lines = renderTable(['S', 'N'], [[{ text: 'bad', status: 'error' }, 'x'], [{ text: 'fine', status: 'success' }, 'y']], undefined, env).map(strip);
        expect(startOf(lines[2], 'x')).toBe(startOf(lines[3], 'y'));
    });

    it('keeps the next column aligned after a link', () => {
        const rows = [[{ text: 'docs', link: 'https://x.test/a' }, 'x'], ['longer text', 'y']];
        const lines = renderTable(['L', 'N'], rows, undefined, env).map(strip);
        expect(startOf(lines[2].replace(/\x1b\]8;;[^\x07]*\x07/g, ''), 'x')).toBe(startOf(lines[3], 'y'));
    });

    it('strips every escape sequence from string cells without colour', () => {
        const lines = renderTable(['A'], [['\x1b]8;;http://x\x07link\x1b]8;;\x07 \x1b[31mred\x1b[0m']], undefined, plainEnv);
        expect(lines[2]).toBe('link red');
    });

    it('clamps minWidth to 2', () => {
        const lines = renderTable([{ header: 'N', truncate: 'end', minWidth: 0 }], [['abcdefgh']], undefined, { ...env, cols: 1 }).map(strip);
        // not shrunk to one cell: it folds into a record instead
        expect(lines).toEqual(['N  abcdefgh']);
    });

    it('does not run colours into the indent when a record value wraps', () => {
        const cell = '\x1b[31mone two three four five six seven eight\x1b[0m';
        const lines = renderTable(['Name', 'Note'], [['a', cell]], undefined, { ...env, cols: 16 });
        expect(lines.some((l) => l.includes('\x1b[31m'))).toBeFalse();
    });

    it('does not count or split the address of a link inside a raw string cell', () => {
        const cell = '\x1b]8;;http://example.test/a-very-long-address-that-is-not-text\x07name\x1b]8;;\x07 and more words here';
        const lines = renderTable(['Name', 'Note'], [['a', cell]], undefined, { ...env, cols: 16 }).map(strip);
        expect(lines.join('\n')).not.toContain('example');
        expect(lines.every((l) => visibleLength(l) <= 16)).toBeTrue();
    });

    it('a line break in a table cell is a space; records keep it', () => {
        const table = renderTable(['A', 'B'], [['one\ntwo', 'x']], undefined, env).map(strip);
        expect(table[2]).toBe('one two  x');
        const records = renderTable(['Name', 'Note'], [['a', 'one\ntwo']], undefined, { ...env, cols: 8 }).map(strip);
        expect(records).toEqual(['Name  a', 'Note  one', '      two']);
    });

    const cap: ViewEnv = { cols: Infinity, color: false, captured: true, t: (_k, f) => f };

    it('captured: a status cell is its label, not its glyph (E5)', () => {
        const lines = renderTable(['S'], [[{ text: 'active', status: 'success' as const }], [{ text: '', status: 'error' as const }]], undefined, cap);
        expect(lines).toEqual(['S', 'active', 'failed']);
    });

    it('captured: headers and rows for programs, not padded, no rule', () => {
        const rows = [['1', null], [{ text: 'ok', status: 'success' as const }, { text: 'docs', link: 'https://x.test' }], ['', 'long value here']];
        expect(renderTable(['A', 'B'], rows, { title: 'T', footer: 'F' }, cap)).toEqual([
            'T',
            'A  B',
            '1  ',
            'ok  docs (https://x.test)',
            '  long value here',
            'F',
        ]);
        expect(renderTable(['A', { header: 'B', truncate: 'end' }], [['1', 'y'.repeat(100)]], undefined, cap)).toEqual(['A  B', '1  ' + 'y'.repeat(100)]);
        expect(renderTable(['A'], [], { empty: 'none' }, cap)).toEqual(['A']);
        expect(renderTable(['A', 'B'], [['one\ntwo', 'x']], undefined, cap)).toEqual(['A  B', 'one two  x']);
    });

    it('an object cell draws its text as given, also when empty; only a bare empty value gets the dash', () => {
        const lines = renderTable(['A', 'B'], [[{ text: '' }, ''], ['x', { text: '' }]], undefined, env).map(strip);
        expect(lines[2]).toBe('   –');
        expect(lines[3]).toBe('x');
    });

    it('plain: a cell draws its text on a terminal and its plain text to a program', () => {
        const cell = { text: 'NULL', style: 'muted' as const, plain: '' };
        expect(renderTable(['A'], [[cell]], undefined, env).map(strip)[2]).toBe('NULL');
        expect(renderTable(['A', 'B'], [['x', cell]], undefined, cap)).toEqual(['A  B', 'x  ']);
    });

    it('a raw string that fits keeps its link in a record', () => {
        const cell = '\x1b]8;;http://x.test\x07name\x1b]8;;\x07';
        const lines = renderTable(['Name', 'Note'], [['aaaaaaaaaa', cell]], undefined, { ...env, cols: 12 });
        expect(lines.join('')).toContain('\x1b]8;;http://x.test');
    });
});
