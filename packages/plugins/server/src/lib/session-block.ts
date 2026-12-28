import { CliServerOutput, ICliExecutionContext } from '@qodalis/cli-core';
import { CliServerConnection } from './cli-server-connection';
import { escapeControl } from './output/text';
import { lazyChunks, loadChunk } from './lazy-load';

export type CliServerSessionBlock = Extract<CliServerOutput, { type: 'session' }>;

/** `path` of a session block: a path on the server's own WebSockets, nothing that leaves it. */
export function isValidSessionPath(path: unknown): path is string {
    return (
        typeof path === 'string' &&
        path.startsWith('/ws/') &&
        !path.includes('://') &&
        !path.includes('..') &&
        !/[\r\n]/.test(path)
    );
}

/** The path with its query: the block's `params`, then `cols` and `rows` (ours win). */
export function sessionSocketPath(block: CliServerSessionBlock, cols: number, rows: number): string {
    const query: string[] = [];
    for (const [key, value] of Object.entries(block.params ?? {})) {
        if (key === 'cols' || key === 'rows') continue;
        query.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
    query.push(`cols=${cols}`, `rows=${rows}`);
    return `${block.path}${block.path.includes('?') ? '&' : '?'}${query.join('&')}`;
}

/** The v1 text of a session block (non-interactive terminals; the shared `downgrade` vectors). */
export function sessionDowngradeText(block: CliServerSessionBlock): string {
    return block.title ? `Interactive session: ${escapeControl(block.title)}` : 'Interactive session';
}

/**
 * Open the session a command asked for and wait until it is over (the
 * process exit code is set). A path that is not on the server's `/ws/` is
 * refused without connecting.
 */
export async function runSessionBlock(
    block: CliServerSessionBlock,
    connection: CliServerConnection,
    context: ICliExecutionContext,
): Promise<void> {
    if (!isValidSessionPath(block.path)) {
        context.writer.writeError('The server asked for an interactive session on an invalid path; not opening it.');
        context.process.exit(1, { silent: true });
        return;
    }
    // The shell session loads here, with the `ssh` command's chunk
    const shell = await loadChunk(context, 'shell session', () => lazyChunks.shell());
    if (!shell) return;
    const { SESSION_BASE_PROCESSOR, blockSessionTexts, runShellSession } = shell;
    const title = block.title ? escapeControl(block.title) : undefined;
    const path = sessionSocketPath(block, context.terminal.cols, context.terminal.rows);
    await runShellSession(connection, path, context, {
        base: SESSION_BASE_PROCESSOR,
        texts: blockSessionTexts(title),
    });
}
