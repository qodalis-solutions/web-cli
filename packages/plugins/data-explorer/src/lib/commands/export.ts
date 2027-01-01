import { ICliFileTransferService, ICliFileTransferService_TOKEN } from '@qodalis/cli-core';
import { exportRows } from '../api';
import { sanitizeLine } from '../sanitize';
import { rowsText } from '../automation/render';
import { ConsoleHost, formatCount, reportFailure, requireCapability, tokenize } from './support';

const FORMATS = ['csv', 'json', 'ndjson'];

/** `\export <csv|json|ndjson> [file name]`: exports the last query's rows from the server and saves the file. */
export async function exportCommand(host: ConsoleHost, arg: string, command = '\\export'): Promise<void> {
    if (!requireCapability(host, 'export', command)) return;
    const writer = host.context.writer;
    const tokens = tokenize(arg);
    const format = tokens[0]?.toLowerCase();
    if (!format || !FORMATS.includes(format)) {
        writer.writeError(`Usage: ${command} <${FORMATS.join('|')}> [file name]`);
        return;
    }
    if (!host.lastQuery) {
        writer.writeInfo('No query to export: run one first.');
        return;
    }
    const query = host.lastQuery;
    const result = await host.call('Exporting...', ({ signal, requestId }) =>
        exportRows(host.env(), { source: host.source.name, query, format, requestId }, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    const file = result.data;
    const received = countRecords(format, file.bytes);
    const fileName = safeFileName(tokens.slice(1).join(' '), file.fileName, host.source.name, format);
    const saved = saveFile(host, fileName, file.bytes, format);
    if (!saved) {
        writer.writeError(`${rowsText(received)} received, but this host cannot save a file.`);
        return;
    }
    writer.writeSuccess(`${rowsText(received)} exported to ${sanitizeLine(fileName)}`);
    if (file.maxRows !== undefined && received === file.maxRows) {
        writer.writeWarning(
            `The export reached the limit of ${formatCount(file.maxRows)} rows; there may be more.`,
        );
    }
}

/** A file name without path parts or control characters, with the format's extension. */
export function safeFileName(requested: string, suggested: string | undefined, source: string, format: string): string {
    let name = (requested || suggested || `${source}-export`).trim();
    name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/g, '_').replace(/^\.+/, '_');
    if (!name) name = 'export';
    if (!/\.[A-Za-z0-9]{1,8}$/.test(name)) name += `.${format}`;
    return name;
}

/** The number of records in an export: CSV rows (RFC 4180) without the header, JSON array items, NDJSON lines. */
export function countRecords(format: string, bytes: ArrayBuffer): number {
    const text = new TextDecoder('utf-8').decode(bytes);
    if (format === 'ndjson') {
        return text.split('\n').filter((l) => l.trim().length > 0).length;
    }
    if (format === 'json') {
        try {
            const parsed = JSON.parse(text);
            return Array.isArray(parsed) ? parsed.length : 0;
        } catch {
            return 0;
        }
    }
    let records = 0;
    let inQuotes = false;
    let sawContent = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            inQuotes = !inQuotes;
            sawContent = true;
        } else if (c === '\n' && !inQuotes) {
            records++;
            sawContent = false;
        } else if (c !== '\r') {
            sawContent = true;
        }
    }
    if (sawContent) records++;
    return Math.max(0, records - 1);
}

const MIME: Record<string, string> = {
    csv: 'text/csv',
    json: 'application/json',
    ndjson: 'application/x-ndjson',
};

/**
 * Hands the file to the user through the CLI's file transfer service (`downloadToBrowser`, which the
 * files plugin and the Electron host override); without one it uses a temporary link in a browser page.
 */
function saveFile(host: ConsoleHost, fileName: string, bytes: ArrayBuffer, format: string): boolean {
    const blob = new Blob([bytes], { type: `${MIME[format] ?? 'application/octet-stream'};charset=utf-8` });
    const transfer = host.context.services?.get<ICliFileTransferService>(ICliFileTransferService_TOKEN);
    if (transfer) {
        transfer.downloadToBrowser(fileName, blob);
        return true;
    }
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        return false;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
}
