import {
    CliViewCell,
    CliViewStatus,
    ICliExecutionContext,
} from '@qodalis/cli-core';

/** `0.4s`, `17s`, `1m 17s`, `2h 05m`: how long something ran or has been running. */
export function formatDuration(ms: number): string {
    const total = Math.max(0, ms);
    if (total < 1000) return `${(Math.floor(total / 100) / 10).toFixed(1)}s`;
    const seconds = Math.floor(total / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** Clock time of a date, `HH:MM:SS`. */
export function formatClock(date: Date | number): string {
    const d = new Date(date);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** The status word and badge of a service: running, done, failed, stopped or pending. */
const SERVICE_BADGE: Record<string, CliViewStatus> = {
    running: 'running',
    done: 'success',
    failed: 'error',
    stopped: 'off',
    pending: 'pending',
};

export const serviceStatusCell = (status: string): CliViewCell =>
    SERVICE_BADGE[status]
        ? { text: status, status: SERVICE_BADGE[status] }
        : status;

/** The status word and badge of a process of `ps`. */
const PROCESS_BADGE: Record<string, [string, CliViewStatus]> = {
    running: ['running', 'running'],
    completed: ['done', 'success'],
    failed: ['failed', 'error'],
    killed: ['killed', 'off'],
};

export const processStatusCell = (status: string, exitCode?: number): CliViewCell =>
    // A process that completed with a non-zero exit code failed
    status === 'completed' && exitCode
        ? { text: 'failed', status: 'error' }
        : PROCESS_BADGE[status]
        ? { text: PROCESS_BADGE[status][0], status: PROCESS_BADGE[status][1] }
        : status;

/** `true` when nobody watches the output: it goes into a pipe, a file or `$(...)`. No footers or hints then. */
export const isCaptured = (context: ICliExecutionContext): boolean =>
    (context.writer as unknown as { muted?: boolean }).muted === true;

/** `2 running · 1 done`: the groups that are not zero. */
export function summarize(counts: [number, string][]): string {
    return counts
        .filter(([n]) => n > 0)
        .map(([n, word]) => `${n} ${word}`)
        .join(' · ');
}

/** A muted line: the summary under a table. */
export const muted = (text: string): string => `\x1b[90m${text}\x1b[0m`;

/** A translated text with an English fallback; `{name}` style placeholders are filled from `params`. */
export function tr(
    context: ICliExecutionContext,
    key: string,
    fallback: string,
    params?: Record<string, string | number>,
): string {
    return context.translator.t(key, fallback, params);
}
