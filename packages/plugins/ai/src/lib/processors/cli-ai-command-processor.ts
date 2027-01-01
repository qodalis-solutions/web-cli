import {
    CliCommandCategory,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
    isJsonOutput,
    writeJsonResult,
} from '@qodalis/cli-core';
import { renderMarkdown } from '@qodalis/cli-markdown';
import { AiApiError, AiClient, AiClientError, AiConversationView } from '../services/ai-client';
import { errorText, runTurn, tr } from '../services/turn';
import { argsText, cleanLine, cleanText, dim, toolError, toolLabel, toolLine, withoutModelFields } from '../render';
import { LIBRARY_VERSION } from '../version';

const SERVER_PARAMETER: ICliCommandParameterDescriptor = {
    name: 'server',
    aliases: ['s'],
    description: 'The server to ask (default: the default server)',
    required: false,
    type: 'string',
};

const JSON_PARAMETER: ICliCommandParameterDescriptor = {
    name: 'json',
    description: 'Write the result as JSON',
    required: false,
    type: 'boolean',
};

const PAGE_PARAMETERS: ICliCommandParameterDescriptor[] = [
    { name: 'page', description: 'The page of the list (from 1)', required: false, type: 'number' },
    { name: 'size', description: 'How many entries a page has', required: false, type: 'number' },
];

/** The text after the command words, as one string. */
function textOf(command: CliProcessCommand): string {
    const words = command.positionals?.length ? command.positionals.join(' ') : (command.value ?? '');
    return words.trim();
}

/** The next step for a failed request. */
function apiHint(context: ICliExecutionContext, error: AiApiError): string | undefined {
    if (error.code === 'not_configured') return tr(context, 'cli.ai.hint_not_configured', 'Ask an administrator to set up the assistant.');
    if (error.code === 'forbidden' || error.code === 'server_access' || error.status === 403) {
        return tr(context, 'cli.ai.hint_forbidden', 'Ask an administrator for the ai:use permission.');
    }
    if (error.status === 401) return tr(context, 'cli.ai.hint_sign_in', 'Run `login`, then try again.');
    return undefined;
}

/**
 * Runs `work` with a client for the server the command names; a failure becomes a message and exit code 1, never a stack.
 */
async function withClient(
    context: ICliExecutionContext,
    command: CliProcessCommand,
    work: (client: AiClient) => Promise<void>,
): Promise<void> {
    const fail = async (message: string, code = 'failed', hint?: string) => {
        if (isJsonOutput(command.args)) writeJsonResult(context, { success: false, error: message, errorCode: code }, { exitCode: 1 });
        else {
            await context.view.error(message, hint ? { hint } : undefined);
            context.process?.exit(1, { silent: true });
        }
    };
    try {
        await work(new AiClient(context, command.args['server'] as string | undefined));
    } catch (error) {
        // The engine's own exit (a non-silent `process.exit`) is not a failure of the request
        if ((error as Error)?.name === 'ProcessExitedError') throw error;
        if (context.signal?.aborted) return;
        if (error instanceof AiClientError) {
            if (error.code === 'no_server') {
                await fail(
                    tr(context, 'cli.ai.no_server', 'No server is connected. Connect one with `server add`, then try again.'),
                    'no_server',
                    tr(context, 'cli.ai.hint_no_server', 'Run `server add` to connect a server, then ask again.'),
                );
            } else {
                const linked = error.known.length ? error.known.join(', ') : tr(context, 'cli.ai.none', 'none');
                await fail(
                    tr(context, 'cli.ai.unknown_server', "Server '{name}' is not linked. Linked servers: {servers}", { name: cleanLine(command.args['server'], 60), servers: linked }),
                    'unknown_server',
                    tr(context, 'cli.ai.hint_unknown_server', 'Pick a linked server, or connect this one with `server add`.'),
                );
            }
        } else if (error instanceof AiApiError) {
            await fail(errorText(context, error.code, error.message, error.status), error.code, apiHint(context, error));
        } else {
            await fail(
                tr(context, 'cli.ai.unreachable', 'Cannot reach the server.'),
                'unreachable',
                tr(context, 'cli.ai.hint_unreachable', 'Check that the server is running, then try again.'),
            );
        }
    }
}

function paging(command: CliProcessCommand): { page?: number; size?: number } {
    const page = Number(command.args['page']);
    const size = Number(command.args['size']);
    return { ...(page >= 1 ? { page: Math.floor(page) } : {}), ...(size >= 1 ? { size: Math.floor(size) } : {}) };
}

