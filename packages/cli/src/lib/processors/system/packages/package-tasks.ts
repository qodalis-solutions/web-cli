import { CliViewTask, ICliExecutionContext, stripAnsi } from '@qodalis/cli-core';

/** One package of a task list: the context the installer runs with, and how its report ends the task. */
export interface QuietRun {
    context: ICliExecutionContext;
    /** Ends the task from what the installer reported (`current`: already up to date). */
    settle(result?: 'updated' | 'current' | 'failed'): void;
}

/** The short word a progress text of the installer stands for, in the list. */
function noteFor(text: string): string | undefined {
    if (/^download/i.test(text)) return 'downloading';
    if (/^checking integrity/i.test(text)) return 'verifying';
    if (/^(registering|injecting|saving)/i.test(text)) return 'installing';
    if (/^(fetching|looking up|trying|updating|checking)/i.test(text)) return 'looking up';
    return undefined;
}

const firstLine = (text: string): string => stripAnsi(String(text)).split('\n')[0].trim();

/**
 * The installer writes a progress bar, a success line and errors to the context it is given. For one package of a task
 * list it gets a copy of the context whose progress text moves the task, whose success and one-line errors become the
 * task's note, and whose other output is held in `sink` to be written after the list, so the live block is not torn.
 */
export function quietRun(context: ICliExecutionContext, task: CliViewTask, sink: (() => void)[]): QuietRun {
    const report: { version?: string; previous?: string; error?: string } = {};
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
                        if (first !== undefined) sink.push(((m) => () => value.call(target, m))(first));
                        first = undefined;
                        sink.push(() => value.call(target, message));
                    } else first = message;
                };
            }
            if (prop === 'writeErrorBlock') {
                return (lines: string[], plain: string[]) => {
                    report.error ??= firstLine(plain?.[0] ?? lines[0] ?? '');
                    sink.push(() => value.call(target, lines, plain));
                };
            }
            if (prop.startsWith('write')) return (...args: unknown[]) => void sink.push(() => value.apply(target, args));
            return value.bind(target);
        },
    });
    const events = context.events && new Proxy(context.events, {
        get(target, prop) {
            const value = Reflect.get(target, prop, target);
            if (prop !== 'emit') return typeof value === 'function' ? value.bind(target) : value;
            return (type: string, payload: any, ...rest: unknown[]) => {
                if (payload?.version) {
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
        settle(result) {
            if (result === 'current') task.skip('up to date');
            else if (report.version && result !== 'failed') task.succeed(report.previous ? `${report.previous} → ${report.version}` : report.version);
            else if (report.error || result === 'failed') task.fail(report.error ?? 'failed');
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
    const list = await context.view.tasks({ title });
    const sink: (() => void)[] = [];
    const tasks = items.map((item) => list.add(item));
    try {
        for (const [i, item] of items.entries()) {
            if (signal.aborted) break;
            await run(item, tasks[i], sink);
        }
    } finally {
        await list.done();
        sink.forEach((write) => write());
    }
}
