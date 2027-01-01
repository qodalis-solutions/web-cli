import { CliViewTask, ICliExecutionContext, stripAnsi } from '@qodalis/cli-core';

/** One package of a task list: the context the installer runs with, and how its report ends the task. */
export interface QuietRun {
    context: ICliExecutionContext;
    /** Ends the task from what the installer reported (`current`: already up to date). */
    settle(result?: 'updated' | 'current' | 'failed'): void;
    /** Holds `write` (an output of this package) for after the list, under a line naming the package. */
    hold(write: () => void): void;
    /** Remembers what the installer threw, for the note of a failed task. */
    caught(error: unknown): void;
    /** The first error the installer reported, if any. */
    error(): string | undefined;
}

/** The short word a progress text of the installer stands for, in the list. */
function noteFor(text: string): string | undefined {
    if (/^download/i.test(text)) return 'downloading';
    if (/^checking integrity/i.test(text)) return 'verifying';
    if (/^(registering|injecting|saving)/i.test(text)) return 'installing';
    if (/^(fetching|looking up|trying|updating|checking)/i.test(text)) return 'looking up';
    return undefined;
}

const PACKAGE_EVENTS = ['package:installed', 'package:updated', 'package:removed'];

const firstLine = (text: string): string => stripAnsi(String(text)).split('\n')[0].trim();

/**
 * The installer writes a progress bar, a success line and errors to the context it is given. For one package of a task
 * list it gets a copy of the context whose progress text moves the task, whose success and one-line errors become the
 * task's note, and whose other output is held in `sink` to be written after the list, so the live block is not torn.
 */
export function quietRun(context: ICliExecutionContext, task: CliViewTask, sink: (() => void)[], label: string): QuietRun {
    const report: { version?: string; previous?: string; error?: string; ambiguous?: boolean } = {};
    let named = false;
    const hold = (write: () => void) => {
        if (!named) {
            named = true;
            sink.push(() => context.writer.writeln(`${label}:`));
        }
        sink.push(write);
    };
    /** The first one-line error, held back in case more follow. */
    let first: string | undefined;
    const writer = new Proxy(context.writer, {
        get(target, prop) {
            const value = Reflect.get(target, prop, target);
            if (typeof prop !== 'string' || typeof value !== 'function') return value;
            if (prop === 'writeSuccess') return () => undefined;
            if (prop === 'writeError') {
                // A single one-line error is the task's note; a longer one, or several (a next step), is written after the list too
                return (message: string) => {
                    const again = report.error !== undefined;
                    report.error ??= firstLine(message);
                    if (String(message).trim().includes('\n') || again) {
                        if (first !== undefined) hold(((m) => () => value.call(target, m))(first));
                        first = undefined;
                        hold(() => value.call(target, message));
                    } else first = message;
                };
            }
            if (prop === 'writeErrorBlock') {
                return (lines: string[], plain: string[]) => {
                    report.error ??= firstLine(plain?.[0] ?? lines[0] ?? '');
                    hold(() => value.call(target, lines, plain));
                };
            }
            if (prop === 'writeWarning') {
                return (message: string) => {
                    if (/^Several plugins are called/.test(String(message))) report.ambiguous = true;
                    hold(() => value.call(target, message));
                };
            }
            if (prop.startsWith('write')) return (...args: unknown[]) => void hold(() => value.apply(target, args));
            return value.bind(target);
        },
    });
    const events = context.events && new Proxy(context.events, {
        get(target, prop) {
            const value = Reflect.get(target, prop, target);
            if (prop !== 'emit') return typeof value === 'function' ? value.bind(target) : value;
            return (type: string, payload: any, ...rest: unknown[]) => {
                if (PACKAGE_EVENTS.includes(type) && payload?.version) {
                    report.version = payload.version;
                    report.previous = payload.previousVersion;
                }
                return (value as (...a: unknown[]) => unknown).call(target, type, payload, ...rest);
            };
        },
    });
    const progressBar = {
        isRunning: false,
        show() {},
        hide() {},
        complete() {},
        update() {},
        setProgress() {},
        setText(text: string) {
            const note = noteFor(text);
            if (note) task.start(note);
        },
    };
    const quiet = Object.create(context, {
        writer: { value: writer },
        progressBar: { value: progressBar },
        ...(events ? { events: { value: events } } : {}),
    }) as ICliExecutionContext;
    return {
        context: quiet,
        hold,
        error: () => report.error,
        caught: (e: any) => void (report.error ??= firstLine(e?.message ?? String(e))),
        settle(result) {
            // Ctrl+C: the list marks the running task cancelled
            if (context.signal?.aborted) return;
            if (result === 'current') task.skip('up to date');
            else if (report.version && result !== 'failed') task.succeed(report.previous ? `${report.previous} → ${report.version}` : report.version);
            else task.fail(report.error ?? (report.ambiguous ? 'ambiguous name' : 'failed'));
        },
    };
}

/** A list of `items`, one task each, run one after the other; what the runs held back is written after the list. */
export async function runTasks(
    context: ICliExecutionContext,
    title: string,
    items: string[],
    signal: AbortSignal,
    run: (item: string, task: CliViewTask, sink: (() => void)[]) => Promise<void>,
): Promise<void> {
    let list;
    try {
        list = await context.view.tasks({ title });
    } catch {
        // The output helpers cannot load: the packages go one at a time, each result a line
        for (const item of items) {
            if (signal.aborted) break;
            const sink: (() => void)[] = [];
            const line = (write: (text: string) => void) => (note?: string) => write(note ? `${item}: ${note}` : item);
            const w = context.writer;
            const task: CliViewTask = {
                start() {},
                progress() {},
                succeed: (note) => w.writeSuccess(note ? `${item} ${note}` : item),
                fail: line((t) => w.writeError(t)),
                skip: line((t) => w.writeInfo(t)),
            };
            try {
                await run(item, task, sink);
            } finally {
                sink.forEach((write) => write());
            }
        }
        return;
    }
    const sink: (() => void)[] = [];
    const tasks = items.map((item) => list.add(item));
    let current = -1;
    try {
        for (const [i, item] of items.entries()) {
            if (signal.aborted) break;
            current = i;
            await run(item, tasks[i], sink);
        }
    } catch (e: any) {
        // A throw ends the task it came from as failed, with the first line of its message
        tasks[current]?.fail(firstLine(e?.message ?? String(e)));
        throw e;
    } finally {
        await list.done();
        sink.forEach((write) => write());
    }
}
