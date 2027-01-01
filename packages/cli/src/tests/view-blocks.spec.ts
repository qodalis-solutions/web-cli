import { stripAnsi as strip, visibleLength } from '@qodalis/cli-core';
import {
    renderError,
    renderHint,
    renderKeyValue,
    renderList,
    renderSection,
    renderTree,
    ViewEnv,
} from '../lib/view/view-renderer';

const env: ViewEnv = { cols: 80, color: true, t: (_k, f) => f };
const plainEnv: ViewEnv = { ...env, color: false };
const tree = [
    {
        label: 'server',
        children: [{ label: 'list', detail: 'Linked servers' }, { label: 'add <name> <url>', detail: 'Link a server' }, { label: 'health' }],
    },
];

describe('view blocks', () => {
    it('key/value aligns values under the widest key', () => {
        const pairs: [string, string][] = [['Server', 'local'], ['URL', 'http://localhost:8047']];
        const lines = renderKeyValue(pairs, undefined, env);
        expect(lines.map(strip)).toEqual(['Server  local', 'URL     http://localhost:8047']);
        expect(renderKeyValue({ Server: 'local', URL: 'http://localhost:8047' }, undefined, env).map(strip)).toEqual(lines.map(strip));
        expect(lines[0]).toContain('\x1b[90mServer');
    });

    it('key/value wraps a long value under its own column', () => {
        const note = 'one two three four five six seven eight nine ten';
        const lines = renderKeyValue([['Note', note]], undefined, { ...env, cols: 30 }).map(strip);
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.every((l) => visibleLength(l) <= 30)).toBeTrue();
        expect(lines.slice(1).every((l) => l.startsWith('      '))).toBeTrue();
    });

    it('tree draws connectors and one detail column', () => {
        const lines = renderTree(tree, undefined, env).map(strip);
        expect(lines).toEqual(['server', '├─ list              Linked servers', '├─ add <name> <url>  Link a server', '└─ health']);
        const nested = renderTree([{ label: 'a', children: [{ label: 'b', children: [{ label: 'c' }] }, { label: 'd' }] }], undefined, env).map(strip);
        expect(nested).toEqual(['a', '├─ b', '│  └─ c', '└─ d']);
    });

    it('tree cuts details to the width and drops them without room', () => {
        const nodes = [{ label: 'x', children: [{ label: 'list', detail: 'Linked servers of the account' }] }];
        const cut = renderTree(nodes, undefined, { ...env, cols: 24 }).map(strip);
        expect(cut[1].endsWith('…')).toBeTrue();
        expect(cut.every((l) => visibleLength(l) <= 24)).toBeTrue();
        expect(renderTree(nodes, undefined, { ...env, cols: 10 }).map(strip)[1]).toBe('└─ list');
    });

    it('list draws bullets and right-aligned numbers', () => {
        expect(renderList(['a', 'b'], undefined, env).map(strip)).toEqual(['• a', '• b']);
        const items = Array.from({ length: 10 }, (_v, i) => `i${i}`);
        const lines = renderList(items, { ordered: true }, env).map(strip);
        expect(lines[0]).toBe(' 1. i0');
        expect(lines[9]).toBe('10. i9');
    });

    it('section, hint and error', () => {
        const section = renderSection('Title', env);
        expect(section.map(strip)).toEqual(['', 'Title']);
        expect(section[1]).toContain('\x1b[1m');
        expect(renderHint('text', env).map(strip)).toEqual(['→ text']);
        const error = renderError('Could not reach the server', { detail: 'connect ECONNREFUSED localhost:8047', hint: 'Try: server health local' }, env);
        expect(error.map(strip)).toEqual(['✕ Could not reach the server', '  connect ECONNREFUSED localhost:8047', '  → Try: server health local']);
        expect(error[0]).toContain('\x1b[31m✕');
        expect(renderError('x', { detail: ['a', 'b'] }, env).map(strip)).toEqual(['✕ x', '  a', '  b']);
    });

    it('writes no escape codes without colour', () => {
        const all = [
            ...renderKeyValue([['a', { text: 'b', status: 'success' }]], { title: 'T' }, plainEnv),
            ...renderTree(tree, { title: 'T' }, plainEnv),
            ...renderList(['a'], { title: 'T' }, plainEnv),
            ...renderSection('s', plainEnv),
            ...renderError('e', { detail: 'd', hint: 'h' }, plainEnv),
            ...renderHint('h', plainEnv),
        ];
        expect(all.some((l) => l.includes('\x1b'))).toBeFalse();
    });

    it('cuts a label that is wider than the line once its detail is gone', () => {
        const nodes = [{ label: 'root', children: [{ label: 'mid', children: [{ label: 'x'.repeat(60), detail: 'some detail' }] }] }];
        const lines = renderTree(nodes, undefined, { ...env, cols: 30 }).map(strip);
        expect(lines.every((l) => visibleLength(l) <= 30)).toBeTrue();
        expect(lines[2].endsWith('…')).toBeTrue();
        expect(lines[2]).not.toContain('some');
    });

    it('a long label without a detail does not push the details away', () => {
        const nodes = [{ label: 'a'.repeat(50) }, { label: 'b', detail: 'detail text' }];
        expect(renderTree(nodes, undefined, { ...env, cols: 40 }).map(strip)[1]).toBe('b  detail text');
    });

    it('key/value puts the value under its key when there is no room beside it', () => {
        const lines = renderKeyValue([['abcdefghij', 'one two three four']], undefined, { ...env, cols: 12 }).map(strip);
        expect(lines[0]).toBe('abcdefghij');
        expect(lines.slice(1).every((l) => l.startsWith('  ') && visibleLength(l) <= 12)).toBeTrue();
        expect(lines.length).toBeGreaterThan(2);
    });

    it('strips every escape sequence from caller strings without colour', () => {
        const link = '\x1b]8;;http://x\x07name\x1b]8;;\x07';
        const all = [
            ...renderKeyValue([[link, 'v']], { title: link }, plainEnv),
            ...renderTree([{ label: 'l', detail: link }], { title: link }, plainEnv),
            ...renderError(link, { detail: link, hint: link }, plainEnv),
            ...renderSection(link, plainEnv),
            ...renderHint(link, plainEnv),
            ...renderList([link], undefined, plainEnv),
        ].join('\n');
        expect(all).not.toContain('\x1b');
        expect(all).not.toContain(']8;;');
    });

    it('splits a line break in a value or an item and indents the rest', () => {
        const kv = renderKeyValue([['Key', 'one\ntwo']], undefined, env).map(strip);
        expect(kv).toEqual(['Key  one', '     two']);
        expect(renderList(['a\nb'], undefined, env).map(strip)).toEqual(['• a', '  b']);
    });

    const cap: ViewEnv = { cols: Infinity, color: false, captured: true, t: (_k, f) => f };

    it('captured: key/value lines, lists without bullets, section and hint for programs', () => {
        expect(renderKeyValue([['Size', '12'], ['Note', 'a\nb'], ['Empty', null]], { title: 'T' }, cap)).toEqual(['T', 'Size: 12', 'Note: a', 'b', 'Empty: ']);
        expect(renderList(['a', { text: 'b' }], { title: 'T', ordered: true }, cap)).toEqual(['T', 'a', 'b']);
        expect(renderSection('Title', cap)).toEqual(['Title']);
        expect(renderHint('advice', cap)).toEqual([]);
        expect(renderTree(tree, undefined, cap)).toEqual(['server', '├─ list              Linked servers', '├─ add <name> <url>  Link a server', '└─ health']);
        expect(renderError('bad', { detail: 'why' }, cap).map(strip)).toEqual(['✕ bad', '  why']);
    });
});