/** Asks one question in a new conversation. */
async function ask(context: ICliExecutionContext, client: AiClient, text: string): Promise<{ id: string; failed: boolean }> {
    const conversation = await client.create();
    const { failed } = await runTurn(context, client, conversation.id, async () => client.send(conversation.id, text));
    return { id: conversation.id, failed };
}

function writeConversationId(context: ICliExecutionContext, id: string): void {
    context.writer.writeln();
    context.writer.writeln(dim(tr(context, 'cli.ai.conversation', 'Conversation {id}. Continue it with: ai chat --continue {id}', { id: cleanLine(id, 80) })));
}

class CliAiChatProcessor implements ICliCommandProcessor {
    command = 'chat';
    description = 'Talk with the assistant: one line per turn, an empty line ends';
    metadata: CliProcessorMetadata = { icon: '💬' };
    processors: ICliCommandProcessor[] = [];
    parameters: ICliCommandParameterDescriptor[] = [
        { name: 'continue', description: 'The id of a conversation to go on with', required: false, type: 'string' },
        SERVER_PARAMETER,
    ];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await withClient(context, command, async (client) => {
            let id = command.args['continue'] as string | undefined;
            let pending: AiConversationView | undefined;
            let resumed = false;
            if (id) {
                pending = await client.get(id);
                if (pending.status === 'interrupted' || pending.status === 'waiting_approval') {
                    const conversation = pending;
                    resumed = (await runTurn(context, client, conversation.id, async () =>
                        conversation.status === 'interrupted'
                            ? client.resume(conversation.id)
                            : { seq: conversation.lastSeq, waiting: true },
                    )).failed;
                }
            }
            context.writer.writeln(dim(tr(context, 'cli.ai.chat_hint', 'An empty line or Ctrl+C ends the conversation.')));
            let failedTurn = resumed;
            for (;;) {
                if (context.signal?.aborted) break;
                const line = await context.reader.readText(`\x1b[35m${tr(context, 'cli.ai.chat_prompt', 'ai ❯')}\x1b[0m `, { submit: 'enter' });
                if (line === null || !line.trim()) break;
                if (!id) id = (await client.create()).id;
                const conversationId = id;
                // a failed turn is told and the conversation goes on: the next line may work (a limit ends at midnight)
                failedTurn = (await runTurn(context, client, conversationId, () => client.send(conversationId, line.trim()))).failed || failedTurn;
            }
            if (id) writeConversationId(context, id);
            if (failedTurn) context.process?.exit(1, { silent: true });
        });
    }
}

/** A conversation status as a status cell: a running turn is running, a failed one an error, one that needs a person a warning, the rest is quiet. */
function statusCell(status: string): { text: string; status: 'running' | 'error' | 'warning' | 'off' | 'success' } {
    if (/^(running|busy|working|restarting)/i.test(status)) return { text: status, status: 'running' };
    if (/error|fail/i.test(status)) return { text: status, status: 'error' };
    if (/^(waiting|interrupted)/i.test(status)) return { text: status, status: 'warning' };
    if (/^(idle|done|completed?)$/i.test(status)) return { text: status, status: 'off' };
    return { text: status, status: 'success' };
}

