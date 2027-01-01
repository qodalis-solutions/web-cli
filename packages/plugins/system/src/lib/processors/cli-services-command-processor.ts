import {
    CliProcessCommand,
    CliProcessorMetadata,
    CliViewCell,
    DefaultLibraryAuthor,
    ICliBackgroundServiceInfo,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliServiceLogEntry,
    CliForegroundColor,
    joinShellWords,
    writeExamples,
    writeUsage,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import {
    formatClock,
    formatDuration,
    isCaptured,
    muted,
    serviceStatusCell,
    summarize,
} from './process-format';


/** Order of the groups of `services list`: running first. */
const GROUP_ORDER = ['running', 'failed', 'done', 'stopped'];

const byListOrder = (
    a: ICliBackgroundServiceInfo,
    b: ICliBackgroundServiceInfo,
): number => {
    const rank = (s: ICliBackgroundServiceInfo) => {
        const i = GROUP_ORDER.indexOf(s.status);
        return i < 0 ? GROUP_ORDER.length : i;
    };
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const t = (s: ICliBackgroundServiceInfo) =>
        s.startedAt ? new Date(s.startedAt).getTime() : -1;
    return t(b) - t(a);
};

/** How long a service has run: so far when running, its whole run when finished, `–` when it never started. */
function durationOf(svc: ICliBackgroundServiceInfo): string {
    if (!svc.startedAt) return '\u2013';
    const start = new Date(svc.startedAt).getTime();
    if (svc.status === 'running') return formatDuration(Date.now() - start);
    if (svc.stoppedAt) {
        return formatDuration(new Date(svc.stoppedAt).getTime() - start);
    }
    return '\u2013';
}

/** Up to three registered names that look like what was typed. */
function similarNames(
    context: ICliExecutionContext,
    typed: string,
): string[] {
    const needle = typed.toLowerCase();
    return context.backgroundServices
        .list()
        .map((s) => s.name)
        .filter((n) => {
            const l = n.toLowerCase();
            return (
                l.includes(needle) ||
                needle.includes(l) ||
                l.startsWith(needle.slice(0, 3))
            );
        })
        .slice(0, 3);
}

/** The error of an unknown service name; the process exits with -1. */
async function unknownService(
    context: ICliExecutionContext,
    name: string,
): Promise<void> {
    const similar = similarNames(context, name);
    await context.view.error(`No service named "${name}"`, {
        hint: similar.length
            ? `Did you mean: ${similar.join(', ')}? (services list shows all)`
            : 'services list shows every registered service',
    });
    context.process.exit(-1);
}

const logLine = (
    context: ICliExecutionContext,
    entry: ICliServiceLogEntry,
): string => {
    const time = formatClock(entry.timestamp);
    if (isCaptured(context)) return `${time} ${entry.level} ${entry.message}`;
    const { writer } = context;
    const color =
        entry.level === 'error'
            ? CliForegroundColor.Red
            : entry.level === 'warn'
              ? CliForegroundColor.Yellow
              : undefined;
    const level = entry.level.padEnd(5);
    return `${muted(time)}  ${color ? writer.wrapInColor(level, color) : level}  ${entry.message}`;
};

const NAME_HELP = 'The name of the service, as services list shows it';

export class CliServicesCommandProcessor implements ICliCommandProcessor {
    command = 'services';

    version = LIBRARY_VERSION;

    aliases = ['svc'];

    description = 'Manage background services and jobs';

    author = DefaultLibraryAuthor;

    processors?: ICliCommandProcessor[] = [];

    metadata?: CliProcessorMetadata = {
        sealed: true,
        icon: '\u2699',
        module: 'system',
        // Enforced only when an auth module is loaded
        requiredPermissions: ['system:services'],
    };

    constructor() {
        this.processors = [
            this.listProcessor(),
            this.changeProcessor('start', 'Start a background service'),
            this.changeProcessor('stop', 'Stop a running background service'),
            this.changeProcessor(
                'restart',
                'Restart a background service (stop then start)',
            ),
            this.logsProcessor(),
            this.infoProcessor(),
        ];
    }

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        // Without a sub-command: the list
        await this.processors![0].processCommand(command, context);
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(t.t('cli.services.long_description', 'Manage background services and jobs'));
        writer.writeln();
        writeUsage(context, [
            ['services [list]', t.t('cli.services.list_desc', 'List all services')],
            ['services start <name>', t.t('cli.services.start_desc', 'Start a service')],
            ['services stop <name>', t.t('cli.services.stop_desc', 'Stop a service')],
            ['services restart <name>', t.t('cli.services.restart_desc', 'Restart a service')],
            ['services logs <name>', t.t('cli.services.logs_desc', 'View service logs')],
            ['services info <name>', t.t('cli.services.info_desc', 'Service details')],
        ]);
    }

    // ── list ──────────────────────────────────────────────────
    private listProcessor(): ICliCommandProcessor {
        return {
            command: 'list',
            aliases: ['ls'],
            description: 'List all registered background services',
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const services = context.backgroundServices
                    .list()
                    .sort(byListOrder);

                if (services.length === 0) {
                    await context.view.hint('No background services registered');
                    return;
                }

                const rows = services.map(
                    (svc): CliViewCell[] => [
                        svc.name,
                        svc.type,
                        serviceStatusCell(svc.status),
                        svc.executionMode,
                        durationOf(svc),
                        svc.description ?? '',
                    ],
                );
                await context.view.table(
                    [
                        { header: 'Name', truncate: 'end' },
                        { header: 'Type', optional: true },
                        'Status',
                        { header: 'Mode', optional: true },
                        { header: 'Uptime', align: 'right' },
                        { header: 'Description', optional: true, truncate: 'end' },
                    ],
                    rows,
                );

                if (isCaptured(context)) return;
                const count = (status: string) =>
                    services.filter((s) => s.status === status).length;
                context.writer.writeln('');
                context.writer.writeln(
                    muted(summarize([
                        [count('running'), 'running'],
                        [count('done'), 'done'],
                        [count('failed'), 'failed'],
                        [count('stopped'), 'stopped'],
                    ])),
                );
                await context.view.hint(
                    'services info <name> for details, services logs <name> for its log',
                );
            },
            writeDescription: (context: ICliExecutionContext) => {
                context.writer.writeln(
                    'List all registered background services with their status',
                );
                context.writer.writeln();
                writeUsage(context, [['services [list]', 'List the services, running ones first']]);
                context.writer.writeln();
                writeExamples(context, [['services list | grep running', 'Only the running ones']]);
            },
        };
    }

    // ── start, stop, restart ──────────────────────────────────
    private changeProcessor(
        action: 'start' | 'stop' | 'restart',
        description: string,
    ): ICliCommandProcessor {
        const past = { start: 'started', stop: 'stopped', restart: 'restarted' }[action];
        return {
            command: action,
            description,
            valueRequired: true,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const name = joinShellWords(command.value ?? '');
                const info = context.backgroundServices.getStatus(name);
                if (!info) {
                    await unknownService(context, name);
                    return;
                }
                if (action === 'start' && info.status === 'running') {
                    await context.view.hint(`Service '${name}' is already running`);
                    return;
                }
                if (action === 'stop' && info.status !== 'running') {
                    await context.view.hint(`Service '${name}' is not running`);
                    return;
                }
                try {
                    await context.backgroundServices[action](name);
                    // start() swallows the error of a job that ran and failed: read the status
                    const after = context.backgroundServices.getStatus(name);
                    if (after?.status === 'failed') {
                        await context.view.error(
                            `Service '${name}' failed: ${after.error ?? 'unknown error'}`,
                            { hint: `services logs ${name} shows its log` },
                        );
                        context.process.exit(-1);
                        return;
                    }
                    context.writer.writeSuccess(`Service '${name}' ${past}`);
                } catch (err: any) {
                    await context.view.error(
                        err?.message || `Failed to ${action} service '${name}'`,
                    );
                    context.process.exit(-1);
                }
            },
            writeDescription: (context: ICliExecutionContext) => {
                context.writer.writeln(description);
                context.writer.writeln();
                writeUsage(context, [[`services ${action} <name>`, description]]);
                context.writer.writeln();
                writeExamples(context, [
                    [`services ${action} heartbeat`, `${action[0].toUpperCase()}${action.slice(1)} the service heartbeat`],
                ]);
            },
        };
    }

    // ── logs ──────────────────────────────────────────────────
    private logsProcessor(): ICliCommandProcessor {
        const parameters: ICliCommandParameterDescriptor[] = [
            { name: 'limit', aliases: ['n'], description: 'How many entries to show (default 50)', type: 'number', required: false },
            { name: 'follow', aliases: ['f'], description: 'Keep printing new entries until Ctrl+C', type: 'boolean', required: false },
        ];
        return {
            command: 'logs',
            description: 'Show logs for a background service',
            valueRequired: true,
            parameters,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const name = joinShellWords(command.value ?? '');
                const { backgroundServices } = context;
                if (!backgroundServices.getStatus(name)) {
                    await unknownService(context, name);
                    return;
                }
                const given = command.args['limit'] ?? command.args['n'];
                const limit = given === undefined ? 50 : Number(given);
                if (!Number.isInteger(limit) || limit < 1) {
                    await context.view.error(
                        `--limit must be a positive integer, got "${given}"`,
                        { hint: `services logs ${name} -n 20` },
                    );
                    context.process.exit(-1);
                    return;
                }
                const follow = !!(command.args['follow'] ?? command.args['f']);
                const entries = backgroundServices.getLogs(name, limit);

                if (entries.length === 0 && !follow) {
                    await context.view.hint(`No log entries for service '${name}'`);
                    return;
                }
                for (const entry of entries) {
                    context.writer.writeln(logLine(context, entry));
                }
                if (!follow) return;

                let last = entries[entries.length - 1];
                const signal = context.signal;
                await new Promise<void>((resolve) => {
                    const poll = () => {
                        let all: ICliServiceLogEntry[];
                        try {
                            all = backgroundServices.getLogs(name);
                        } catch {
                            // the service or its log is gone: stop following
                            stop();
                            return;
                        }
                        const seen = last ? all.lastIndexOf(last) : -1;
                        // An entry that scrolled out of the buffer: print everything that is there
                        for (const entry of all.slice(seen + 1)) {
                            context.writer.writeln(logLine(context, entry));
                            last = entry;
                        }
                    };
                    const timer = context.createInterval(poll, 500);
                    const stop = () => {
                        timer.clear();
                        resolve();
                    };
                    if (!signal || signal.aborted) stop();
                    else signal.addEventListener('abort', stop, { once: true });
                });
            },
            writeDescription: (context: ICliExecutionContext) => {
                context.writer.writeln('Display recent log entries for a background service');
                context.writer.writeln();
                writeUsage(context, [
                    ['services logs <name>', 'The last 50 entries'],
                    ['services logs <name> -n <count>', 'The last <count> entries (also --limit)'],
                    ['services logs <name> -f', 'Keep printing new entries until Ctrl+C (also --follow)'],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['services logs heartbeat -n 4', 'The last four entries'],
                    ['services logs heartbeat --follow', 'Watch the log'],
                ]);
            },
        };
    }

    // ── info ──────────────────────────────────────────────────
    private infoProcessor(): ICliCommandProcessor {
        return {
            command: 'info',
            description: 'Show detailed information about a service',
            valueRequired: true,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const name = joinShellWords(command.value ?? '');
                const info = context.backgroundServices.getStatus(name);
                if (!info) {
                    await unknownService(context, name);
                    return;
                }

                const entries: [string, CliViewCell][] = [];
                if (info.description) entries.push(['Description', info.description]);
                entries.push(['Type', info.type], ['Mode', info.executionMode]);
                if (info.pid !== undefined) entries.push(['PID', String(info.pid)]);
                if (info.startedAt) {
                    const started = new Date(info.startedAt);
                    entries.push([
                        'Started',
                        info.status === 'running'
                            ? `${formatClock(started)} (${formatDuration(Date.now() - started.getTime())} ago)`
                            : formatClock(started),
                    ]);
                }
                if (info.stoppedAt && info.status !== 'running') {
                    entries.push(['Stopped', formatClock(info.stoppedAt)]);
                }
                if (info.error) {
                    entries.push(['Error', { text: info.error, status: 'error' }]);
                }
                let last: ICliServiceLogEntry | undefined;
                try {
                    last = context.backgroundServices.getLogs(name, 1)[0];
                } catch {
                    // no log for this service
                }
                if (last) {
                    entries.push(['Last log', `${formatClock(last.timestamp)}  ${last.level}  ${last.message}`]);
                }

                await context.view.ready();
                await context.view.section(
                    `${info.name}  ${context.view.badge(
                        { running: 'running', done: 'success', failed: 'error', stopped: 'off' }[info.status as string] as any ?? 'pending',
                        info.status,
                    )}`,
                );
                await context.view.keyValue(entries);
            },
            writeDescription: (context: ICliExecutionContext) => {
                context.writer.writeln('Show detailed information about a specific background service');
                context.writer.writeln();
                writeUsage(context, [['services info <name>', NAME_HELP]]);
                context.writer.writeln();
                writeExamples(context, [['services info heartbeat', 'Status, PID, start time and last log of heartbeat']]);
            },
        };
    }
}
