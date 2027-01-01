import { visibleLength } from '@qodalis/cli-core';
import { ESCAPES, muted, ViewEnv } from './view-style';

export type TaskState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface TaskView {
    label: string;
    state: TaskState;
    note?: string;
    /** 0 to 1; a running task with a progress shows a bar. */
    progress?: number;
}

const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const BAR = 12;
const GAP = 2;

/** Text for one line: escape sequences, control characters and line breaks removed, in colour mode too. */
export const sanitize = (text: string): string => String(text).replace(ESCAPES, '').replace(/\s*[\r\n]+\s*/g, ' ').replace(/\t/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');

const paint = (on: number, text: string, env: ViewEnv) => (env.color ? `\x1b[${on}m${text}\x1b[39m` : text);

/** The leading characters of `text` that fit `width` cells, with an ellipsis when something was cut. */
export function fit(text: string, width: number): string {
    if (visibleLength(text) <= width) return text;
    if (width <= 1) return width === 1 ? '…' : '';
    let out = '';
    let used = 0;
    for (const ch of text) {
        const w = visibleLength(ch);
        if (used + w > width - 1) break;
        out += ch;
        used += w;
    }
    return out + '…';
}

const GLYPH: Record<string, [string, number]> = { done: ['✓', 32], failed: ['✕', 31] };

/** One line for a task; never wider than `env.cols`. */
export function taskLine(task: TaskView, frame: number, labelWidth: number, env: ViewEnv): string {
    const label = sanitize(task.label);
    const note = task.note === undefined ? '' : sanitize(task.note);
    const [glyph, color] = GLYPH[task.state] ?? (task.state === 'running' ? [FRAMES[Math.abs(frame) % FRAMES.length], 34] : [task.state === 'skipped' ? '–' : '○', 90]);
    const bar =
        task.state === 'running' && task.progress !== undefined
            ? (() => {
                  const value = Math.min(1, Math.max(0, task.progress || 0));
                  const filled = Math.round(value * BAR);
                  return `${'█'.repeat(filled)}${'░'.repeat(BAR - filled)} ${`${Math.round(value * 100)}%`.padStart(4)}`;
              })()
            : '';
    const tail = bar ? `${paint(34, bar, env)}${note ? '  ' : ''}` : '';
    const tailWidth = bar ? BAR + 1 + 4 + (note ? 2 : 0) : 0;
    const head = 2;
    const room = Math.max(0, env.cols - head);
    const shownLabel = fit(label, Math.min(labelWidth, room));
    const column = Math.min(labelWidth, room);
    const padded = shownLabel + ' '.repeat(Math.max(0, column - visibleLength(shownLabel)));
    const noteRoom = room - column - GAP - tailWidth;
    let line = `${paint(color, glyph, env)} `;
    if (!bar && !note) return line + shownLabel;
    line += padded + ' '.repeat(GAP) + tail;
    if (note && noteRoom > 0) line += muted(fit(note, noteRoom), env);
    return line.replace(/ +$/, '');
}

/** The live block: the title, the tasks, and "… and N more" when they do not fit `maxLines`. */
export function liveBlock(title: string | undefined, tasks: TaskView[], frame: number, maxLines: number, env: ViewEnv): string[] {
    const room = Math.max(1, maxLines - (title ? 1 : 0));
    const more = tasks.length > room ? tasks.length - (room - 1) : 0;
    const shown = more ? tasks.slice(0, room - 1) : tasks;
    const cap = Number.isFinite(env.cols) ? Math.floor(env.cols * 0.4) : Infinity;
    const width = Math.min(cap, shown.reduce((w, t) => Math.max(w, visibleLength(sanitize(t.label))), 0));
    const lines = shown.map((t) => taskLine(t, frame, width, env));
    if (more) lines.push(muted(env.t('cli.tasks.more', '… and {n} more').replace('{n}', String(more)), env));
    return title ? [titleLine(title, env), ...lines] : lines;
}

/** The title as one line that fits the terminal. */
export const titleLine = (title: string, env: ViewEnv): string => fit(sanitize(title), env.cols);
