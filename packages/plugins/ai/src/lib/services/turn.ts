import { ICliExecutionContext } from '@qodalis/cli-core';
import { AiApiError, AiApproval, AiClient, AiConversationView } from './ai-client';
import { SseEvent } from './sse';
import {
    approvalHeading,
    blockEnv,
    cleanLine,
    dim,
    MarkdownStream,
    renderBlocks,
    toolCallLine,
    toolErrorLine,
} from '../render';

/**
 * How often a request is tried again after the server went away or restarts: the wait starts at `delayMs` and doubles up
 * to `maxDelayMs` (3 s, 6 s ... 30 s, about 100 s in all). The count starts again whenever an event arrives.
 */
export const retryPolicy = { attempts: 6, delayMs: 3000, maxDelayMs: 30000 };

/** Fixed texts of the codes the API answers with: no text of the server is shown for the ones that may name a provider. */
const MESSAGES: Record<string, [string, string]> = {
    not_configured: ['cli.ai.not_configured', 'The assistant is not set up on this server. An administrator must set it up in the Console.'],
    shutting_down: ['cli.ai.restarting', 'The server is restarting. Try again in a moment.'],
    too_many_turns: ['cli.ai.too_many_turns', 'You already have the most turns running that the server allows. Wait for one to end.'],
    budget_user: ['cli.ai.budget_user', 'You used your daily limit of the assistant. Try again tomorrow.'],
    budget_server: ['cli.ai.budget_server', "The server's daily limit of the assistant is used. Try again tomorrow."],
    provider_auth: ['cli.ai.unavailable', 'The assistant is not available right now. Tell an administrator.'],
    provider_unavailable: ['cli.ai.unavailable', 'The assistant is not available right now. Tell an administrator.'],
    context_too_long: ['cli.ai.context_too_long', 'This conversation is too long for the assistant. Start a new one.'],
    identity_ended: ['cli.ai.identity_ended', 'Your sign-in on the server ended. Sign in again and continue the conversation.'],
    not_found: ['cli.ai.not_found', 'There is no such conversation.'],
    interrupted: ['cli.ai.interrupted', 'The turn was interrupted when the server restarted.'],
    forbidden: ['cli.ai.forbidden', 'You do not have the permission to use the assistant.'],
    server_access: ['cli.ai.forbidden', 'You do not have the permission to use the assistant.'],
};

/** Codes whose message the server wrote for the person (it names no provider or model). */
const SERVER_TEXT = new Set(['bad_request', 'invalid_field', 'capability_missing', 'attachment_refused', 'turn_running']);

export function tr(context: ICliExecutionContext, key: string, fallback: string, params?: Record<string, string | number>): string {
    return context.translator ? context.translator.t(key, fallback, params) : fallback.replace(/\{(\w+)\}/g, (_m, k) => String(params?.[k] ?? ''));
}

