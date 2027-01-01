import {
    CliProcessCommand,
    CliViewCell,
    DefaultLibraryAuthor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliProcessEntry,
    ICliProcessRegistry,
    writeExamples,
    writeUsage,
    writeWrapped,
    ICliProcessRegistry_TOKEN,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import {
    formatDuration,
    isCaptured,
    muted,
    processStatusCell,
    summarize,
} from './process-format';

/** How many finished processes `ps` shows unless `--all` is given. */
const RECENT_FINISHED = 10;

export class CliPsCommandProcessor implements ICliCommandProcessor {
    command = 'ps';

    version = LIBRARY_VERSION;
    description = 'List running and recent processes';
    author = DefaultLibraryAuthor;
    metadata = { module: 'system', icon: '📋', sealed: true };

    parameters: ICliCommandParameterDescriptor[] = [
        { name: 'all', aliases: ['a'], description: 'Show every process, not only the last 10 finished', type: 'boolean', required: false },
        { name: 'running', aliases: ['r'], description: 'Show only the running processes', type: 'boolean', required: false },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        let registry: ICliProcessRegistry;
        try {
            registry = context.services.getRequired<ICliProcessRegistry>(
                ICliProcessRegistry_TOKEN,
            );
        } catch {
            context.writer.writeInfo('Process registry not available');
            return;
        }
        const args = command.args ?? {};
        const showAll = !!(args['all'] ?? args['a']);
        const onlyRunning = !!(args['running'] ?? args['r']);

        // ps does not list itself
        const self = registry.currentPid;
        const processes = registry.list().filter((p) => p.pid !== self);

        if (onlyRunning && !processes.some((p) => p.status === 'running')) {
            context.writer.writeInfo('No running processes');
            return;
        }
        if (processes.length === 0) {
            context.writer.writeInfo('No processes');
            return;
        }

        const running = processes
            .filter((p) => p.status === 'running')
            .sort((a, b) => a.startTime - b.startTime);
        const done = processes
            .filter((p) => p.status !== 'running')
            .sort(
                (a, b) =>
                    (b.endTime ?? b.startTime) - (a.endTime ?? a.startTime),
            );
        const shownDone = onlyRunning
            ? []
            : showAll
              ? done
              : done.slice(0, RECENT_FINISHED);
        const shown = [...running, ...shownDone];

        const now = Date.now();
        const withExit = shown.some(
            (p) => p.exitCode !== undefined && p.exitCode !== 0,
        );
        // A command's name is usually its command text: then the column says nothing
        const withCommand = shown.some((p) => p.command !== p.name);
        const row = (p: ICliProcessEntry): CliViewCell[] => {
            const cells: CliViewCell[] = [
                String(p.pid),
                p.name,
                p.type,
                processStatusCell(p.status),
            ];
            if (withExit) {
                cells.push(p.exitCode !== undefined ? String(p.exitCode) : '');
            }
            cells.push(formatDuration((p.endTime ?? now) - p.startTime));
            if (withCommand) cells.push(p.command !== p.name ? p.command : '');
            return cells;
        };

        await context.view.table(
            [
                { header: 'PID', align: 'right' },
                { header: 'Name', truncate: 'end' },
                { header: 'Type', optional: true },
                'Status',
                ...(withExit ? [{ header: 'Exit', optional: true }] : []),
                { header: 'Time', align: 'right', optional: true },
                ...(withCommand ? [{ header: 'Command', truncate: 'end' as const }] : []),
            ],
            shown.map(row),
        );

        if (isCaptured(context)) return;
        const hidden = done.length - shownDone.length;
        const counts = summarize([
            [running.length, 'running'],
            [shownDone.length + (onlyRunning ? 0 : hidden), 'finished'],
        ]);
        context.writer.writeln('');
        context.writer.writeln(
            muted(
                hidden > 0 && !onlyRunning
                    ? `${counts} (showing the last ${RECENT_FINISHED}; ps --all for every one)`
                    : counts,
            ),
        );
        await context.view.hint('kill <pid> stops a running process');
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.ps.help.list_processes_terminal_commands', 'List the processes of this terminal: commands, background services, daemons and jobs. Running ones come first, then the last 10 finished, failed and killed ones, with how long they ran and their exit code when one failed.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['ps', t.t('cli.ps.help.all_processes_oldest_first', 'The running processes and the last 10 finished ones')],
            ['ps --all', 'Every process the terminal remembers (-a)'],
            ['ps --running', 'Only the running ones (-r)'],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['ps', t.t('cli.ps.help.what_running_now', 'What is running now')],
            ['ps | grep ticker', 'Find a process by name'],
            ['kill 12', t.t('cli.ps.help.stop_process_12_pid', 'Stop process 12 from the PID column')],
        ]);
    }
}
