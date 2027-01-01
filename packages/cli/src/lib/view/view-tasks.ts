import type { CliViewTask, CliViewTaskList, ICliExecutionContext } from '@qodalis/cli-core';
import { visibleLength } from '@qodalis/cli-core';
import type { ViewEnv } from './view-style';
import { liveBlock, taskLine, TaskState, TaskView } from './view-tasks-render';

/** The redraw interval, the spinner's frame time. */
const TICK = 80;

/** Below this many columns a list does not redraw: it writes one line per finished task. */
const NARROW = 30;

/** The writer methods that write output a person reads: while a list is live each goes above the block. */
const WRITES = [
    'write', 'writeln', 'writeSuccess', 'writeInfo', 'writeError', 'writeWarning', 'writeJson', 'writeObjectsAsTable', 'writeTable',
    'writeDivider', 'writeList', 'writeKeyValue', 'writeColumns', 'writeLink', 'writeImage', 'writeBox', 'writeIndented',
] as const;

/** The live list of each context (a second `tasks()` call joins it). */
const live = new WeakMap<object, CliViewTaskList>();

/** The terminal rows `lines` occupy at `cols` columns. */
const rowsOf = (lines: string[], cols: number): number => lines.reduce((n, line) => n + Math.max(1, Math.ceil(visibleLength(line) / cols)), 0);

const FINAL: TaskState[] = ['done', 'failed', 'skipped'];