/** What to tell the person about a failed request or a turn that ended with an error. */
export function errorText(context: ICliExecutionContext, code: string | undefined, message?: string, status?: number): string {
    if (code && MESSAGES[code]) return tr(context, ...MESSAGES[code]);
    if (code && SERVER_TEXT.has(code) && message) return cleanLine(message, 300);
    if (status === 401) return tr(context, 'cli.ai.sign_in', 'Sign in to the server first.');
    if (status === 403) return tr(context, 'cli.ai.forbidden', 'You do not have the permission to use the assistant.');
    return tr(context, 'cli.ai.failed', 'The assistant could not finish. Try again.');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The wait before try number `n` (from 0). */
const backoff = (n: number) => Math.min(retryPolicy.maxDelayMs, retryPolicy.delayMs * 2 ** n);

/** A failure of the server going down: the request was not taken. */
function shuttingDown(error: unknown): boolean {
    return error instanceof AiApiError && error.code === 'shutting_down';
}

/**
 * Runs `request`, and again (waiting longer each time) while it fails in a way `again` accepts, up to the attempts of
 * {@link retryPolicy}; says once that the server restarts.
 */
async function retrying<T>(context: ICliExecutionContext, request: () => Promise<T>, again: (error: unknown) => boolean): Promise<T> {
    for (let tried = 0; ; tried++) {
        try {
            return await request();
        } catch (error) {
            if (context.signal?.aborted || !again(error) || tried >= retryPolicy.attempts) throw error;
            if (tried === 0) context.writer.writeln(dim(tr(context, 'cli.ai.reconnecting', 'The server is restarting. Reconnecting…')));
            await sleep(backoff(tried));
        }
    }
}

/** A failure that a new connection may fix: the server is going down, or the connection broke. */
function retryable(error: unknown): boolean {
    if (error instanceof AiApiError) return error.code === 'shutting_down' || error.status === 502 || error.status === 503 || error.status === 504;
    return error instanceof TypeError;
}

export interface TurnStart {
    /** The sequence number the stream continues after. */
    seq: number;
    /** The conversation waits for decisions: settle its pending approvals before reading the stream. */
    waiting?: boolean;
}

/** Shows what the person must decide: the arguments, the preview, and the choices. Returns the body to post. */
async function ask(
    context: ICliExecutionContext,
    approval: AiApproval,
): Promise<{ decision: 'approve' | 'deny'; scope?: 'once' | 'conversation' }> {
    const writer = context.writer;
    const cols = context.terminal?.cols || 80;
    writer.writeln();
    for (const line of approvalHeading(approval, cols)) writer.writeln(line);
    for (const line of renderBlocks(approval.preview, blockEnv(context))) writer.writeln(`  ${line}`);
    const options = [{ label: tr(context, 'cli.ai.run', 'Run'), value: 'once' }];
    if (approval.canGrant) options.push({ label: tr(context, 'cli.ai.run_always', "Run, don't ask again"), value: 'conversation' });
    options.push({ label: tr(context, 'cli.ai.no', 'No'), value: 'deny' });
    const answer = await context.reader.readSelect(tr(context, 'cli.ai.run_question', 'Run this?'), options);
    if (answer === 'once' || answer === 'conversation') return { decision: 'approve', scope: answer };
    return { decision: 'deny' };
}

/** How a turn ended, for the caller: a turn that ended with an error does not throw, the caller sets the exit code. */
export interface TurnResult {
    failed: boolean;
}

/**
 * Runs one turn of a conversation in the terminal: starts it (`start`), reads the stream and writes what comes, asks for
 * the approvals the model needs and goes on, until the turn ends. Ctrl+C stops the turn on the server, also when it comes
 * before `start` answered (the message may have been taken).
 */
export async function runTurn(
    context: ICliExecutionContext,
    client: AiClient,
    conversationId: string,
    start: () => Promise<TurnStart>,
): Promise<TurnResult> {
    const writer = context.writer;
    const cols = context.terminal?.cols || 80;
    const signal = context.signal;
    let stopped = false;
    const stopOnServer = () => {
        stopped = true;
        client.stop(conversationId).catch(() => undefined);
    };
    // Before the start: a message the server took while Ctrl+C was pressed would run with nobody watching
    signal?.addEventListener('abort', stopOnServer, { once: true });

    const markdown = new MarkdownStream();
    const writeLines = (lines: string[]) => lines.forEach((l) => writer.writeln(l));
    const flush = () => writeLines(markdown.flush());
    let failed = false;
    try {
        let begin: TurnStart;
        try {
            begin = await retrying(context, start, shuttingDown);
        } catch (error) {
            if (stopped) return { failed: false };
            if (!(error instanceof AiApiError) || error.code !== 'turn_running') throw error;
            // a turn is already running (another terminal, the Console): watch it; the line was not sent
            const current = await client.get(conversationId);
            writer.writeln(dim(tr(context, 'cli.ai.attached', 'A turn is already running in this conversation, so your message was not sent. Showing the running turn.')));
            begin = { seq: current.lastSeq };
        }

        let after = begin.seq;
        let done: { status?: string; code?: string; message?: string } | undefined;
        let approvals: AiApproval[] = [];
        let waiting = begin.waiting === true;
        let retries = 0;

        const handle = (event: SseEvent): boolean => {
            const data = (event.data ?? {}) as Record<string, any>;
            after = Math.max(after, event.seq);
            retries = 0;
            switch (event.type) {
                case 'text':
                    writeLines(markdown.push(String(data['delta'] ?? '')));
                    break;
                case 'tool-call':
                    flush();
                    writer.writeln(toolCallLine(data, cols));
                    break;
                case 'tool-result':
                    flush();
                    showResult(context, data);
                    break;
                case 'approval':
                    approvals.push(data as unknown as AiApproval);
                    break;
                case 'done':
                    done = data;
                    return true;
            }
            return false;
        };

        for (;;) {
            if (stopped || signal?.aborted) break;
            if (waiting) {
                waiting = false;
                const pending = approvals.length ? approvals : ((await client.get(conversationId)).approvals ?? []).filter((a) => a.status === 'pending');
                approvals = [];
                if (await settle(context, client, conversationId, pending)) break;
            }
            done = undefined;
            try {
                await client.events(conversationId, after, handle, signal);
                if (!done) throw new TypeError('the stream ended');
            } catch (error) {
                if (stopped || signal?.aborted) break;
                if (retryable(error) && retries < retryPolicy.attempts) {
                    if (retries === 0) writer.writeln(dim(tr(context, 'cli.ai.reconnecting', 'The server is restarting. Reconnecting…')));
                    await sleep(backoff(retries));
                    retries++;
                    continue;
                }
                throw error;
            }
            const end = done as { status?: string; code?: string; message?: string } | undefined;
            if (end?.status === 'waiting_approval') {
                flush();
                waiting = true;
                continue;
            }
            flush();
            failed = report(context, end);
            break;
        }
    } finally {
        signal?.removeEventListener('abort', stopOnServer);
        flush();
    }
    if (stopped || signal?.aborted) writer.writeln(dim(tr(context, 'cli.ai.stopped', 'Stopped.')));
    return { failed };
}

/** What a tool returned: its blocks with the server renderer, else one dim line of its text. */
function showResult(context: ICliExecutionContext, data: Record<string, any>): void {
    const writer = context.writer;
    const cols = context.terminal?.cols || 80;
    if (data['isError']) {
        writer.writeln(toolErrorLine(data['text'], cols));
        return;
    }
    const blocks = renderBlocks(data['blocks'], blockEnv(context));
    if (blocks.length) {
        blocks.forEach((l) => writer.writeln(`  ${l}`));
        return;
    }
    const truncated = data['truncated'] ? tr(context, 'cli.ai.truncated', '(result truncated)') : '';
    const line = cleanLine(data['text'], Math.max(20, cols - 8));
    const text = [line, line ? (truncated ? '…' : '') : '', line ? '' : truncated].join('').trim();
    if (text) writer.writeln(dim(`    ↳ ${text}`));
}

/** Asks for each pending approval and posts the answer; true when the person aborted (Ctrl+C), which ends the turn. */
async function settle(context: ICliExecutionContext, client: AiClient, conversationId: string, pending: AiApproval[]): Promise<boolean> {
    let queue = [...pending];
    while (queue.length) {
        const approval = queue.shift()!;
        const answer = await ask(context, approval);
        try {
            await retrying(context, () => client.decide(conversationId, approval.id, answer), retryable);
        } catch (error) {
            if (!(error instanceof AiApiError) || error.code !== 'approval_stale') throw error;
            // decided elsewhere or expired: take the state of the conversation and go on with what is still open
            const current: AiConversationView = await client.get(conversationId);
            queue = (current.approvals ?? []).filter((a) => a.status === 'pending' && a.id !== approval.id);
        }
        if (context.signal?.aborted) return true;
    }
    return false;
}

/** The message at the end of a turn that did not complete; true when the turn failed. */
function report(context: ICliExecutionContext, end: { status?: string; code?: string; message?: string } | undefined): boolean {
    const writer = context.writer;
    switch (end?.status) {
        case 'stopped':
            writer.writeln(dim(tr(context, 'cli.ai.stopped', 'Stopped.')));
            return false;
        case 'limit':
            writer.writeln(end.code && MESSAGES[end.code] ? errorText(context, end.code, end.message) : tr(context, 'cli.ai.limit', 'The turn reached its limit.'));
            return false;
        case 'error':
            writer.writeError(errorText(context, end.code, end.message));
            return true;
    }
    return false;
}
