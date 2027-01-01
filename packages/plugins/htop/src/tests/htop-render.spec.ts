import { stripAnsi, visibleLength } from '@qodalis/cli-core';
import {
    HtopRow,
    HtopState,
    bodyHeight,
    formatDuration,
    renderScreen,
    visibleRows,
} from '../lib/htop-render';

const NOW = new Date(2027, 0, 1, 18, 59, 22).getTime();
const at = (h: number, m: number, s: number) => new Date(2027, 0, 1, h, m, s).getTime();

const row = (o: Partial<HtopRow> & { pid: number; name: string }): HtopRow => ({
    type: 'daemon',
    status: 'running',
    mode: 'main',
    source: 'service',
    startedAt: NOW - 77_000,
    ...o,
});

const sample = (): HtopRow[] => [
    row({ pid: 6, name: 'ticker', mode: 'worker', description: 'Counts in a worker', startedAt: at(18, 58, 11), lastLog: { time: at(18, 59, 21), level: 'info', message: 'tick 77' } }),
    row({ pid: 5, name: 'heartbeat', description: 'Logs a heartbeat every 10s' }),
    row({ pid: 10, name: 'services logs heartbeat', type: 'command', status: 'failed', source: 'process', startedAt: NOW - 100, endedAt: NOW, command: 'services logs heartbeat --limit 4', exitCode: -1 }),
    row({ pid: 9, name: 'services info heartbeat', type: 'command', status: 'done', source: 'process', startedAt: NOW - 100, endedAt: NOW, command: 'services info heartbeat', exitCode: 0 }),
    row({ pid: 7, name: 'old-sync', status: 'stopped', startedAt: NOW - 5000, endedAt: NOW - 1000 }),
];

/** Names that are two cells wide per character: CJK and emoji. */
const wideRows = (): HtopRow[] => [
    row({ pid: 20, name: '日本語のサービス名前' }),
    row({ pid: 21, name: '🚀 launch pad 🚀', type: 'job' }),
];

const state = (o: Partial<HtopState> = {}): HtopState => ({
    rows: sample(),
    selected: 0,
    filter: '',
    sort: 'status',
    showAll: true,
    now: NOW,
    uptimeMs: 77_000,
    ...o,
});

