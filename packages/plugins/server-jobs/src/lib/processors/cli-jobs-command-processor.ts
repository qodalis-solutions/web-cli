import {
    ICliCommandProcessor,
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandAuthor,
    CliProcessorMetadata,
    CliIcon,
    DefaultLibraryAuthor,
    CliForegroundColor,
    CliViewCell,
    CliViewColumn,
    CliViewStatus,
    ICliCommandChildProcessor,
    ICliCommandParameterDescriptor,
    resolveServerWebSocketUrl,
    resolveServerHeaders,
    writeExamples,
    writeUsage,
    writeWrapped,
    joinShellWords,
    splitShellWords,
    stripControlChars,
} from '@qodalis/cli-core';
import { CliJobsService, parseTagArgs } from '../services/cli-jobs-service';
import { JobDto, JobExecutionDto, JobRunSummaryDto, UpdateJobRequest } from '../models';
import { LIBRARY_VERSION } from '../version';

/**
 * Resolve connected server URLs and optional headers from the CliServerManager.
 * Returns an array of { name, service } for each connected server.
 * When --server is specified, only that server is returned.
 */
function getServices(
    context: ICliExecutionContext,
    args: Record<string, any>,
): { name: string; service: CliJobsService }[] {
    // The CliServerManager is registered under the 'cli-server-manager' token
    const manager = context.services.getRequired<any>('cli-server-manager');
    if (!manager || !manager.connections) {
        return [];
    }

    const targetServer = args['server'] as string | undefined;
    const results: { name: string; service: CliJobsService }[] = [];

    for (const [name, connection] of manager.connections as Map<string, any>) {
        if (targetServer && name !== targetServer) continue;
        if (!connection.connected) continue;

        const config = connection.config;
        const baseUrl = config.url.endsWith('/')
            ? config.url.slice(0, -1)
            : config.url;
        const headers = resolveServerHeaders(context.services, name, config.headers);
        results.push({ name, service: new CliJobsService(baseUrl, headers) });
    }

    return results;
}

/**
 * Resolve a job by name or ID. If the value looks like a UUID, use it directly;
 * otherwise, fetch the job list and find a match: the ID, then the exact name,
 * then the name in any case.
 */
async function resolveJobId(
    service: CliJobsService,
    nameOrId: string,
): Promise<JobDto | null> {
    // If it looks like a UUID, try fetching directly
    if (/^[0-9a-f-]{8,}$/i.test(nameOrId)) {
        try {
            return await service.getJob(nameOrId);
        } catch {
            // fall through to name search
        }
    }

    const jobs = await service.listJobs();
    const lower = nameOrId.toLowerCase();
    return (
        jobs.find((j) => j.id === nameOrId) ??
        jobs.find((j) => j.name === nameOrId) ??
        jobs.find((j) => j.name.toLowerCase() === lower) ??
        null
    );
}

/** A job found on one server. */
interface JobMatch {
    name: string;
    service: CliJobsService;
    job: JobDto;
}

/**
 * Look the job up on every given server. Lookup errors are reported per
 * server; a job that no server has is reported once.
 */
async function findJobOnServers(
    context: ICliExecutionContext,
    services: { name: string; service: CliJobsService }[],
    nameOrId: string,
): Promise<JobMatch[]> {
    const matches: JobMatch[] = [];
    const missing: string[] = [];
    for (const { name, service } of services) {
        try {
            const job = await resolveJobId(service, nameOrId);
            if (job) {
                matches.push({ name, service, job });
            } else {
                missing.push(name);
            }
        } catch (e: any) {
            context.writer.writeError(`Error on server ${name}: ${stripControlChars(e.message)}`);
        }
    }

    if (matches.length === 0 && missing.length > 0) {
        if (missing.length === services.length) {
            // Report once, when no server has the job
            context.writer.writeError(
                services.length === 1
                    ? `Job "${nameOrId}" not found on server ${missing[0]}.`
                    : `Job "${nameOrId}" not found on any of the ${services.length} connected servers.`,
            );
        } else {
            // The other servers failed and were reported above
            context.writer.writeError(
                `Job "${nameOrId}" not found on ${missing.length === 1 ? 'server' : 'servers'} ${missing.join(', ')}.`,
            );
        }
    }
    return matches;
}

/** Write the "Server: <name>" header used when several servers are connected. */
function writeServerHeader(
    context: ICliExecutionContext,
    name: string,
): void {
    context.writer.writeln(
        context.writer.wrapInColor(`Server: ${name}`, CliForegroundColor.Cyan),
    );
}

function formatRelativeTime(isoString?: string): string {
    if (!isoString) return '-';
    const diff = Date.now() - new Date(isoString).getTime();
    if (diff < 0) {
        // future
        const absDiff = -diff;
        if (absDiff < 60_000) return `in ${Math.round(absDiff / 1000)}s`;
        if (absDiff < 3_600_000) return `in ${Math.round(absDiff / 60_000)}m`;
        if (absDiff < 86_400_000) return `in ${Math.round(absDiff / 3_600_000)}h`;
        return `in ${Math.round(absDiff / 86_400_000)}d`;
    }
    if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`;
    if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
    return `${Math.round(diff / 86_400_000)}d ago`;
}

/**
 * An interval or timeout as servers send it: milliseconds (.NET, Node) or a
 * span such as `30s` (Python), shown as `30s`, `5m`, `1h`.
 */
export function formatSpan(value?: number | string | null): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string') return value;
    if (!Number.isFinite(value) || value < 0) return null;
    const units: [number, string][] = [[86_400_000, 'd'], [3_600_000, 'h'], [60_000, 'm'], [1000, 's']];
    for (const [size, unit] of units) {
        if (value >= size && value % size === 0) return `${value / size}${unit}`;
    }
    return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`;
}

/** Runs going now, when more than one may run: `2/3 running`, `1/3 running, 1 queued`. */
export function formatRunning(job: JobDto): string | null {
    const running = Math.max(
        job.activeRuns ?? 0,
        job.runningExecutionIds?.length ?? (job.currentExecutionId ? 1 : 0),
    );
    const max = job.maxConcurrentRuns ?? 1;
    if (running === 0 && !job.queued) return null;
    const parts = [max > 1 ? `${running}/${max} running` : `${running} running`];
    if (job.queued) parts.push('1 queued');
    return parts.join(', ');
}

/** A job's tags for a table cell, or `-` when it has none. */
function formatTags(tags?: string[]): string {
    return tags && tags.length > 0 ? tags.join(', ') : '-';
}

