import type { CliViewTask, CliViewTaskList, ICliExecutionContext } from '@qodalis/cli-core';
import { stripAnsi, visibleLength } from '@qodalis/cli-core';
import type { ViewEnv } from './view-style';
import { liveBlock, taskLine, TaskState, TaskView, titleLine } from './view-tasks-render';

/** The redraw interval, the spinner's frame time. */
const TICK = 80;

/** How long a pending `writeImage` keeps the block away: the image download's 15 s and a second (replaceable for specs). */
export const timing = { hold: 16000 };

/** Below this many columns a list does not redraw: it writes one line per finished task. */
const NARROW = 30;

/** The writer methods that write output a person reads: while a list is live each goes above the block. */
const WRITES = [
    'write', 'writeln', 'writeSuccess', 'writeInfo', 'writeError', 'writeErrorBlock', 'writeWarning', 'writeJson', 'writeObjectsAsTable', 'writeTable',
    'writeDivider', 'writeList', 'writeKeyValue', 'writeColumns', 'writeLink', 'writeImage', 'writeBox', 'writeIndented',
] as const;

/** The live list of each context (a second `tasks()` call joins it). */
const live = new WeakMap<object, CliViewTaskList>();

/** The terminals that show a live block: one block per terminal, a later list writes lines. */
const blocks = new WeakMap<object, object>();

/** The terminal rows `lines` occupy at `cols` columns, a wide character that does not fit the last column moving to the next row. */
const rowsOf = (lines: string[], cols: number): number =>
    lines.reduce((n, line) => {
        let rows = 1;
        let used = 0;
        for (const ch of stripAnsi(line)) {
            const w = visibleLength(ch);
            if (used + w > cols) {
                rows++;
                used = w;
            } else used += w;
        }
        return n + rows;
    }, 0);

const FINAL: TaskState[] = ['done', 'failed', 'skipped'];

/** The writer that reaches the terminal: the one under every capturing wrapper (`inner`). */
function bottomOf(writer: any): any {
    let w = writer;
    for (let i = 0; i < 8 && w?.inner && typeof w.inner === 'object'; i++) w = w.inner;
    return w;
}

/** The context the engine owns: through the command's `context`, and through the prototypes of a run's scope. */
function rootOf(context: any): any {
    let c = context;
    for (let i = 0; i < 8; i++) {
        const proto = Object.getPrototypeOf(c);
        if (c?.context && c.context !== c) c = c.context;
        else if (proto && proto !== Object.prototype && proto.constructor?.prototype !== proto) c = proto;
        else break;
    }
    return c;
}

