import { stripAnsi as strip, visibleLength } from '@qodalis/cli-core';
import { liveBlock, taskLine } from '../lib/view/view-tasks-render';
import type { ViewEnv } from '../lib/view/view-style';

const env80: ViewEnv = { cols: 80, color: true, captured: false, t: (_k, f) => f };

describe('task list rendering', () => {
    it('draws a done task with its note in green', () => {
        const line = taskLine({ label: 'cli-guid', state: 'done', note: '3.7.0' }, 0, 10, env80);
        expect(strip(line)).toBe('✓ cli-guid    3.7.0');
        expect(line).toContain('\x1b[32m✓');
    });

    it('draws failed, skipped and pending tasks', () => {
        expect(taskLine({ label: 'a', state: 'failed', note: 'x' }, 0, 1, env80)).toContain('\x1b[31m✕');
        const skipped = taskLine({ label: 'a', state: 'skipped' }, 0, 1, env80);
        expect(strip(skipped)).toBe('– a');
        expect(skipped).toContain('\x1b[90m–');
        expect(strip(taskLine({ label: 'cli-users', state: 'pending' }, 0, 9, env80))).toBe('○ cli-users');
    });

    it('draws a spinner frame for a running task', () => {
        const t = { label: 'x', state: 'running' as const };
        expect(strip(taskLine(t, 0, 1, env80)).startsWith('⠋')).toBeTrue();
        expect(strip(taskLine(t, 1, 1, env80)).startsWith('⠙')).toBeTrue();
        expect(taskLine(t, 0, 1, env80)).toContain('\x1b[34m⠋');
    });

    it('draws a bar of 12 cells and a right-aligned percentage', () => {
        const t = (progress: number) => strip(taskLine({ label: 'cli-files', state: 'running', progress }, 0, 9, env80));
        expect(t(0.62)).toBe('⠋ cli-files  ███████░░░░░  62%');
        expect(t(1.4)).toBe('⠋ cli-files  ████████████ 100%');
        expect(t(-1)).toBe('⠋ cli-files  ░░░░░░░░░░░░   0%');
    });

    it('cuts a long note to the width with an ellipsis', () => {
        const line = strip(taskLine({ label: 'x', state: 'done', note: 'n'.repeat(200) }, 0, 1, { ...env80, cols: 40 }));
        expect(visibleLength(line)).toBeLessThanOrEqual(40);
        expect(line.endsWith('…')).toBeTrue();
    });

    it('draws the title then the tasks padded to one label width', () => {
        const tasks = [
            { label: 'cli-guid', state: 'done' as const, note: '3.7.0' },
            { label: 'cli-files', state: 'running' as const, note: 'fetching' },
            { label: 'cli-users', state: 'pending' as const },
        ];
        const lines = liveBlock('Installing 3 packages', tasks, 0, 22, env80).map(strip);
        expect(lines).toEqual(['Installing 3 packages', '✓ cli-guid   3.7.0', '⠋ cli-files  fetching', '○ cli-users']);
    });

    it('summarises pending tasks that do not fit', () => {
        const tasks = Array.from({ length: 30 }, (_v, i) => ({ label: `t${i}`, state: 'pending' as const }));
        const lines = liveBlock(undefined, tasks, 0, 10, env80).map(strip);
        expect(lines.length).toBe(10);
        expect(lines[9]).toBe('… and 21 more');
        expect(lines[8]).toBe('○ t8');
    });

    it('has no escape codes without colour', () => {
        const lines = liveBlock('T', [{ label: 'a', state: 'done', note: 'n' }, { label: 'b', state: 'running', progress: 0.5 }], 0, 22, { ...env80, color: false });
        expect(lines.join('\n')).not.toContain('\x1b');
    });

    it('cleans labels, notes and the title of control characters and line breaks in colour mode (F7)', () => {
        const line = taskLine({ label: 'a\x1b[2Jb\r\nc', state: 'done', note: 'n\x07o\nte' }, 0, 5, env80);
        expect(strip(line)).toBe('✓ ab c   no te');
        expect(line).not.toContain('\x1b[2J');
        const [title] = liveBlock('T\nitle \x1b[31m' + 'x'.repeat(100), [], 0, 22, { ...env80, cols: 20 });
        expect(title).toBe('T itle xxxxxxxxxxxx…'.slice(0, 20));
        expect(visibleLength(title)).toBeLessThanOrEqual(20);
    });
});