const plain = (lines: string[]) => lines.map(stripAnsi);
const SGR = /\x1b\[([0-9;]*)m/g;

describe('htop renderer', () => {
    it('draws exactly `rows` lines, none wider than `cols`', () => {
        for (const [cols, rows] of [[80, 24], [60, 15], [40, 10], [20, 6], [120, 40]]) {
            const lines = renderScreen(state(), { cols, rows });
            expect(lines.length).withContext(`${cols}x${rows}`).toBe(rows);
            for (const line of plain(lines)) {
                expect(visibleLength(line)).withContext(`${cols}x${rows}: ${line}`).toBeLessThanOrEqual(cols);
            }
            const wide = renderScreen(state({ rows: [...sample(), ...wideRows()] }), { cols, rows });
            expect(wide.length).toBe(rows);
            for (const line of plain(wide)) {
                expect(visibleLength(line)).withContext(`wide ${cols}x${rows}: ${line}`).toBeLessThanOrEqual(cols);
            }
        }
    });

    it('uses only SGR 0, 1, 2, 7, 30-37 and 90-97', () => {
        const allowed = new Set(['0', '1', '2', '7', '30', '31', '32', '33', '34', '35', '36', '37', '90', '91', '92', '93', '94', '95', '96', '97']);
        const screens = [
            renderScreen(state({ memory: { usedMb: 41, limitMb: 512 } }), { cols: 80, rows: 24 }),
            renderScreen(state({ message: { text: 'boom', error: true, until: NOW + 1000 } }), { cols: 80, rows: 24 }),
            renderScreen(state({ editingFilter: true, filter: 'tick' }), { cols: 80, rows: 24 }),
            renderScreen(state({ logs: { name: 'ticker', entries: [{ time: NOW, level: 'warn', message: 'slow' }, { time: NOW, level: 'error', message: 'bad' }] } }), { cols: 80, rows: 24 }),
        ];
        for (const text of screens.flat().join('\n').matchAll(SGR)) {
            for (const code of text[1].split(';')) {
                expect(allowed.has(code)).withContext(`SGR ${text[1]}`).toBeTrue();
            }
        }
    });

    describe('80 x 24', () => {
        const lines = () => plain(renderScreen(state({ memory: { usedMb: 41, limitMb: 512 } }), { cols: 80, rows: 24 }));

        it('matches the golden screen', () => {
            const expected = [
                ' htop   ◐ 2 running   ✓ 1 done   ✕ 1 failed   ○ 1 stopped              up 1m 17s',
                ' Running [████████░░░░░░░░░░░░] 2/5   Memory [██░░░░░░░░░░░░░░░░░░] 41/512 MB',
                '─'.repeat(80),
                '  PID  Name                             Type     Status       Mode        Time',
                '▌   6  ticker                           daemon   ◐ running    worker    1m 11s',
                '    5  heartbeat                        daemon   ◐ running    main      1m 17s',
                '   10  services logs heartbeat          command  ✕ failed     main        0.1s',
                '    9  services info heartbeat          command  ✓ done       main        0.1s',
                '    7  old-sync                         daemon   ○ stopped    main          4s',
            ];
            const out = lines();
            expected.forEach((line, i) => expect(out[i]).withContext(`line ${i + 1}`).toBe(line));
            // blank body rows, then the bottom block
            expect(out[9]).toBe('');
            expect(out[21]).toBe('─'.repeat(80));
            expect(out[22]).toBe(' ticker · Counts in a worker · started 18:58:11 · last log: tick 77');
            // two spaces between the items do not fit 80 columns, one does (and every item stays)
            expect(out[23]).toBe(' k Kill t Stop s Start r Restart l Logs / Filter o Sort: status a All q Quit');
        });

        it('orders running first, then by PID descending, in the default sort', () => {
            expect(visibleRows(state()).map((r) => r.pid)).toEqual([6, 5, 10, 9, 7]);
        });
    });

    it('draws the selected row with a blue bar, bold, and inverse video on the name cell only', () => {
        const line = renderScreen(state({ selected: 1 }), { cols: 80, rows: 24 })[5];
        expect(line.startsWith('\x1b[34m▌')).toBeTrue();
        expect(line).toContain('\x1b[1m');
        const inverse = [...line.matchAll(/\x1b\[7m(.*?)\x1b\[0m/g)].map((m) => stripAnsi(m[1]).trim());
        expect(inverse).toEqual(['heartbeat']);
        // an unselected row starts with a space and has no inverse
        const other = renderScreen(state({ selected: 1 }), { cols: 80, rows: 24 })[4];
        expect(stripAnsi(other).startsWith(' ')).toBeTrue();
        expect(other).not.toContain('\x1b[7m');
    });

    it('colours the status glyphs: running blue, done green, failed red, stopped muted', () => {
        const lines = renderScreen(state({ selected: 99 }), { cols: 80, rows: 24 });
        const find = (word: string) => lines.find((l) => stripAnsi(l).includes(word))!;
        expect(find('running')).toContain('\x1b[34m◐');
        expect(find(' done')).toContain('\x1b[32m✓');
        expect(find('failed')).toContain('\x1b[31m✕');
        expect(find('stopped')).toContain('\x1b[90m○');
    });

    it('truncates long names with an ellipsis', () => {
        const long = 'a-very-long-service-name-that-does-not-fit-into-the-name-column-at-all';
        const out = plain(renderScreen(state({ rows: [row({ pid: 1, name: long })] }), { cols: 60, rows: 15 }));
        const line = out.find((l) => l.includes('a-very-long'))!;
        expect(line).toContain('…');
        expect([...line].length).toBeLessThanOrEqual(60);
    });

    describe('60 x 15', () => {
        it('has 10-cell bars, and nothing overlaps', () => {
            const out = plain(renderScreen(state({ memory: { usedMb: 41, limitMb: 512 } }), { cols: 60, rows: 15 }));
            expect(out[1]).toMatch(/Running\s+\[[█░]{10}\]\s+2\/5/);
            expect(out[1]).toMatch(/Memory\s+\[[█░]{10}\]\s+41\/512 MB/);
            expect(out[14]).toContain('q Quit');
            expect(bodyHeight(15)).toBe(8);
        });
    });

    it('drops the memory meter under 50 columns and when there is no performance.memory', () => {
        const narrow = plain(renderScreen(state({ memory: { usedMb: 41, limitMb: 512 } }), { cols: 48, rows: 15 }));
        expect(narrow[1]).not.toContain('Memory');
        expect(narrow[1]).toContain('Running');
        const none = plain(renderScreen(state(), { cols: 80, rows: 24 }));
        expect(none[1]).not.toContain('Memory');
    });

    describe('footer', () => {
        it('drops items from the right but keeps q Quit', () => {
            const widths = [80, 60, 40, 30, 22];
            for (const cols of widths) {
                const footer = plain(renderScreen(state(), { cols, rows: 15 }))[14];
                expect(footer).withContext(`${cols}`).toContain('q Quit');
                expect([...footer].length).toBeLessThanOrEqual(cols);
            }
            const mid = plain(renderScreen(state(), { cols: 40, rows: 15 }))[14];
            expect(mid).toContain('k Kill');
            expect(mid).not.toContain('Filter');
            expect(mid.indexOf('k Kill')).toBeLessThan(mid.indexOf('q Quit'));
        });

        it('shows the key in inverse video', () => {
            const footer = renderScreen(state(), { cols: 80, rows: 24 })[23];
            expect(footer).toContain('\x1b[7mk\x1b[0m Kill');
        });

        it('dims the keys that do not apply to the selected row', () => {
            const dimmed = (footer: string, label: string) => footer.includes(`\x1b[2m ${label}\x1b[0m`);
            // selected: the failed command: no Kill, no Stop, no Start, no Restart, no Logs
            const command = renderScreen(state({ selected: 2 }), { cols: 120, rows: 24 })[23];
            for (const label of ['Kill', 'Stop', 'Start', 'Restart', 'Logs']) expect(dimmed(command, label)).withContext(label).toBeTrue();
            for (const label of ['Filter', 'Quit']) expect(dimmed(command, label)).withContext(label).toBeFalse();
            // a stopped service: Start applies, Stop and Kill do not
            const stopped = renderScreen(state({ selected: 4 }), { cols: 120, rows: 24 })[23];
            expect(dimmed(stopped, 'Start')).toBeFalse();
            expect(dimmed(stopped, 'Stop')).toBeTrue();
            expect(dimmed(stopped, 'Kill')).toBeTrue();
            expect(dimmed(stopped, 'Restart')).toBeFalse();
        });

        it('shows the sort field and the all / running toggle', () => {
            expect(plain(renderScreen(state({ sort: 'time', showAll: false }), { cols: 100, rows: 24 }))[23]).toContain('o Sort: time  a Running');
        });
    });

    describe('details line', () => {
        it('describes a service with its description, start time and last log', () => {
            expect(plain(renderScreen(state(), { cols: 100, rows: 24 }))[22]).toBe(' ticker · Counts in a worker · started 18:58:11 · last log: tick 77');
        });

        it('describes a command with its command line and exit code', () => {
            expect(plain(renderScreen(state({ selected: 2 }), { cols: 100, rows: 24 }))[22]).toBe(' services logs heartbeat · services logs heartbeat --limit 4 · exit -1');
        });

        it('truncates with an ellipsis', () => {
            const line = plain(renderScreen(state({ selected: 2 }), { cols: 40, rows: 24 }))[22];
            expect(line).toContain('…');
            expect([...line].length).toBeLessThanOrEqual(40);
        });

        it('shows an action result for a while, errors in red, then the details return', () => {
            const ok = renderScreen(state({ message: { text: 'Killed 6 (ticker)', until: NOW + 3000 } }), { cols: 100, rows: 24 })[22];
            expect(stripAnsi(ok)).toContain('Killed 6 (ticker)');
            const err = renderScreen(state({ message: { text: 'Start failed', error: true, until: NOW + 3000 } }), { cols: 100, rows: 24 })[22];
            expect(err).toContain('\x1b[31m');
            const gone = renderScreen(state({ message: { text: 'Killed 6 (ticker)', until: NOW - 1 } }), { cols: 100, rows: 24 })[22];
            expect(stripAnsi(gone)).toContain('Counts in a worker');
        });
    });

    describe('filter, sort and all/running', () => {
        it('filters by name and shows it in the title', () => {
            const s = state({ filter: 'heart' });
            expect(visibleRows(s).map((r) => r.name)).toEqual(['heartbeat', 'services logs heartbeat', 'services info heartbeat']);
            expect(plain(renderScreen(s, { cols: 80, rows: 24 }))[0]).toContain('filter: heart');
        });

        it('opens a one-line filter input at the footer', () => {
            const footer = plain(renderScreen(state({ editingFilter: true, filter: 'tic' }), { cols: 80, rows: 24 }))[23];
            expect(footer).toContain('/ tic');
            expect(footer).toContain('Enter');
            expect(footer).toContain('Esc');
        });

        it('sorts by status, pid, name and time', () => {
            const order = (sort: HtopState['sort']) => visibleRows(state({ sort })).map((r) => r.pid);
            expect(order('status')).toEqual([6, 5, 10, 9, 7]);
            expect(order('pid')).toEqual([5, 6, 7, 9, 10]);
            expect(order('name')).toEqual([5, 7, 9, 10, 6]);
            // longest running first: ticker and heartbeat 77 s and 11 s..., then old-sync 4 s, commands 0.1 s
            expect(order('time').slice(0, 2).sort()).toEqual([5, 6]);
            expect(order('time').slice(-2).sort()).toEqual([10, 9]);
        });

        it('shows only running rows when showAll is off', () => {
            expect(visibleRows(state({ showAll: false })).map((r) => r.pid)).toEqual([6, 5]);
        });
    });

    describe('scrolling', () => {
        const many = Array.from({ length: 40 }, (_, i) => row({ pid: i + 1, name: `svc${i + 1}` }));

        it('keeps the selected row visible', () => {
            const out = plain(renderScreen(state({ rows: many, selected: 30, sort: 'pid' }), { cols: 80, rows: 15 }));
            expect(out.some((l) => l.includes('svc31'))).toBeTrue();
            expect(out.filter((l) => l.startsWith('▌')).length).toBe(1);
        });
    });

    describe('logs overlay', () => {
        const logs = { name: 'ticker', entries: [
            { time: at(18, 59, 1), level: 'info', message: 'tick 1' },
            { time: at(18, 59, 11), level: 'warn', message: 'slow tick (120 ms)' },
            { time: at(18, 59, 21), level: 'error', message: 'could not reach the server' },
        ] };

        it('has the title Logs · name, the entries and a way back', () => {
            const out = plain(renderScreen(state({ logs }), { cols: 80, rows: 24 }));
            expect(out[0]).toContain('Logs · ticker');
            expect(out.join('\n')).toContain('18:59:11  warn   slow tick (120 ms)');
            expect(out.join('\n')).toContain('18:59:21  error  could not reach the server');
            expect(out[23]).toContain('q Back');
        });

        it('colours the level and mutes the time', () => {
            const lines = renderScreen(state({ logs }), { cols: 80, rows: 24 });
            const warn = lines.find((l) => l.includes('slow tick'))!;
            expect(warn).toContain('\x1b[90m18:59:11');
            expect(warn).toContain('\x1b[33mwarn');
            expect(lines.find((l) => l.includes('could not reach'))).toContain('\x1b[31merror');
        });

        it('says when the log is empty', () => {
            const out = plain(renderScreen(state({ logs: { name: 'ticker', entries: [] } }), { cols: 80, rows: 24 }));
            expect(out.join('\n')).toContain('No log entries');
        });
    });

    describe('small terminals', () => {
        it('under 20 columns or 6 rows draws one line and nothing else', () => {
            for (const [cols, rows] of [[18, 5], [19, 24], [80, 5]]) {
                const out = plain(renderScreen(state(), { cols, rows }));
                expect(out.length).toBe(rows);
                expect(out[0].length).toBeGreaterThan(0);
                expect(out.slice(1).every((l) => l === '')).toBeTrue();
                expect([...out[0]].length).toBeLessThanOrEqual(cols);
            }
            expect(plain(renderScreen(state(), { cols: 40, rows: 5 }))[0]).toBe('htop needs a larger terminal');
        });
    });

    describe('ascii', () => {
        it('uses * + x o for the glyphs, # and - for bars and > for the selection', () => {
            const lines = plain(renderScreen(state({ memory: { usedMb: 41, limitMb: 512 } }), { cols: 80, rows: 24, ascii: true }));
            const text = lines.join('\n');
            expect(text).not.toMatch(/[◐✓✕○▌█░─·]/);
            expect(lines[1]).toContain('[########------------]');
            expect(lines[4].startsWith('>')).toBeTrue();
            expect(text).toContain('* running');
            expect(text).toContain('+ done');
            expect(text).toContain('x failed');
            expect(text).toContain('o stopped');
        });
    });

    describe('formatDuration', () => {
        it('uses 0.4s, 17s, 1m 17s and 2h 05m', () => {
            expect(formatDuration(400)).toBe('0.4s');
            expect(formatDuration(17_000)).toBe('17s');
            expect(formatDuration(77_000)).toBe('1m 17s');
            expect(formatDuration(2 * 3600_000 + 5 * 60_000)).toBe('2h 05m');
        });
    });

    describe('review fixes', () => {
        it('C2: the details line of a failed command shows the exit code', () => {
            const out = plain(renderScreen(state({ selected: 2 }), { cols: 120, rows: 24 }));
            expect(out[22]).toContain('exit -1');
        });

        it('C4: the Name column gets the room at 76, 64 and 50 columns', () => {
            const long = row({ pid: 30, name: 'server-health:dotnet' });
            const at = (cols: number) => plain(renderScreen(state({ rows: [long], memory: undefined }), { cols, rows: 15 }));
            expect(at(76).join('\n')).toContain('server-health:dotnet');
            expect(at(76)[3]).toContain('Mode');
            expect(at(64)[3]).not.toContain('Mode');
            expect(at(64)[3]).toContain('Type');
            expect(at(64).join('\n')).toContain('server-health:dotnet');
            expect(at(50)[3]).not.toContain('Type');
            expect(at(50)[3]).toContain('Status');
            expect(at(50)[3]).toContain('Time');
            expect(at(50).join('\n')).toContain('server-health:dotnet');
        });

        it('C5: on a very wide terminal Name stops at 48 cells and the rule spans the width', () => {
            const out = plain(renderScreen(state(), { cols: 200, rows: 24 }));
            expect(out[3].indexOf('Type')).toBeLessThanOrEqual(1 + 4 + 2 + 48 + 2);
            expect(out[2]).toBe('─'.repeat(200));
        });

        it('C7: wide characters are cut and padded by cells', () => {
            const out = plain(renderScreen(state({ rows: [row({ pid: 20, name: '日本語のサービス名前とても長い名前です' })], selected: 99 }), { cols: 60, rows: 15 }));
            const line = out.find((l) => l.includes('日本'))!;
            expect(line).toContain('…');
            expect(visibleLength(line)).toBeLessThanOrEqual(60);
            expect(line).toContain('daemon');
            expect(line).toContain('running');
        });

        it('C8: control characters in texts are replaced, no escape sequence reaches the terminal', () => {
            const evil = row({
                pid: 40,
                name: 'bad\x1b[2Jname',
                description: 'desc \x1b[2J with\nnewline',
                lastLog: { time: NOW, level: 'error', message: 'line one\nline two\x1b[31m' },
            });
            const lines = renderScreen(state({ rows: [evil] }), { cols: 100, rows: 24 });
            expect(lines.length).toBe(24);
            const allowed = /\x1b\[(0|1|2|7|3[0-7]|9[0-7])m/g;
            for (const line of lines) {
                expect(line).not.toMatch(/[\n\r]/);
                expect(line.replace(allowed, '')).not.toContain('\x1b');
            }
            const logs = renderScreen(state({ logs: { name: 'x', entries: [{ time: NOW, level: 'info', message: 'trace\n  at foo\x1b[2J' }] } }), { cols: 80, rows: 12 });
            expect(logs.length).toBe(12);
            for (const line of logs) {
                expect(line).not.toMatch(/[\n\r]/);
                expect(line.replace(allowed, '')).not.toContain('\x1b');
            }
        });

        it('C9: the window stays while the selection moves inside it', () => {
            const many = Array.from({ length: 40 }, (_, i) => row({ pid: i + 1, name: `svc${i + 1}` }));
            const frame = (selected: number, scroll: number) =>
                plain(renderScreen(state({ rows: many, selected, scroll, sort: 'pid' }), { cols: 80, rows: 17 }));
            const a = frame(17, 11);
            const b = frame(14, 11);
            // same window (first body line is svc12), the highlight moved up
            expect(a[4]).toContain('svc12');
            expect(b[4]).toContain('svc12');
            expect(a.findIndex((l) => l.startsWith('▌'))).toBe(4 + 6);
            expect(b.findIndex((l) => l.startsWith('▌'))).toBe(4 + 3);
        });

        it('C11: the selected row is bold in every cell', () => {
            const line = renderScreen(state({ selected: 0 }), { cols: 80, rows: 24 })[4];
            const cells = ['ticker', 'daemon', 'running', 'worker'];
            for (const cell of cells) {
                const at = line.indexOf(cell);
                expect(at).toBeGreaterThan(0);
                // the last SGR before the cell must not be a reset
                const before = [...line.slice(0, at).matchAll(/\x1b\[([0-9;]*)m/g)].pop()![1];
                expect(before).not.toBe('0');
            }
        });

        it('C13: the filter caret is written as _ and a long filter is cut from the left', () => {
            const footer = plain(renderScreen(state({ editingFilter: true, filter: 'abc' }), { cols: 80, rows: 24 }))[23];
            expect(footer).toContain('/ abc_');
            expect(footer).not.toContain('█');
            const long = 'x'.repeat(100) + 'end';
            const cut = plain(renderScreen(state({ editingFilter: true, filter: long }), { cols: 40, rows: 24 }))[23];
            expect(cut).toContain('end_');
            expect(visibleLength(cut)).toBeLessThanOrEqual(40);
        });
    });
});
