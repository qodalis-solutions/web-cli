import { LS_SPEC, ADD_SPEC, EDIT_SPEC, boardLines } from '../lib/server/commands';
import { parseLine, signed, splitList } from '../lib/server/line';
import { STATUSES, taskView } from './helpers';

describe('server mode line', () => {
    it('reads repeated, comma-separated and signed list values', () => {
        const add = parseLine(['Fix', 'it', '-l', 'bug', '-l', 'ui,ux', '-a', '@ann', '--due=fri', '--json'], ADD_SPEC);
        expect(add.positionals).toEqual(['Fix', 'it']);
        expect(splitList(add.lists['label'])).toEqual(['bug', 'ui', 'ux']);
        expect(add.values['due']).toBe('fri');
        expect(add.bools.has('json')).toBe(true);

        const edit = parseLine(['DEMO-1', 'New', 'title', '-l', '+ui', '-bug', '-a', '+@ann', '-@bob'], EDIT_SPEC);
        expect(edit.positionals).toEqual(['DEMO-1', 'New', 'title']);
        expect(signed(edit.lists['label'])).toEqual({ add: ['ui'], remove: ['bug'] });
        expect(signed(edit.lists['assignee'], true)).toEqual({ add: ['ann'], remove: ['bob'] });
    });

    it('collects unknown options by name, and keeps a dash word as part of a title', () => {
        const line = parseLine(['x', '--asignee', 'ann', '--oops=1', '-x'], ADD_SPEC);
        expect(line.unknown).toEqual(['--asignee', '--oops']);
        expect(line.positionals).toContain('-x');
        expect(parseLine(['--', '--not-a-flag'], LS_SPEC).positionals).toEqual(['--not-a-flag']);
    });
});

describe('board layout', () => {
    const context = (cols: number) => ({ terminal: { cols }, writer: { wrapInColor: (t: string) => t } }) as any;
    const board = {
        project: { id: 'p', key: 'DEMO', name: 'Demo', archived: false },
        statuses: STATUSES.slice(0, 3).map((st, i) => ({ ...st, total: i === 0 ? 60 : i === 1 ? 0 : 1, items: i === 1 ? [] : [taskView(`DEMO-${i + 1}`)] })),
    } as any;

    it('puts the columns side by side when the terminal is wide, with their counts', () => {
        const lines = boardLines(context(120), board);
        expect(lines[0]).toContain('Backlog (60)');
        expect(lines[0]).toContain('To do (0)');
        expect(lines[0]).toContain('In progress (1)');
        expect(lines[2]).toContain('DEMO-1 Task DEMO-1');
        expect(lines[2]).toContain('DEMO-3 Task DEMO-3');
        expect(lines.at(-1)).toContain('+59 more');
        // one row per task line, not one per column
        expect(lines.length).toBe(4);
    });

    it('stacks them when each column would be too narrow', () => {
        const lines = boardLines(context(50), board);
        expect(lines).toEqual(['Backlog (60)', '  DEMO-1 Task DEMO-1', '  +59 more', 'To do (0)', '  -', 'In progress (1)', '  DEMO-3 Task DEMO-3']);
    });
});
