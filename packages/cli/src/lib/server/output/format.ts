import { CliServerColumnType } from '@qodalis/cli-core';

/**
 * Plain-text formatting of typed cells (output v2, spec section 5): the same
 * text the servers write when they downgrade a table for a v1 client. The
 * client shows bytes and durations this way too.
 */

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** `512 B`, `1.0 KB`, `1.5 MB`: base 1024, one decimal truncated, TB is the last unit. */
export function formatBytes(bytes: number): string {
    if (Math.abs(bytes) < 1024) return `${bytes} B`;
    let value = bytes;
    let unit = 0;
    while (Math.abs(value) >= 1024 && unit < BYTE_UNITS.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${(Math.floor(value * 10) / 10).toFixed(1)} ${BYTE_UNITS[unit]}`;
}

/** `250 ms`, `1.5 s`, `12 s`, `5m 3s`, `2h 5m`, `3d 4h` from milliseconds; parts are floored. */
export function formatDuration(ms: number): string {
    if (ms < 1000) return `${Math.floor(ms)} ms`;
    if (ms < 60_000) return `${Math.floor(ms / 100) / 10} s`;
    const totalSeconds = Math.floor(ms / 1000);
    if (ms < 3_600_000) return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (ms < 86_400_000) return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
    const totalHours = Math.floor(totalMinutes / 60);
    return `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`;
}

function isLinkObject(value: unknown): value is { text?: string; url: string } {
    return !!value && typeof value === 'object' && typeof (value as { url?: unknown }).url === 'string';
}

/**
 * The plain text of a raw cell value: what a v1 client and MCP see.
 * `null` and missing values are empty; a value of the wrong JSON type is
 * `String(value)`.
 */
export function formatCellPlain(type: CliServerColumnType | string | undefined, value: unknown): string {
    if (value === null || value === undefined) return '';
    switch (type) {
        case 'number':
            return String(value);
        case 'bytes':
            return typeof value === 'number' ? formatBytes(value) : String(value);
        case 'duration':
            return typeof value === 'number' ? formatDuration(value) : String(value);
        case 'bool':
            return typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
        case 'link':
            if (typeof value === 'string') return value;
            if (isLinkObject(value)) return value.text ? `${value.text} (${value.url})` : value.url;
            return String(value);
        case 'tags':
            return Array.isArray(value) ? value.map((v) => String(v)).join(', ') : String(value);
        default:
            return typeof value === 'string' ? value : String(value);
    }
}

/** A locale `Intl` accepts: the CLI's language, else English. */
export function safeLocale(locale: string | undefined): string {
    if (!locale) return 'en';
    try {
        return Intl.getCanonicalLocales(locale)[0] ?? 'en';
    } catch {
        return 'en';
    }
}

/** A number grouped by the locale (`1,234.5` in English, `1.234,5` in German). */
export function formatNumber(value: number, locale: string): string {
    try {
        return new Intl.NumberFormat(safeLocale(locale), { maximumFractionDigits: 20 }).format(value);
    } catch {
        return String(value);
    }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * An ISO 8601 time relative to `now` in the locale (`3 minutes ago`, `in 2
 * hours`); older (or further ahead) than 30 days: the date. Text that is not a
 * date is returned as is.
 */
export function formatRelativeTime(iso: string, locale: string, now: number = Date.now()): string {
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return iso;
    const lang = safeLocale(locale);
    const diff = time - now;
    const abs = Math.abs(diff);
    if (abs > 30 * DAY) return formatAbsoluteTime(iso, lang, true);
    try {
        const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
        if (abs < MINUTE) return rtf.format(Math.trunc(diff / SECOND), 'second');
        if (abs < HOUR) return rtf.format(Math.trunc(diff / MINUTE), 'minute');
        if (abs < DAY) return rtf.format(Math.trunc(diff / HOUR), 'hour');
        return rtf.format(Math.trunc(diff / DAY), 'day');
    } catch {
        return iso;
    }
}

/** An ISO 8601 time as the locale writes it (date and time, or the date only). */
export function formatAbsoluteTime(iso: string, locale: string, dateOnly = false): string {
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return iso;
    try {
        const date = new Date(time);
        return dateOnly
            ? date.toLocaleDateString(safeLocale(locale))
            : date.toLocaleString(safeLocale(locale));
    } catch {
        return iso;
    }
}