/** `context.view.tasks(...)`: a block of tasks redrawn in place, or one line per finished task where a block cannot be drawn. */
export function taskList(context: ICliExecutionContext, env: ViewEnv, options?: { title?: string }): CliViewTaskList {
    const existing = live.get(context);
    if (existing) return existing;

    const term = context.terminal;
    const title = options?.title;
    const tasks: TaskView[] = [];
    const plainLines = env.captured || !term || !(term.cols >= NARROW);
    const cancelled = env.t('cli.tasks.cancelled', 'cancelled');

    let finished = false;
    let closing = false;
    let result: { succeeded: number; failed: number; skipped: number } | undefined;
    let frame = 0;
    let dirty = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    /** What the block drew last, so it can be erased even after a resize wrapped its lines. */
    let drawn: string[] = [];
    let drawnRows = 0;
    /** The block is taller than the screen: finished tasks go into the output once and the block holds the rest. */
    let overflow = false;
    const flushed = new Set<TaskView>();
    let depth = 0;
    let midLine = false;
    const undo: (() => void)[] = [];

    const out = (text: string) => term.write(text);
    const cols = () => (term.cols > 0 ? term.cols : 80);
    const erase = () => {
        if (!drawnRows) return '';
        const text = `\x1b[${drawnRows}A\x1b[0J`;
        drawn = [];
        drawnRows = 0;
        return text;
    };
    const finalLine = (task: TaskView, e: ViewEnv) => taskLine(task, 0, visibleLength(task.label), e);

    /** Erases the block, writes what goes above it once, then the block itself, in one write. */
    const paint = (final: boolean) => {
        if (plainLines || (finished && !final)) return;
        dirty = false;
        const e: ViewEnv = { ...env, cols: cols() };
        const room = Math.max(1, (term.rows > 0 ? term.rows : 24) - 2);
        let text = erase();
        if (!overflow && tasks.length + (title ? 1 : 0) > room) {
            overflow = true;
            if (title) text += `${title}\r\n`;
        }
        if (overflow) {
            for (const task of tasks) {
                if (FINAL.includes(task.state) && !flushed.has(task)) {
                    flushed.add(task);
                    text += `${finalLine(task, e)}\r\n`;
                }
            }
        }
        const rest = overflow ? tasks.filter((t) => !flushed.has(t)) : tasks;
        const shown = overflow ? [...rest.filter((t) => t.state === 'running'), ...rest.filter((t) => t.state !== 'running')] : rest;
        const lines = final && overflow ? [] : liveBlock(overflow ? undefined : title, shown, final ? 0 : frame, room, e);
        if (lines.length) text += `${lines.join('\r\n')}\r\n`;
        drawn = lines;
        drawnRows = final ? 0 : rowsOf(lines, cols());
        if (text) out(text);
    };

    const touch = () => {
        dirty = true;
        if (!midLine && !closing) paint(false);
    };

    /** The block goes away before output and comes back after it. */
    const around = (name: string, original: (...a: any[]) => unknown, writer: any) => (...args: any[]) => {
        if (finished) return original.apply(writer, args);
        if (depth++ === 0 && drawnRows) out(erase());
        try {
            return original.apply(writer, args);
        } finally {
            if (--depth === 0) {
                if (name === 'write') midLine = !/\n$/.test(String(args[0] ?? ''));
                else midLine = false;
                if (!midLine && !finished) paint(false);
            }
        }
    };

    const setState = (task: TaskView, state: TaskState, note?: string, keepNote = false) => {
        if (finished || FINAL.includes(task.state)) return;
        task.state = state;
        if (!keepNote || note !== undefined) task.note = note;
        if (state !== 'running') task.progress = undefined;
        if (FINAL.includes(state) && plainLines) context.writer.writeln(finalLine(task, env));
        else touch();
    };

    const counts = () => ({
        succeeded: tasks.filter((t) => t.state === 'done').length,
        failed: tasks.filter((t) => t.state === 'failed').length,
        skipped: tasks.filter((t) => t.state === 'skipped').length,
    });

    const finish = (aborted: boolean) => {
        if (finished) return;
        closing = true;
        if (aborted) {
            for (const task of [...tasks]) {
                if (task.state === 'running') setState(task, 'failed', cancelled);
                else if (task.state === 'pending') tasks.splice(tasks.indexOf(task), 1);
            }
        }
        for (const task of tasks) if (!FINAL.includes(task.state)) setState(task, 'skipped');
        if (timer) clearInterval(timer);
        undo.splice(0).reverse().forEach((fn) => fn());
        if (midLine) out('\r\n');
        midLine = false;
        paint(true);
        finished = true;
        live.delete(context);
        result = counts();
    };

    const list: CliViewTaskList = {
        add(label: string): CliViewTask {
            const task: TaskView = { label: String(label), state: 'pending' };
            if (!finished) {
                tasks.push(task);
                touch();
            }
            return {
                start: (note) => setState(task, 'running', note, true),
                progress: (value, note) => {
                    if (finished || FINAL.includes(task.state)) return;
                    task.state = 'running';
                    task.progress = Number.isFinite(value) ? value : 0;
                    if (note !== undefined) task.note = note;
                    dirty = true;
                },
                succeed: (note) => setState(task, 'done', note),
                fail: (note) => setState(task, 'failed', note),
                skip: (note) => setState(task, 'skipped', note),
            };
        },
        done: () => {
            finish(false);
            return Promise.resolve(result ?? counts());
        },
    };
    live.set(context, list);
    if (title && plainLines) context.writer.writeln(title);

    // Ctrl+C: running tasks fail as cancelled, pending ones go
    const abort = () => finish(true);
    const sub = context.onAbort?.subscribe(abort);
    context.signal?.addEventListener('abort', abort, { once: true });
    undo.push(() => (sub?.unsubscribe(), context.signal?.removeEventListener('abort', abort)));

    // The command ends without `done()`: the block is final and input works again
    const process = context.process as any;
    if (process) {
        for (const name of ['end', 'exit'] as const) {
            const original = process[name];
            if (typeof original !== 'function') continue;
            const own = Object.prototype.hasOwnProperty.call(process, name);
            // A silent exit only sets the exit code: the command goes on
            process[name] = (...args: any[]) => (!(name === 'exit' && args[1]?.silent) && finish(false), original.apply(process, args));
            undo.push(() => (own ? (process[name] = original) : delete process[name]));
        }
    }

    if (!plainLines) {
        // Normal output goes above the block
        const writer = context.writer as any;
        for (const name of WRITES) {
            const original = writer?.[name];
            if (typeof original !== 'function') continue;
            const own = Object.prototype.hasOwnProperty.call(writer, name);
            writer[name] = around(name, original, writer);
            undo.push(() => (own ? (writer[name] = original) : delete writer[name]));
        }
        // Input is ignored while the block is live, as while the progress bar shows
        const bar = context.progressBar as any;
        if (bar && typeof bar === 'object') {
            const own = Object.getOwnPropertyDescriptor(bar, 'isRunning');
            let value = !!bar.isRunning;
            Object.defineProperty(bar, 'isRunning', { configurable: true, enumerable: true, get: () => value || !finished, set: (v) => (value = v) });
            undo.push(() => (own ? Object.defineProperty(bar, 'isRunning', { ...own, value, writable: true }) : delete bar.isRunning));
        }
        const resize = term.onResize?.(() => {
            // The terminal reflowed the block: count its rows at the new width, erase, draw again
            drawnRows = rowsOf(drawn, cols());
            paint(false);
        });
        undo.push(() => resize?.dispose());
        timer = setInterval(() => {
            frame++;
            if (!midLine && (dirty || tasks.some((t) => t.state === 'running'))) paint(false);
        }, TICK);
        paint(false);
    }
    return list;
}