/** `YYYY-MM-DD HH:mm` in the local time zone; the text as it is when captured or when it is not a date. */
function localTime(value: unknown, captured: boolean): string {
    const text = cleanLine(value ?? '', 30);
    const date = new Date(text);
    if (captured || !text || isNaN(date.getTime())) return text;
    const z = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${z(date.getMonth() + 1)}-${z(date.getDate())} ${z(date.getHours())}:${z(date.getMinutes())}`;
}

class CliAiHistoryProcessor implements ICliCommandProcessor {
    command = 'history';
    description = 'List your conversations with the assistant';
    metadata: CliProcessorMetadata = { icon: '🕘' };
    processors: ICliCommandProcessor[] = [];
    parameters: ICliCommandParameterDescriptor[] = [JSON_PARAMETER, ...PAGE_PARAMETERS, SERVER_PARAMETER];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await withClient(context, command, async (client) => {
            const result = await client.list(paging(command));
            if (isJsonOutput(command.args)) {
                writeJsonResult(context, withoutModelFields(result));
                return;
            }
            const captured = (context.writer as { muted?: boolean }).muted === true;
            await context.view.table(
                [tr(context, 'cli.ai.col_id', 'Id'), tr(context, 'cli.ai.col_title', 'Title'), tr(context, 'cli.ai.col_status', 'Status'), tr(context, 'cli.ai.col_updated', 'Updated')],
                result.items.map((c) => [cleanLine(c.id, 40), cleanLine(c.title || '-', 60), statusCell(cleanLine(c.status, 20)), localTime(c.updatedAt, captured)]),
                {
                    empty: tr(context, 'cli.ai.no_conversations', 'No conversations yet. Start one with: ai <request>'),
                    footer: tr(context, 'cli.ai.total', '{total} conversations', { total: result.total }),
                },
            );
        });
    }
}

class CliAiShowProcessor implements ICliCommandProcessor {
    command = 'show';
    description = 'Show the messages of a conversation';
    metadata: CliProcessorMetadata = { icon: '📜' };
    processors: ICliCommandProcessor[] = [];
    acceptsRawInput = true;
    valueRequired = true;
    parameters: ICliCommandParameterDescriptor[] = [JSON_PARAMETER, SERVER_PARAMETER];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const id = textOf(command);
        if (!id) {
            context.writer.writeError(tr(context, 'cli.ai.show_usage', 'Usage: ai show <conversation id>'));
            context.process?.exit(1, { silent: true });
            return;
        }
        await withClient(context, command, async (client) => {
            const items: Record<string, any>[] = [];
            for (let page = 1; page <= 50; page++) {
                const result = await client.messages(id, { page, size: 100 });
                items.push(...result.items);
                if (!result.items.length || items.length >= result.total) break;
            }
            if (isJsonOutput(command.args)) {
                writeJsonResult(context, withoutModelFields(items));
                return;
            }
            const cols = context.terminal?.cols || 80;
            const writer = context.writer;
            // How each tool call ended, from the tool messages after it
            const failedCalls = new Map<string, string>();
            for (const message of items) {
                if (message['role'] === 'tool' && message['result']?.isError) {
                    const parts: Record<string, any>[] = Array.isArray(message['parts']) ? message['parts'] : [];
                    // The server stores the result in the tool message's `result` (with the call's id); older shapes put the id on the message or its first part
                    const id = message['result'].callId ?? message['callId'] ?? parts[0]?.['callId'] ?? '';
                    failedCalls.set(String(id), toolError(message['result'].text) || tr(context, 'cli.ai.failed_tool', 'failed'));
                }
            }
            // The Markdown renderer takes no width, so a long line is wrapped by the terminal and the indent may wrap with it
            const indent = (line: string) => `  ${line}`;
            for (const message of items) {
                const parts: Record<string, any>[] = Array.isArray(message['parts']) ? message['parts'] : [];
                if (message['role'] === 'user') {
                    writer.writeln(`\x1b[1m${tr(context, 'cli.ai.you', 'You')}\x1b[0m`);
                    cleanText(parts.filter((p) => p['kind'] === 'text').map((p) => p['text']).join('\n')).split('\n').forEach((l) => writer.writeln(indent(l)));
                } else if (message['role'] === 'assistant') {
                    writer.writeln(`\x1b[1m\x1b[36m${tr(context, 'cli.ai.assistant', 'Assistant')}\x1b[0m`);
                    for (const part of parts) {
                        if (part['kind'] === 'text') renderMarkdown(cleanText(part['text'])).forEach((l) => writer.writeln(indent(l)));
                        else if (part['kind'] === 'tool-call') {
                            const failed = failedCalls.has(String(part['callId']));
                            writer.writeln(toolLine(failed ? 'failed' : 'done', toolLabel(part['name'], part['title']), failed ? failedCalls.get(String(part['callId'])) : argsText(part['args']), cols));
                        }
                    }
                } else {
                    continue;
                }
                writer.writeln();
            }
        });
    }
}

class CliAiUsageProcessor implements ICliCommandProcessor {
    command = 'usage';
    description = 'Show how many tokens you used, by day';
    metadata: CliProcessorMetadata = { icon: '📊' };
    processors: ICliCommandProcessor[] = [];
    parameters: ICliCommandParameterDescriptor[] = [JSON_PARAMETER, SERVER_PARAMETER];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await withClient(context, command, async (client) => {
            const rows: Record<string, any>[] = [];
            for (let page = 1; page <= 10; page++) {
                const result = await client.usage({ page, size: 100 });
                rows.push(...result.items);
                if (!result.items.length || rows.length >= result.total) break;
            }
            // A person with a wider permission gets a row per model: the days are one row each here
            const byDay = new Map<string, { day: string; input: number; output: number; billable: number }>();
            for (const row of rows) {
                const day = String(row['day'] ?? '');
                const entry = byDay.get(day) ?? { day, input: 0, output: 0, billable: 0 };
                entry.input += Number(row['input']) || 0;
                entry.output += Number(row['output']) || 0;
                entry.billable += Number(row['billable']) || 0;
                byDay.set(day, entry);
            }
            const days = [...byDay.values()];
            if (isJsonOutput(command.args)) {
                writeJsonResult(context, { items: days, total: days.length });
                return;
            }
            await context.view.table(
                [
                    tr(context, 'cli.ai.col_day', 'Day'),
                    { header: tr(context, 'cli.ai.col_input', 'Input'), align: 'right' },
                    { header: tr(context, 'cli.ai.col_output', 'Output'), align: 'right' },
                    { header: tr(context, 'cli.ai.col_billable', 'Billable'), align: 'right' },
                ],
                days.map((d) => [cleanLine(d.day, 20), String(d.input), String(d.output), String(d.billable)]),
                { empty: tr(context, 'cli.ai.no_usage', 'No usage in this period.') },
            );
        });
    }
}

/**
 * `ai`. The engine finds a command by its words and answers "Command not found" for a word that is no registered
 * sub-command, so a command that takes free text (`ai what jobs run?`) cannot register `chat`, `history`, `show` and `usage`
 * as nested processors: it keeps them as its own handlers and reads the first word itself.
 */
export class CliAiCommandProcessor implements ICliCommandProcessor {
    command = 'ai';

    description = "Ask the server's assistant";

    author = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    acceptsRawInput = true;

    /** `--json` of history, show and usage (`isJsonOutput`, `writeJsonResult`). */
    supportsJsonOutput = true;

    /** The options of the command and of its sub-commands: the engine then reads their values as options, not as text. */
    parameters: ICliCommandParameterDescriptor[] = [
        SERVER_PARAMETER,
        JSON_PARAMETER,
        ...PAGE_PARAMETERS,
        { name: 'continue', description: 'ai chat: the id of a conversation to go on with', required: false, type: 'string' },
    ];

    processors?: ICliCommandProcessor[] | undefined = [];

    /** chat, history, show and usage. */
    readonly subCommands: ICliCommandProcessor[] = [
        new CliAiChatProcessor(),
        new CliAiHistoryProcessor(),
        new CliAiShowProcessor(),
        new CliAiUsageProcessor(),
    ];

    metadata: CliProcessorMetadata = {
        module: 'productivity' satisfies CliCommandCategory,
        icon: '✨',
    };

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const words = command.positionals?.length ? command.positionals : (command.value ?? '').split(/\s+/).filter(Boolean);
        const sub = this.subCommands.find((s) => s.command === words[0]?.toLowerCase());
        if (sub) {
            const rest = words.slice(1);
            await sub.processCommand(
                { ...command, command: `ai ${sub.command}`, value: rest.join(' '), positionals: rest },
                context,
            );
            return;
        }
        const text = textOf(command);
        if (!text) {
            this.writeHelp(context);
            return;
        }
        await withClient(context, command, async (client) => {
            const { id, failed } = await ask(context, client, text);
            writeConversationId(context, id);
            if (failed) context.process?.exit(1, { silent: true });
        });
    }

    private writeHelp(context: ICliExecutionContext): void {
        const writer = context.writer;
        writer.writeln(this.description);
        writer.writeln();
        writer.writeln(`  ai <request>               ${tr(context, 'cli.ai.help_ask', 'ask once, in a new conversation')}`);
        for (const sub of this.subCommands) {
            writer.writeln(`  ai ${(sub.command + (sub.command === 'show' ? ' <id>' : '')).padEnd(23)}${tr(context, `cli.ai.help_${sub.command}`, sub.description ?? '')}`);
        }
        writer.writeln();
        writer.writeln(dim('  --server <name>   --json (history, show, usage)   --continue <id> (chat)'));
    }

    writeDescription(context: ICliExecutionContext): void {
        context.writer.writeln(this.description!);
    }
}