function formatDuration(ms?: number): string {
    if (ms == null) return '-';
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60_000).toFixed(1)}m`;
}

/** The badge of a job or run status (`active` and the finished ones are success, the waiting ones pending, the stopped ones off). */
const STATUS_BADGES: Record<string, CliViewStatus> = {
    running: 'running',
    active: 'success',
    succeeded: 'success',
    completed: 'success',
    failed: 'error',
    timed_out: 'error',
    queued: 'pending',
    scheduled: 'pending',
    waiting: 'pending',
    pending: 'pending',
    paused: 'off',
    disabled: 'off',
    stopped: 'off',
    cancelled: 'warning',
};

function statusCell(status: string): CliViewCell {
    const badge = STATUS_BADGES[status];
    return badge ? { text: status, status: badge } : status;
}

function statusColor(
    status: string,
    writer: ICliExecutionContext['writer'],
): string {
    switch (status) {
        case 'active':
        case 'completed':
        case 'running':
            return writer.wrapInColor(status, CliForegroundColor.Green);
        case 'paused':
            return writer.wrapInColor(status, CliForegroundColor.Yellow);
        case 'stopped':
        case 'failed':
        case 'timed_out':
        case 'cancelled':
            return writer.wrapInColor(status, CliForegroundColor.Red);
        default:
            return status;
    }
}

function logLevelColor(
    level: string,
    writer: ICliExecutionContext['writer'],
): string {
    switch (level) {
        case 'debug':
            return writer.wrapInColor(level, CliForegroundColor.Cyan);
        case 'info':
            return writer.wrapInColor(level, CliForegroundColor.Green);
        case 'warning':
            return writer.wrapInColor(level, CliForegroundColor.Yellow);
        case 'error':
            return writer.wrapInColor(level, CliForegroundColor.Red);
        default:
            return level;
    }
}

const serverParam: ICliCommandParameterDescriptor = {
    name: 'server',
    description: 'Target a specific server by name',
    required: false,
    type: 'string',
};

const yesParam: ICliCommandParameterDescriptor = {
    name: 'yes',
    aliases: ['y'],
    description: 'Do not ask for confirmation',
    required: false,
    type: 'boolean',
};

/** Statuses a run can have, for `--status`. */
export const RUN_STATUSES = ['running', 'completed', 'failed', 'cancelled', 'timed_out'];

/** Whether a boolean flag is set (`--yes`, `--yes=true`). */
function isSet(value: unknown): boolean {
    return value === true || value === 'true' || value === '';
}

/** A success rate (0..1) as `97.5%`, or `-`. */
export function formatRate(rate: number | null | undefined): string {
    if (rate == null || !Number.isFinite(rate)) return '-';
    const pct = rate * 100;
    return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/**
 * The `-n`/`--limit` of `runs`: a whole number from 1 to 100 (20 when absent),
 * or null when it is not one.
 */
export function parseRunsLimit(value: unknown): number | null {
    if (value === undefined || value === null || value === '') return 20;
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isInteger(n) || n < 1 || n > 100) return null;
    return n;
}

export class CliJobsCommandProcessor implements ICliCommandProcessor {
    command = 'server';

    version = LIBRARY_VERSION;

    extendsProcessor = true;

    description = 'Manage background jobs on connected servers';
    author: ICliCommandAuthor = DefaultLibraryAuthor;
    metadata: CliProcessorMetadata = {
        icon: CliIcon.Gear,
        module: 'server',
    };

    processors?: ICliCommandProcessor[] = [
        {
            command: 'jobs',
            description: 'Manage background jobs on connected servers',
            author: DefaultLibraryAuthor,
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.help.see_control_background_jobs', 'See and control the background jobs that run on connected servers: list them, run one now, pause or stop it, read its history and logs, change its settings, or watch events live. A job is picked by name (any case) or ID and looked up on every connected server; actions apply to each server that has the job, and --server limits a command to one server.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs', t.t('cli.server.jobs.help.same_server_jobs_list', 'Same as server jobs list')],
                    ['server jobs <action> <name|id>', 'info, trigger, pause, resume, stop, cancel, history, logs, edit'],
                    ['server jobs watch', t.t('cli.server.jobs.help.live_job_events', 'Live job events')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs', t.t('cli.server.jobs.help.all_jobs', 'All jobs')],
                    ['server jobs trigger cleanup', t.t('cli.server.jobs.help.run_cleanup_job_now', 'Run the cleanup job now')],
                    ['server jobs history cleanup --status failed', t.t('cli.server.jobs.help.failed_runs', 'Its failed runs')],
                    ['server jobs logs cleanup --server node', t.t('cli.server.jobs.help.last_run_output_node', 'Last run output, on node')],
                ]);
            },
            metadata: {
                icon: CliIcon.Gear,
                module: 'server',
            },
            parameters: [serverParam],
            processors: [
        // list
        {
            command: 'list',
            description: 'List all jobs across connected servers',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.list.help.list_jobs_every_connected', 'List the jobs of every connected server: group, status, schedule, last and next run, and how long the last run took. With several servers, each gets its own table.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs list', t.t('cli.server.jobs.list.help.jobs_all_connected_servers', 'Jobs on all connected servers')],
                    ['server jobs ls --group <name>', t.t('cli.server.jobs.list.help.only_one_group', 'Only one group')],
                    ['server jobs ls --tag <tag> [--tag <tag>]', t.t('cli.server.jobs.list.help.only_tagged', 'Only the jobs that have every tag given')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs ls --server node', t.t('cli.server.jobs.list.help.jobs_node_server', 'Jobs on the node server')],
                    ['server jobs list --group reports', t.t('cli.server.jobs.list.help.jobs_reports_group', 'Jobs in the reports group')],
                    ['server jobs list --tag country:ro --tag bank', t.t('cli.server.jobs.list.help.jobs_tagged', 'Jobs tagged both country:ro and bank')],
                ]);
            },
            aliases: ['ls'],
            parameters: [
                serverParam,
                {
                    name: 'group',
                    description: 'Filter jobs by group',
                    required: false,
                    type: 'string',
                },
                {
                    name: 'tag',
                    description: 'Only jobs that have this tag (repeatable or comma-separated; every tag must match)',
                    required: false,
                    type: 'array',
                },
            ],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleList(cmd, context);
            },
        },
        // info
        {
            command: 'info',
            description: 'Show detailed information about a job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.info.help.show_everything_about_one', 'Show everything about one job: schedule, retries, timeout, overlap policy, the execution running now and the result of the last run. The job is found by name (any case) or ID.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs info <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs info cleanup', t.t('cli.server.jobs.info.help.details_cleanup_job', 'Details of the cleanup job')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleInfo(cmd, context);
            },
        },
        // trigger
        {
            command: 'trigger',
            description: 'Trigger immediate execution of a job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.trigger.help.run_job_now_without', 'Run a job now, without waiting for its next scheduled time. Its schedule does not change.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs trigger <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs trigger cleanup', t.t('cli.server.jobs.trigger.help.run_cleanup_now', 'Run cleanup now')],
                    ['server jobs logs cleanup', t.t('cli.server.jobs.trigger.help.then_read_output', 'Then read its output')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleAction(cmd, context, 'trigger');
            },
        },
        // pause
        {
            command: 'pause',
            description: 'Pause scheduled execution of a job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.pause.help.stop_running_job_schedule', 'Stop running a job on its schedule until it is resumed. Use cancel or stop for a run that is already in progress.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs pause <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs pause cleanup', t.t('cli.server.jobs.pause.help.hold_cleanup', 'Hold cleanup')],
                    ['server jobs resume cleanup', t.t('cli.server.jobs.pause.help.put_back_schedule', 'Put it back on schedule')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleAction(cmd, context, 'pause');
            },
        },
        // resume
        {
            command: 'resume',
            description: 'Resume a paused job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.resume.help.put_paused_job_back', 'Put a paused job back on its schedule.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs resume <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs resume cleanup', t.t('cli.server.jobs.resume.help.run_cleanup_schedule_again', 'Run cleanup on schedule again')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleAction(cmd, context, 'resume');
            },
        },
        // stop
        {
            command: 'stop',
            description: 'Stop a job and cancel current execution if running',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.stop.help.take_job_off_schedule', 'Take a job off its schedule and cancel the run in progress, if there is one.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs stop <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs stop cleanup', t.t('cli.server.jobs.stop.help.stop_cleanup_completely', 'Stop cleanup completely')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleAction(cmd, context, 'stop');
            },
        },
        // cancel
        {
            command: 'cancel',
            description: 'Cancel the current execution of a job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.cancel.help.cancel_run_progress_job', 'Cancel the run in progress of a job. The job stays on its schedule and runs again at the next time.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs cancel <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs cancel cleanup', t.t('cli.server.jobs.cancel.help.abort_current_cleanup_run', 'Abort the current cleanup run')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleAction(cmd, context, 'cancel');
            },
        },
        // history
        {
            command: 'history',
            description: 'Show execution history for a job',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.history.help.list_past_runs_job', 'List the past runs of a job: status, start time, duration, retry attempt and the start of the error message. Use the short ID with logs --exec to read the output of one run.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs history <name|id>', t.t('cli.server.jobs.history.help.last_20_runs', 'The last 20 runs')],
                    ['server jobs history <name|id> --limit <n> --offset <n>', t.t('cli.server.jobs.history.help.page_through_older_runs', 'Page through older runs')],
                    ['server jobs history clear <name|id> [--status <s>] [--yes]', t.t('cli.server.jobs.history.help.clear_runs', 'Delete the finished runs of a job (only those with --status)')],
                    ['server jobs history rm <name|id> <run-id> [--yes]', t.t('cli.server.jobs.history.help.rm_run', 'Delete one run (its ID, or the short ID from history)')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs history cleanup --status failed', t.t('cli.server.jobs.history.help.only_failed_runs', 'Only failed runs')],
                    ['server jobs history cleanup --limit 5', t.t('cli.server.jobs.history.help.last_5_runs', 'The last 5 runs')],
                    ['server jobs history clear cleanup --status failed', t.t('cli.server.jobs.history.help.clear_failed_runs', 'Delete the failed runs of cleanup')],
                    ['server jobs history rm cleanup 3f2a9c1e --yes', t.t('cli.server.jobs.history.help.rm_run_no_prompt', 'Delete one run without asking')],
                ]);
                context.writer.writeln();
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.history.help.delete_note', 'clear and rm ask for confirmation unless --yes is given. Running runs are never deleted. Deleting runs needs jobs:manage on a protected server.'),
                );
            },
            valueRequired: true,
            parameters: [
                serverParam,
                {
                    name: 'limit',
                    description: 'Number of entries to show (default 20)',
                    required: false,
                    type: 'number',
                    defaultValue: 20,
                },
                {
                    name: 'offset',
                    description: 'Offset for pagination',
                    required: false,
                    type: 'number',
                    defaultValue: 0,
                },
                {
                    name: 'status',
                    description: 'Filter by execution status',
                    required: false,
                    type: 'string',
                },
                yesParam,
            ],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleHistory(cmd, context);
            },
        },
        // logs
        {
            command: 'logs',
            description: 'Show logs from the latest or a specific execution',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.logs.help.print_log_entries_latest', 'Print the log entries of the latest run of a job, or of one run picked by its execution ID (from history).'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs logs <name|id>', t.t('cli.server.jobs.logs.help.logs_latest_run', 'Logs of the latest run')],
                    ['server jobs logs <name|id> --exec <id>', t.t('cli.server.jobs.logs.help.logs_one_run', 'Logs of one run')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs logs cleanup', t.t('cli.server.jobs.logs.help.what_last_cleanup_run', 'What the last cleanup run printed')],
                ]);
            },
            valueRequired: true,
            parameters: [
                serverParam,
                {
                    name: 'exec',
                    description: 'Specific execution ID to show logs for',
                    required: false,
                    type: 'string',
                },
            ],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleLogs(cmd, context);
            },
        },
        // edit
        {
            command: 'edit',
            description: 'Interactively edit job settings',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.edit.help.change_job_step_step', 'Change a job step by step: description, group, cron schedule or interval, max retries, timeout and overlap policy (skip, queue or cancel). Press Enter to keep a value and Ctrl+C or Escape to cancel; nothing changes until you confirm. A job on several servers needs --server.'),
                );
                context.writer.writeln();
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.edit.help.max_concurrent_runs', 'Max concurrent runs: how many runs of the job may go at the same time (1 by default). When that many are running, the overlap policy decides what happens to the next one.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs edit <name|id>', ''],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs edit cleanup', t.t('cli.server.jobs.edit.help.edit_cleanup_server_has', 'Edit cleanup on the server that has it')],
                ]);
            },
            valueRequired: true,
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleEdit(cmd, context);
            },
        },
        // runs
        {
            command: 'runs',
            description: 'List recent runs across all jobs',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.runs.help.list_runs_all_jobs', 'List the latest runs of every job, newest first: job, run ID, status, start time, duration, retry attempt and the start of the error message. --job keeps the runs of one job (name or ID), --status those with one status.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs runs', t.t('cli.server.jobs.runs.help.last_20_runs', 'The last 20 runs of every job')],
                    ['server jobs runs [--job <name|id>] [--status <s>] [-n <count>]', t.t('cli.server.jobs.runs.help.filtered', 'Filtered; -n from 1 to 100')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs runs --status failed', t.t('cli.server.jobs.runs.help.failed_runs', 'Recent failures of any job')],
                    ['server jobs runs --job cleanup -n 5', t.t('cli.server.jobs.runs.help.cleanup_runs', 'The last 5 runs of cleanup')],
                ]);
            },
            parameters: [
                serverParam,
                {
                    name: 'job',
                    description: 'Only the runs of this job (name or ID)',
                    required: false,
                    type: 'string',
                },
                {
                    name: 'status',
                    description: `Only runs with this status (${RUN_STATUSES.join(', ')})`,
                    required: false,
                    type: 'string',
                },
                {
                    name: 'limit',
                    aliases: ['n'],
                    description: 'Number of runs to show (1-100, default 20)',
                    required: false,
                    type: 'number',
                },
            ],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleRuns(cmd, context);
            },
        },
        // stats
        {
            command: 'stats',
            description: 'Show run statistics of the last 24 hours',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.stats.help.show_stats', 'Show how the jobs ran in the last 24 hours: runs, successes, failures, cancellations, success rate and durations (average and 95th percentile), in total and per job.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs stats', t.t('cli.server.jobs.stats.help.all_servers', 'Statistics of every connected server')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs stats --server node', t.t('cli.server.jobs.stats.help.node_only', 'Only the node server')],
                ]);
            },
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleStats(cmd, context);
            },
        },
        // watch
        {
            command: 'watch',
            description: 'Live view of job events via WebSocket',
            writeDescription: (context: ICliExecutionContext) => {
                const t = context.translator;
                writeWrapped(
                    context,
                    t.t('cli.server.jobs.watch.help.follow_job_events_they', 'Follow job events as they happen (started, completed, failed and so on) on every connected server, one line per event. Press Ctrl+C to stop.'),
                );
                context.writer.writeln();
                writeUsage(context, [
                    ['server jobs watch', t.t('cli.server.jobs.watch.help.events_all_connected_servers', 'Events from all connected servers')],
                ]);
                context.writer.writeln();
                writeExamples(context, [
                    ['server jobs watch --server node', t.t('cli.server.jobs.watch.help.only_events_node', 'Only events from node')],
                ]);
            },
            parameters: [serverParam],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                await this.handleWatch(cmd, context);
            },
        },
            ] as ICliCommandChildProcessor[],
            processCommand: async (
                cmd: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                // Default action: list jobs
                await this.handleList(cmd, context);
            },
        } as any,
    ];

    async processCommand(
        _cmd: CliProcessCommand,
        _context: ICliExecutionContext,
    ): Promise<void> {
        // Not called — this processor extends 'server' and delegates to child processors
    }

    // ── List ──────────────────────────────────────────────────────────

    private async handleList(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo(
                'No connected servers. Use "server list" to check connections.',
            );
            return;
        }

        const groupFilter = cmd.args['group'] as string | undefined;
        const tagFilter = parseTagArgs(cmd.args['tag']);
        const multiServer = services.length > 1;

        for (const { name, service } of services) {
            try {
                let jobs = await service.listJobs(tagFilter);
                if (groupFilter) {
                    jobs = jobs.filter(
                        (j) =>
                            j.group?.toLowerCase() ===
                            groupFilter.toLowerCase(),
                    );
                }

                if (multiServer) {
                    context.writer.writeln(
                        context.writer.wrapInColor(
                            `Server: ${name}`,
                            CliForegroundColor.Cyan,
                        ),
                    );
                }

                if (jobs.length === 0) {
                    context.writer.writeInfo('  No jobs found.');
                    continue;
                }

                // The Tags column only when a job has tags (older servers send none)
                const showTags = jobs.some((j) => (j.tags?.length ?? 0) > 0);
                const headers: (string | CliViewColumn)[] = [
                    'Name',
                    { header: 'Group', optional: true },
                    ...(showTags ? [{ header: 'Tags', truncate: 'end' as const, optional: true }] : []),
                    'Status',
                    { header: 'Schedule', truncate: 'end' },
                    { header: 'Last Run', optional: true },
                    { header: 'Next Run', optional: true },
                    { header: 'Duration', align: 'right', optional: true },
                ];
                const rows: CliViewCell[][] = jobs.map((j) => [
                    j.name,
                    j.group ?? '-',
                    ...(showTags ? [formatTags(j.tags)] : []),
                    statusCell(j.status),
                    j.schedule ?? (formatSpan(j.interval) ? `every ${formatSpan(j.interval)}` : '-'),
                    formatRelativeTime(j.lastRunAt),
                    formatRelativeTime(j.nextRunAt),
                    formatDuration(j.lastRunDuration),
                ]);

                await context.view.table(headers, rows);
            } catch (e: any) {
                context.writer.writeError(
                    `Failed to list jobs on ${name}: ${stripControlChars(e.message)}`,
                );
            }
        }
    }

    // ── Info ──────────────────────────────────────────────────────────

    private async handleInfo(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const nameOrId = joinShellWords(cmd.value ?? '');
        if (!nameOrId) {
            context.writer.writeError('Usage: server jobs info <id|name>');
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const matches = await findJobOnServers(context, services, nameOrId);
        for (const { name, job } of matches) {
            if (services.length > 1) {
                writeServerHeader(context, name);
            }

            const lines: [string, CliViewCell][] = [
                ['ID', job.id],
                ['Name', stripControlChars(job.name)],
                ['Description', job.description],
                ['Group', job.group ?? '-'],
                ['Tags', formatTags(job.tags)],
                ['Status', statusCell(job.status)],
                [
                    'Schedule',
                    job.schedule ??
                        (formatSpan(job.interval) ? `every ${formatSpan(job.interval)}` : '-'),
                ],
                ['Max Retries', String(job.maxRetries)],
                ['Timeout', formatSpan(job.timeout) ?? 'none'],
                ['Overlap Policy', job.overlapPolicy],
                ['Max Concurrent Runs', String(job.maxConcurrentRuns ?? 1)],
                [
                    'Running',
                    job.runningExecutionIds && job.runningExecutionIds.length > 1
                        ? `${formatRunning(job)}: ${job.runningExecutionIds.join(', ')}`
                        : formatRunning(job) && job.currentExecutionId
                          ? `${formatRunning(job)} (${job.currentExecutionId})`
                          : (formatRunning(job) ?? 'none'),
                ],
                ['Next Run', formatRelativeTime(job.nextRunAt)],
                ['Last Run', formatRelativeTime(job.lastRunAt)],
                [
                    'Last Run Status',
                    job.lastRunStatus ? statusCell(job.lastRunStatus) : '-',
                ],
                ['Last Run Duration', formatDuration(job.lastRunDuration)],
            ];

            await context.view.keyValue(lines);
        }
    }

    // ── Action (trigger/pause/resume/stop/cancel) ────────────────────

    /**
     * Without --server the action applies to every connected server that has
     * the job, each reported on its own line. When several servers have it,
     * a note says so (and how to target one).
     */
    private async handleAction(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
        action: 'trigger' | 'pause' | 'resume' | 'stop' | 'cancel',
    ): Promise<void> {
        const nameOrId = joinShellWords(cmd.value ?? '');
        if (!nameOrId) {
            context.writer.writeError(`Usage: server jobs ${action} <id|name>`);
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const matches = await findJobOnServers(context, services, nameOrId);
        if (matches.length > 1) {
            context.writer.writeInfo(
                `Job "${nameOrId}" is on ${matches.length} servers (${matches.map((m) => m.name).join(', ')}); applying ${action} to each. Use --server <name> to target one.`,
            );
        }

        for (const { name, service, job } of matches) {
            try {
                switch (action) {
                    case 'trigger':
                        await service.triggerJob(job.id);
                        break;
                    case 'pause':
                        await service.pauseJob(job.id);
                        break;
                    case 'resume':
                        await service.resumeJob(job.id);
                        break;
                    case 'stop':
                        await service.stopJob(job.id);
                        break;
                    case 'cancel':
                        await service.cancelJob(job.id);
                        break;
                }

                const serverSuffix =
                    services.length > 1 ? ` on server ${name}` : '';
                context.writer.writeSuccess(
                    `Job "${stripControlChars(job.name)}" ${PAST_TENSE[action] ?? `${action}ed`}${serverSuffix}.`,
                );
            } catch (e: any) {
                context.writer.writeError(
                    `Failed to ${action} job on ${name}: ${stripControlChars(e.message)}`,
                );
            }
        }
    }

    // ── History ──────────────────────────────────────────────────────

    private async handleHistory(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        // `history clear <job>` and `history rm <job> <run-id>`; a lone `clear`
        // or `rm` is the history of a job of that name
        const words = cmd.positionals ?? splitShellWords(cmd.value ?? '');
        const verb = words[0]?.toLowerCase();
        if (words.length > 1 && verb === 'clear') {
            await this.handleHistoryClear(cmd, context, words.slice(1));
            return;
        }
        if (words.length > 1 && (verb === 'rm' || verb === 'delete')) {
            await this.handleHistoryRm(cmd, context, words.slice(1));
            return;
        }

        const nameOrId = joinShellWords(cmd.value ?? '');
        if (!nameOrId) {
            context.writer.writeError('Usage: server jobs history <id|name>');
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const limit = (cmd.args['limit'] as number) ?? 20;
        const offset = (cmd.args['offset'] as number) ?? 0;
        const status = cmd.args['status'] as string | undefined;

        const matches = await findJobOnServers(context, services, nameOrId);
        for (const { name, service, job } of matches) {
            try {
                if (services.length > 1) {
                    writeServerHeader(context, name);
                }

                const history = await service.getHistory(job.id, {
                    limit,
                    offset,
                    status,
                });

                if (history.items.length === 0) {
                    context.writer.writeInfo(
                        `No execution history for "${stripControlChars(job.name)}".`,
                    );
                    continue;
                }

                await context.view.table(
                    [
                        'ID',
                        'Status',
                        { header: 'Started', optional: true },
                        { header: 'Duration', align: 'right' },
                        { header: 'Retry', align: 'right', optional: true },
                        { header: 'Error', truncate: 'end' },
                    ],
                    history.items.map((exec) => [
                        exec.id.substring(0, 8),
                        statusCell(exec.status),
                        formatRelativeTime(exec.startedAt),
                        formatDuration(exec.duration),
                        String(exec.retryAttempt),
                        exec.error ? stripControlChars(exec.error) : '-',
                    ]),
                    {
                        title: `Showing ${history.items.length} of ${history.total} executions for "${stripControlChars(job.name)}":`,
                    },
                );
            } catch (e: any) {
                context.writer.writeError(
                    `Error on server ${name}: ${stripControlChars(e.message)}`,
                );
            }
        }
    }

    // ── Logs ─────────────────────────────────────────────────────────

    private async handleLogs(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const nameOrId = joinShellWords(cmd.value ?? '');
        if (!nameOrId) {
            context.writer.writeError('Usage: server jobs logs <id|name>');
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const execId = cmd.args['exec'] as string | undefined;

        const matches = await findJobOnServers(context, services, nameOrId);
        for (const { name, service, job } of matches) {
            try {
                if (services.length > 1) {
                    writeServerHeader(context, name);
                }

                let execution: JobExecutionDto;

                if (execId) {
                    execution = await service.getExecution(job.id, execId);
                } else {
                    // Get the latest execution
                    const history = await service.getHistory(job.id, {
                        limit: 1,
                    });
                    if (history.items.length === 0) {
                        context.writer.writeInfo(
                            `No executions found for "${stripControlChars(job.name)}".`,
                        );
                        continue;
                    }
                    // Fetch full execution to get logs
                    execution = await service.getExecution(
                        job.id,
                        history.items[0].id,
                    );
                }

                context.writer.writeln(
                    `Logs for "${stripControlChars(job.name)}" execution ${execution.id.substring(0, 8)} (${statusColor(execution.status, context.writer)}):`,
                );

                if (!execution.logs || execution.logs.length === 0) {
                    context.writer.writeInfo('  No log entries.');
                    continue;
                }

                for (const entry of execution.logs) {
                    const ts = new Date(entry.timestamp).toLocaleTimeString();
                    const level = logLevelColor(
                        stripControlChars(entry.level),
                        context.writer,
                    ).padEnd(12);
                    context.writer.writeln(
                        `  ${context.writer.wrapInColor(ts, CliForegroundColor.White)} ${level} ${stripControlChars(entry.message)}`,
                    );
                }
            } catch (e: any) {
                context.writer.writeError(
                    `Error on server ${name}: ${stripControlChars(e.message)}`,
                );
            }
        }
    }

    // ── Edit ─────────────────────────────────────────────────────────

    /**
     * Prompt for each setting; Enter keeps the current value. Ctrl+C or
     * Escape at any prompt (the reader resolves null) cancels the whole edit
     * and nothing is sent. A job on several servers needs --server.
     */
    private async handleEdit(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const nameOrId = joinShellWords(cmd.value ?? '');
        if (!nameOrId) {
            context.writer.writeError('Usage: server jobs edit <id|name>');
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const matches = await findJobOnServers(context, services, nameOrId);
        if (matches.length === 0) {
            return;
        }
        if (matches.length > 1) {
            context.writer.writeError(
                `Job "${nameOrId}" is on ${matches.length} servers (${matches.map((m) => m.name).join(', ')}). Use --server <name> to choose the one to edit.`,
            );
            return;
        }

        const { name, service, job } = matches[0];
        const cancelled = () => {
            context.writer.writeInfo('Edit cancelled.');
        };
        const aborted = () => !!context.signal?.aborted;

        try {
            // Everything a server supplied is shown without control characters.
            const clean = (v: unknown): string => stripControlChars(String(v ?? ''));
            const currentSchedule = clean(job.schedule);
            const currentTags = formatTags(job.tags?.map((t) => stripControlChars(t)));
            const wholeAtLeast = (label: string, least: number) => (v: unknown) =>
                v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= least)
                    ? null
                    : `${label} must be a whole number of at least ${least}.`;

            if (aborted()) return cancelled();
            const answers = await context.reader.readForm(`Edit job "${clean(job.name)}"`, [
                { name: 'description', label: 'Description', kind: 'text', default: clean(job.description), help: `On server ${name}. Enter keeps a value; nothing changes until you confirm.` },
                { name: 'group', label: 'Group', kind: 'text', default: clean(job.group), placeholder: 'none' },
                { name: 'tags', label: 'Tags', kind: 'text', default: currentTags === '-' ? '' : currentTags, placeholder: 'comma-separated; empty clears', help: 'Comma-separated tags; empty (or -) clears them.' },
                { name: 'schedule', label: 'Cron schedule', kind: 'text', default: currentSchedule, placeholder: 'none' },
                {
                    name: 'interval',
                    label: 'Interval',
                    kind: 'text',
                    default: clean(formatSpan(job.interval)),
                    placeholder: 'e.g. 30s, 5m',
                    // A new schedule replaces the interval, as the old prompts skipped it then.
                    when: (v) => String(v['schedule'] ?? '').trim() === currentSchedule,
                },
                { name: 'maxRetries', label: 'Max retries', kind: 'number', default: job.maxRetries, min: 0, validate: wholeAtLeast('Max retries', 0) },
                { name: 'timeout', label: 'Timeout', kind: 'text', default: clean(formatSpan(job.timeout)), placeholder: 'e.g. 5m, 1h' },
                {
                    name: 'overlapPolicy',
                    label: 'Overlap policy',
                    kind: 'select',
                    default: String(job.overlapPolicy ?? 'skip').toLowerCase(),
                    options: [
                        { label: 'skip', value: 'skip', description: 'drop the new run' },
                        { label: 'queue', value: 'queue', description: 'run it when the current one ends' },
                        { label: 'cancel', value: 'cancel', description: 'stop the current run' },
                    ],
                },
                { name: 'maxConcurrentRuns', label: 'Max concurrent runs', kind: 'number', default: job.maxConcurrentRuns ?? 1, min: 1, validate: wholeAtLeast('Max concurrent runs', 1) },
            ]);
            if (answers == null || aborted()) return cancelled();

            const update: UpdateJobRequest = {};
            const text = (key: string): string => String(answers[key] ?? '').trim();
            const changed = (key: string, current: string): boolean => text(key) !== current.trim();
            // The changed fields as `<Label>: <old> → <new>` (nothing shown as –), printed before asking to apply
            const changes: string[] = [];
            const note = (label: string, before: unknown, after: unknown): void => {
                const show = (v: unknown): string => {
                    const t = clean(v).trim();
                    return t === '' || t === '-' ? '–' : t;
                };
                changes.push(`${label}: ${show(before)} → ${show(after)}`);
            };

            if (text('description') && changed('description', clean(job.description))) { update.description = text('description'); note('Description', job.description, update.description); }
            if (text('group') && changed('group', clean(job.group))) { update.group = text('group'); note('Group', job.group, update.group); }
            if (changed('tags', currentTags === '-' ? '' : currentTags)) {
                const cleared = text('tags') === '' || text('tags') === '-';
                if (!cleared) {
                    update.tags = parseTagArgs(text('tags'));
                    note('Tags', currentTags, update.tags.join(', '));
                } else if (job.tags?.length) {
                    update.tags = null;
                    note('Tags', currentTags, '');
                }
            }
            if (text('schedule') && changed('schedule', currentSchedule)) { update.schedule = text('schedule'); note('Cron schedule', currentSchedule, update.schedule); }
            if ('interval' in answers && text('interval') && changed('interval', clean(formatSpan(job.interval)))) { update.interval = text('interval'); note('Interval', formatSpan(job.interval), update.interval); }
            if (typeof answers['maxRetries'] === 'number' && answers['maxRetries'] !== job.maxRetries) { update.maxRetries = answers['maxRetries']; note('Max retries', job.maxRetries, update.maxRetries); }
            if (text('timeout') && changed('timeout', clean(formatSpan(job.timeout)))) { update.timeout = text('timeout'); note('Timeout', formatSpan(job.timeout), update.timeout); }
            if (text('overlapPolicy') && text('overlapPolicy') !== String(job.overlapPolicy ?? 'skip').toLowerCase()) { update.overlapPolicy = text('overlapPolicy'); note('Overlap policy', String(job.overlapPolicy ?? 'skip').toLowerCase(), update.overlapPolicy); }
            if (typeof answers['maxConcurrentRuns'] === 'number' && answers['maxConcurrentRuns'] !== (job.maxConcurrentRuns ?? 1)) { update.maxConcurrentRuns = answers['maxConcurrentRuns']; note('Max concurrent runs', job.maxConcurrentRuns ?? 1, update.maxConcurrentRuns); }

            // Check if anything changed
            if (Object.keys(update).length === 0) {
                context.writer.writeInfo('No changes made.');
                return;
            }

            for (const line of changes) context.writer.writeln(line);

            // Confirm (null when cancelled, false when declined)
            const confirm = aborted()
                ? null
                : await context.reader.readConfirm('Apply changes?');
            if (!confirm || aborted()) return cancelled();

            await service.updateJob(job.id, update);
            context.writer.writeSuccess(
                `Job "${stripControlChars(job.name)}" updated successfully.`,
            );
        } catch (e: any) {
            context.writer.writeError(`Error on server ${name}: ${stripControlChars(e.message)}`);
        }
    }

    // ── History clear / rm ───────────────────────────────────────────

    /**
     * Asks before deleting unless --yes. True to go on; false (after saying
     * so) when the user declines or cancels.
     */
    private async confirmDelete(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
        question: string,
    ): Promise<boolean> {
        if (isSet(cmd.args['yes']) || isSet(cmd.args['y'])) return true;
        const answer = await context.reader.readConfirm(question, false);
        if (!answer) {
            context.writer.writeInfo('Cancelled. Nothing was deleted.');
            return false;
        }
        return true;
    }

    private async handleHistoryClear(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
        words: string[],
    ): Promise<void> {
        const nameOrId = words.join(' ');
        const status = cmd.args['status'] as string | undefined;
        if (status !== undefined && !RUN_STATUSES.includes(String(status))) {
            context.writer.writeError(
                `Unknown status "${status}". Use one of: ${RUN_STATUSES.join(', ')}.`,
            );
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const matches = await findJobOnServers(context, services, nameOrId);
        for (const { name, service, job } of matches) {
            const where = services.length > 1 ? ` on server ${name}` : '';
            const which = status ? `${status} runs` : 'finished runs';
            if (!(await this.confirmDelete(cmd, context, `Delete the ${which} of job "${stripControlChars(job.name)}"${where}?`))) {
                return;
            }
            try {
                const deleted = await service.clearHistory(job.id, status);
                context.writer.writeSuccess(
                    deleted === 0
                        ? `No ${which} of "${stripControlChars(job.name)}" to delete${where}.`
                        : `Deleted ${deleted} ${deleted === 1 ? 'run' : 'runs'} of "${stripControlChars(job.name)}"${where}.`,
                );
            } catch (e: any) {
                context.writer.writeError(`Failed to clear history on ${name}: ${stripControlChars(e.message)}`);
            }
        }
    }

    private async handleHistoryRm(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
        words: string[],
    ): Promise<void> {
        if (words.length < 2) {
            context.writer.writeError('Usage: server jobs history rm <name|id> <run-id>');
            return;
        }
        const runId = words[words.length - 1];
        const nameOrId = words.slice(0, -1).join(' ');

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const matches = await findJobOnServers(context, services, nameOrId);
        for (const { name, service, job } of matches) {
            const where = services.length > 1 ? ` on server ${name}` : '';
            try {
                const execId = await resolveRunId(service, job.id, runId);
                if (execId === null) {
                    context.writer.writeError(
                        `Run ID "${runId}" matches several runs of "${stripControlChars(job.name)}"${where}; give more characters.`,
                    );
                    continue;
                }
                if (!(await this.confirmDelete(cmd, context, `Delete run ${execId} of job "${stripControlChars(job.name)}"${where}?`))) {
                    return;
                }
                await service.deleteRun(job.id, execId);
                context.writer.writeSuccess(`Deleted run ${execId} of "${stripControlChars(job.name)}"${where}.`);
            } catch (e: any) {
                context.writer.writeError(`Failed to delete the run on ${name}: ${stripControlChars(e.message)}`);
            }
        }
    }

    // ── Runs ─────────────────────────────────────────────────────────

    private async handleRuns(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const limit = parseRunsLimit(cmd.args['limit'] ?? cmd.args['n']);
        if (limit === null) {
            context.writer.writeError('-n must be a whole number from 1 to 100.');
            return;
        }
        const status = cmd.args['status'] as string | undefined;
        if (status !== undefined && !RUN_STATUSES.includes(String(status))) {
            context.writer.writeError(
                `Unknown status "${status}". Use one of: ${RUN_STATUSES.join(', ')}.`,
            );
            return;
        }
        const jobArg = cmd.args['job'];
        if (jobArg === true || (typeof jobArg === 'string' && !jobArg.trim())) {
            context.writer.writeError('--job needs a job name or ID.');
            return;
        }

        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        // With --job, only the servers that have the job, each with its ID there
        const targets: { name: string; service: CliJobsService; jobIds?: string[] }[] =
            jobArg === undefined
                ? services
                : (await findJobOnServers(context, services, String(jobArg))).map((m) => ({
                      name: m.name,
                      service: m.service,
                      jobIds: [m.job.id],
                  }));

        for (const { name, service, jobIds } of targets) {
            try {
                if (services.length > 1) {
                    writeServerHeader(context, name);
                }
                const result = await service.listRuns({ jobIds, status, limit });
                if (result.items.length === 0) {
                    context.writer.writeInfo('No runs found.');
                    continue;
                }
                await context.view.table(
                    [
                        'Job',
                        'ID',
                        'Status',
                        { header: 'Started', optional: true },
                        { header: 'Duration', align: 'right' },
                        { header: 'Retry', align: 'right', optional: true },
                        { header: 'Error', truncate: 'end' },
                    ],
                    result.items.map((exec) => [
                        stripControlChars(exec.jobName ?? exec.jobId),
                        exec.id.substring(0, 8),
                        statusCell(exec.status),
                        formatRelativeTime(exec.startedAt),
                        formatDuration(exec.duration),
                        String(exec.retryAttempt ?? 0),
                        exec.error ? stripControlChars(exec.error) : '-',
                    ]),
                    { title: `Showing ${result.items.length} of ${result.total} runs:` },
                );
            } catch (e: any) {
                context.writer.writeError(`Failed to list runs on ${name}: ${stripControlChars(e.message)}`);
            }
        }
    }

    // ── Stats ────────────────────────────────────────────────────────

    private async handleStats(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const services = getServices(context, cmd.args);
        if (services.length === 0) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        for (const { name, service } of services) {
            try {
                if (services.length > 1) {
                    writeServerHeader(context, name);
                }
                const stats = await service.getStats();
                if (!stats?.totals || stats.totals.total === 0) {
                    context.writer.writeInfo('No runs in the last 24 hours.');
                    continue;
                }
                const totals = stats.totals;
                const lines: [string, string][] = [
                    ['Runs', String(totals.total)],
                    ['Succeeded', String(totals.succeeded)],
                    ['Failed', String(totals.failed)],
                    ['Cancelled', String(totals.cancelled)],
                    ['Running', String(totals.running)],
                    ['Success Rate', formatRate(totals.successRate)],
                    ['Avg Duration', formatDuration(totals.avgDuration ?? undefined)],
                    ['P95 Duration', formatDuration(totals.p95Duration ?? undefined)],
                    ['Last Failure', formatRelativeTime(totals.lastFailureAt ?? undefined)],
                ];
                await context.view.keyValue(lines, { title: 'Last 24 hours:' });
                const jobs = (stats.jobs ?? []).filter((j) => j.total > 0);
                if (jobs.length > 0) {
                    await context.view.table(
                        [
                            'Job',
                            { header: 'Runs', align: 'right' },
                            { header: 'Succeeded', align: 'right', optional: true },
                            { header: 'Failed', align: 'right' },
                            { header: 'Cancelled', align: 'right', optional: true },
                            { header: 'Success', align: 'right' },
                            { header: 'Avg', align: 'right', optional: true },
                            { header: 'P95', align: 'right', optional: true },
                        ],
                        jobs.map((j) => statsRow(stripControlChars(j.jobName ?? j.jobId), j)),
                    );
                }
            } catch (e: any) {
                context.writer.writeError(`Failed to read statistics on ${name}: ${stripControlChars(e.message)}`);
            }
        }
    }

    // ── Watch ────────────────────────────────────────────────────────

    /**
     * Stream job events until Ctrl+C (context.onAbort / context.signal) or
     * until every watched server has closed its connection. On exit the
     * sockets are closed and every subscription and listener is removed.
     */
    private async handleWatch(
        cmd: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const manager = context.services.getRequired<any>('cli-server-manager');
        if (!manager || !manager.connections) {
            context.writer.writeInfo('No connected servers.');
            return;
        }

        const targetServer = cmd.args['server'] as string | undefined;
        const targets: [string, any][] = [];
        for (const [serverName, connection] of manager.connections as Map<
            string,
            any
        >) {
            if (targetServer && serverName !== targetServer) continue;
            if (!connection.connected) continue;
            targets.push([serverName, connection]);
        }

        if (targets.length === 0) {
            context.writer.writeInfo(
                targetServer
                    ? `Server "${targetServer}" is not connected.`
                    : 'No connected servers.',
            );
            return;
        }

        context.writer.writeln(
            context.writer.wrapInColor(
                'Watching job events... (press Ctrl+C to stop)',
                CliForegroundColor.Cyan,
            ),
        );
        context.writer.writeln('');

        const open = new Set<WebSocket>();
        let stopped = false;
        let reason = 'aborted' as 'aborted' | 'closed';
        let resolveDone!: () => void;
        const done = new Promise<void>((resolve) => (resolveDone = resolve));

        const closeSocket = (ws: WebSocket) => {
            ws.onmessage = null;
            ws.onerror = null;
            ws.onclose = null;
            try {
                ws.close();
            } catch {
                // ignore
            }
        };

        const onAbortSignal = () => stop('aborted');
        const abortSub = context.onAbort?.subscribe(onAbortSignal);
        context.signal?.addEventListener('abort', onAbortSignal);

        function stop(why: 'aborted' | 'closed'): void {
            if (stopped) return;
            stopped = true;
            reason = why;
            abortSub?.unsubscribe();
            context.signal?.removeEventListener('abort', onAbortSignal);
            for (const ws of open) closeSocket(ws);
            open.clear();
            resolveDone();
        }

        if (context.signal?.aborted) {
            stop('aborted');
        }

        const multiServer = targets.length > 1;
        for (const [serverName, connection] of targets) {
            if (stopped) break;

            const config = connection.config;
            const baseUrl = config.url.endsWith('/')
                ? config.url.slice(0, -1)
                : config.url;

            try {
                const wsUrl = await resolveServerWebSocketUrl(
                    context.services,
                    serverName,
                    baseUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') + '/ws/v1/qd/events',
                    config.headers,
                );
                // Ctrl+C while the URL was being resolved
                if (stopped) break;

                const ws = new WebSocket(wsUrl);
                open.add(ws);

                ws.onmessage = (event) => {
                    if (stopped) return;
                    try {
                        const data = JSON.parse(event.data);
                        if (
                            !data.type ||
                            !data.type.startsWith('job:')
                        ) {
                            return;
                        }

                        const ts = new Date().toLocaleTimeString();
                        const serverPrefix = multiServer
                            ? context.writer.wrapInColor(
                                  `[${serverName}] `,
                                  CliForegroundColor.Cyan,
                              )
                            : '';

                        let detail = '';
                        if (data.jobId) {
                            detail += ` jobId=${stripControlChars(data.jobId)}`;
                        }
                        if (data.executionId) {
                            detail += ` execId=${stripControlChars(String(data.executionId).substring(0, 8))}`;
                        }
                        if (data.duration != null) {
                            detail += ` duration=${formatDuration(data.duration)}`;
                        }
                        if (data.error) {
                            detail += ` error="${stripControlChars(data.error)}"`;
                        }

                        const eventType = statusColor(
                            stripControlChars(String(data.type).replace('job:', '')),
                            context.writer,
                        );

                        context.writer.writeln(
                            `${context.writer.wrapInColor(ts, CliForegroundColor.White)} ${serverPrefix}${eventType}${detail}`,
                        );
                    } catch {
                        // ignore malformed messages
                    }
                };

                ws.onerror = () => {
                    if (stopped) return;
                    context.writer.writeError(
                        `WebSocket error on server ${serverName}`,
                    );
                };

                ws.onclose = () => {
                    if (stopped || !open.delete(ws)) return;
                    context.writer.writeWarning(
                        `Connection to server ${serverName} closed.`,
                    );
                    if (open.size === 0) {
                        stop('closed');
                    }
                };
            } catch (e: any) {
                context.writer.writeError(
                    `Failed to connect to ${serverName}: ${stripControlChars(e.message)}`,
                );
            }
        }

        // Nothing to wait for: every connection failed to open
        if (!stopped && open.size === 0) {
            stop('closed');
        }

        await done;

        context.writer.writeln('');
        context.writer.writeInfo(
            reason === 'closed'
                ? 'Stopped watching job events: no server connection left.'
                : 'Stopped watching job events.',
        );
    }
}

/** Past tense of the job actions, for the confirmation message. */
const PAST_TENSE: Record<string, string> = {
    trigger: 'triggered',
    pause: 'paused',
    resume: 'resumed',
    stop: 'stopped',
    cancel: 'cancelled',
};

/** A row of the per-job statistics table. */
function statsRow(job: string, s: JobRunSummaryDto): string[] {
    return [
        job,
        String(s.total),
        String(s.succeeded),
        String(s.failed),
        String(s.cancelled),
        formatRate(s.successRate),
        formatDuration(s.avgDuration ?? undefined),
        formatDuration(s.p95Duration ?? undefined),
    ];
}

/**
 * The full ID of a run from its ID or a prefix of it (the short ID `history`
 * shows), looked up among the job's latest 100 runs. An ID that matches none
 * is returned as given (the server answers whether it exists); null when the
 * prefix matches several runs.
 */
export async function resolveRunId(
    service: CliJobsService,
    jobId: string,
    runId: string,
): Promise<string | null> {
    const history = await service.getHistory(jobId, { limit: 100 });
    const items = history?.items ?? [];
    if (items.some((r) => r.id === runId)) return runId;
    const lower = runId.toLowerCase();
    const found = items.filter((r) => r.id.toLowerCase().startsWith(lower));
    if (found.length === 1) return found[0].id;
    if (found.length > 1) return null;
    return runId;
}