/** `context.view.tasks(...)`: a block of tasks redrawn in place, or one line per finished task where a block cannot be drawn. */
export function taskList(context: ICliExecutionContext, env: ViewEnv, options?: { title?: string }): CliViewTaskList {
    const existing = live.get(context);
    if (existing) return existing;

    const term = context.terminal;
    const title = options?.title;
    const tasks: TaskView[] = [];
    const bottom = bottomOf(context.writer);
    // A command that already returned (`process.end()` set its exit code) has no prompt-less screen to take over
    const proc = context.process as { running?: boolean; exitCode?: number } | undefined;
    const over = proc?.running === false && proc.exitCode !== undefined;
    const plainLines = env.captured || over || !term || !(term.cols >= NARROW) || (blocks.has(bottom) && blocks.get(bottom) !== context);
    const cancelled = env.t('cli.tasks.cancelled', 'cancelled');

    let finished = false;
    let closing = false;
    let result: { succeeded: number; failed: number; skipped: number } | undefined;
    let frame = 0;
    let dirty = false;
    let stopTimer: (() => void) | undefined;
    let startTimer: (() => void) | undefined;
    let lastTick = 0;
    const imageTimers = new Set<ReturnType<typeof setTimeout>>();
    const mindTimer = () => {
        if (startTimer && !finished && Date.now() - lastTick > TICK * 3) startTimer();
    };
    /** What the block drew last, so it can be erased even after a resize wrapped its lines. */
    let drawn: string[] = [];
    let drawnRows = 0;
    /** The tasks the drawn lines show (after the title line, when there is one), and whether the title line is there. */
    let drawnShown: TaskView[] = [];
    /** The state each of them had when it was drawn: a line that scrolled up shows that state for good. */
    let drawnStates: TaskState[] = [];
    let drawnTitle = false;
    /** The title is already in the output above (written once when the block overflowed, or scrolled up by a resize). */
    let titleOut = false;
    /** The block is taller than the screen: finished tasks go into the output once and the block holds the rest. */
    let overflow = false;
    /** The cursor is hidden while the block is live. */
    let cursorHidden = false;
    const flushed = new Set<TaskView>();
    /** Output calls in progress, asynchronous ones (`writeImage`) pending, and the runs of commands started inside this one. */
    let writing = 0;
    let holds = 0;
    let nested = 0;
    let midLine = false;
    let repaintQueued = false;
    const undo: (() => void)[] = [];

    const out = (text: string) => term.write(text);
    const cols = () => (term.cols > 0 ? term.cols : 80);
    const rows = () => (term.rows > 0 ? term.rows : 24);
    /** A question or a full-screen program owns the terminal: the block is away and only records changes. */
    let paused = 0;
    /** A full-screen program runs: leaving it shows the prompt, which must not end the list. */
    let inFullScreen = false;
    const busy = () => midLine || writing > 0 || holds > 0 || closing || paused > 0;
    const erase = () => {
        if (!drawnRows) return '';
        const text = `\x1b[${Math.min(drawnRows, rows() - 1)}A\x1b[0J`;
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
        const room = Math.max(1, rows() - 2);
        let text = erase();
        if (!overflow && rowsOf(liveBlock(title, tasks, frame, Infinity, e), e.cols) > room) overflow = true;
        if (overflow) {
            if (title && !titleOut) text += `${titleLine(title, e)}\r\n`;
            titleOut = true;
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
        drawnShown = shown;
        drawnStates = shown.map((t) => t.state);
        drawnTitle = !!title && !overflow;
        drawnRows = final ? 0 : rowsOf(lines, e.cols);
        if (!final && !cursorHidden) {
            cursorHidden = true;
            text = `\x1b[?25l${text}`;
        }
        if (text) out(text);
    };

    const pause = () => {
        if (paused++ > 0 || finished) return;
        // The block goes away and the cursor comes back for the person to answer with
        let text = erase();
        if (cursorHidden) {
            text += '\x1b[?25h';
            cursorHidden = false;
        }
        if (text) out(text);
    };
    const resume = () => {
        if (paused === 0 || --paused > 0 || finished) return;
        // Whatever was written stays; the block is drawn again below it
        if ((term.buffer?.active?.cursorX ?? 0) > 0) out('\r\n');
        queueRepaint();
    };

    const touch = () => {
        dirty = true;
        mindTimer();
        if (!busy()) paint(false);
    };

    /** Output in a burst (a 60-row table) erases once and repaints once, on the next microtask. */
    const queueRepaint = () => {
        mindTimer();
        if (repaintQueued) return;
        repaintQueued = true;
        queueMicrotask(() => {
            repaintQueued = false;
            if (!finished && !busy()) paint(false);
        });
    };

    /** The block goes away before output and comes back after it. */
    const around = (name: string, original: (...a: any[]) => unknown, writer: any) => (...args: any[]) => {
        if (finished) return original.apply(writer, args);
        if (writing++ === 0 && drawnRows) out(erase());
        let returned: unknown;
        try {
            returned = original.apply(writer, args);
        } finally {
            if (--writing === 0) {
                midLine = name === 'write' ? !/\n$/.test(String(args[0] ?? '')) : false;
                queueRepaint();
            }
        }
        if (typeof (returned as any)?.then === 'function') {
            // An image paints later: the block stays away until it did
            holds++;
            let released = false;
            const release = () => {
                if (released) return;
                released = true;
                holds--;
                queueRepaint();
            };
            (returned as Promise<unknown>).then(release, release);
            // An image that never settles does not keep the block away for good
            const id = setTimeout(() => (imageTimers.delete(id), release()), timing.hold);
            imageTimers.add(id);
        }
        return returned;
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
        stopTimer?.();
        imageTimers.forEach(clearTimeout);
        undo.splice(0).reverse().forEach((fn) => fn());
        // The cursor is behind a question or a half line: the final block starts on its own line
        if (midLine || (paused > 0 && (term.buffer?.active?.cursorX ?? 0) > 0)) out('\r\n');
        midLine = false;
        paint(true);
        if (cursorHidden) out('\x1b[?25h');
        finished = true;
        if (blocks.get(bottom) === context) blocks.delete(bottom);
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
                    const first = task.state === 'pending';
                    task.state = 'running';
                    task.progress = Number.isFinite(value) ? value : 0;
                    if (note !== undefined) task.note = note;
                    // The change from pending shows at once, the later values at the next tick
                    if (first) touch();
                    else dirty = true;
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
    if (title && plainLines) context.writer.writeln(titleLine(title, { ...env, cols: env.cols }));

    // Ctrl+C: running tasks fail as cancelled, pending ones go
    const abort = () => finish(true);
    // The run's abort stream completes when the run is disposed: that ends the list too
    const sub = context.onAbort?.subscribe({ next: abort, complete: () => finish(false) });
    // A run that was already over: nothing is installed
    if (finished) return list;
    context.signal?.addEventListener('abort', abort, { once: true });
    undo.push(() => (sub?.unsubscribe(), context.signal?.removeEventListener('abort', abort)));

    const hook = (target: any, name: string, make: (original: (...a: any[]) => unknown) => (...a: any[]) => unknown) => {
        const original = target?.[name];
        if (typeof original !== 'function') return;
        const own = Object.prototype.hasOwnProperty.call(target, name);
        target[name] = make(original.bind(target));
        undo.push(() => (own ? (target[name] = original) : delete target[name]));
    };

    // The command ends without `done()`: the block is final and input works again. The process is the engine's one
    // object, so a command started inside this one counts (`start`) and only the end of this run finishes the list.
    if (!over) {
        const process = context.process as any;
        hook(process, 'start', (original) => (...a) => (nested++, original(...a)));
        hook(process, 'end', (original) => (...a) => (nested > 0 ? nested-- : finish(false), original(...a)));
        hook(process, 'exit', (original) => (...a) => {
            const exited = !!process.exited;
            // An inner run that exits has ended (no `end` follows); a silent exit of this run only sets the exit code
            if (nested > 0) {
                if (!exited) nested--;
            } else if (!a[1]?.silent) finish(false);
            return original(...a);
        });
        // A silent exit ends no run: the prompt coming back ends the list
        hook(rootOf(context), 'showPrompt', (original) => (...a) => {
            if (!inFullScreen) finish(false);
            return original(...a);
        });
    }

    if (!plainLines) {
        blocks.set(bottom, context);
        // Normal output goes above the block: every write that reaches the terminal, the error of a failed command included
        const writer = bottomOf(context.writer);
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
            Object.defineProperty(bar, 'isRunning', { configurable: true, enumerable: true, get: () => value || (!finished && paused === 0), set: (v) => (value = v) });
            undo.push(() => (own ? Object.defineProperty(bar, 'isRunning', own.get ? own : { ...own, value }) : delete bar.isRunning));
        }

        // A cleared screen takes the block with it
        for (const name of ['clear', 'reset']) {
            hook(term, name, (original) => (...a) => {
                const returned = original(...a);
                drawn = [];
                drawnRows = 0;
                queueRepaint();
                return returned;
            });
        }

        // A question (`context.reader.read*`) or a full-screen program owns the terminal while it runs
        const reader = context.reader as any;
        const names = new Set<string>();
        for (let o = reader; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) Object.getOwnPropertyNames(o).forEach((n) => names.add(n));
        for (const name of names) {
            if (!/^read/.test(name)) continue;
            hook(reader, name, (original) => (...a) => {
                // Paused first: the reader writes its question at once, and the block must not be erased over it
                pause();
                let returned: any;
                try {
                    returned = original(...a);
                } catch (e) {
                    resume();
                    throw e;
                }
                if (typeof returned?.then !== 'function') resume();
                else returned.then(resume, resume);
                return returned;
            });
        }
        for (const target of new Set([context as any, rootOf(context)])) {
            hook(target, 'enterFullScreenMode', (original) => (...a) => {
                if (!inFullScreen) {
                    inFullScreen = true;
                    pause();
                }
                return original(...a);
            });
            hook(target, 'exitFullScreenMode', (original) => (...a) => {
                const returned = original(...a);
                if (inFullScreen) {
                    inFullScreen = false;
                    resume();
                }
                return returned;
            });
        }

        // The terminal reflowed the block: count its rows at the new width, erase, draw again (a block that no longer fits moves finished tasks up)
        const resize = term.onResize?.(() => {
            // Rows of the block that the reflow pushed past the top of the screen are in the scrollback for good: they stay
            // (their tasks are not written again) and only the rest is erased and drawn again
            const width = cols();
            const scrolled = Math.max(0, rowsOf(drawn, width) - (term.buffer?.active?.cursorY ?? Infinity));
            let taken = 0;
            let k = 0;
            while (k < drawn.length && taken < scrolled) taken += rowsOf([drawn[k++]], width);
            if (k > 0) {
                overflow = true;
                if (drawnTitle) titleOut = true;
                const up = Math.max(0, k - (drawnTitle ? 1 : 0));
                drawnShown.slice(0, up).forEach((task, i) => FINAL.includes(drawnStates[i]) && flushed.add(task));
                drawnStates = drawnStates.slice(up);
                drawn = drawn.slice(k);
                drawnShown = drawnShown.slice(up);
                drawnTitle = false;
            }
            drawnRows = rowsOf(drawn, width);
            if (!busy()) paint(false);
        });
        undo.push(() => resize?.dispose());
        const tick = () => {
            lastTick = Date.now();
            frame++;
            if (!busy() && (dirty || tasks.some((t) => t.state === 'running'))) paint(false);
        };
        // The engine's own interval when there is one: its dispose clears it. Leaving full screen clears it too: the
        // next request to paint notices and starts it again
        startTimer = () => {
            stopTimer?.();
            lastTick = Date.now();
            const managed = (context as any).createInterval?.(tick, TICK);
            if (managed) stopTimer = () => managed.clear();
            else {
                const id = setInterval(tick, TICK);
                stopTimer = () => clearInterval(id);
            }
        };
        startTimer();
        paint(false);
    }
    return list;
}
