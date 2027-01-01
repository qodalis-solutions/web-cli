import {
    CliProcessCommand,
    CliProcessorMetadata,
    CliServerCommandDescriptor,
    CliServerOutput,
    CliServerResponse,
    CliServerTablePage,
    ICliCommandOffers,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliCommandOffers_TOKEN,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { CliServerConnection } from './cli-server-connection';
import { ServerOutputSink } from './output/sink';
import { lazyChunks, loadChunk } from './lazy-load';
import { nextRowsCommand, pageFooter } from './output/paging';
import { askServerPrompt } from './output/prompts';
import { runSessionBlock } from './session-block';
import {
    plainText,
    serverCommandAliases,
    serverCommandMetadata,
    serverCommandParameters,
    serverCommandWriteDescription,
} from './cli-server-command-metadata';

/**
 * Render a single CliServerOutput to the terminal. Plain v1 blocks are
 * written at once; a v2 block loads the renderer on its first use.
 */
export async function renderSingleOutput(
    output: CliServerOutput,
    context: ICliExecutionContext,
    rawCommand?: string,
): Promise<void> {
    if (!isLegacyBlock(output)) {
        // Output v2 (or a block with an id): the v2 renderer, without live updates
        const sink = createRenderer(context, { rawCommand, live: false, interactive: false });
        sink.write(output);
        await sink.finish();
        return;
    }
    switch (output.type) {
        case 'text': {
            const style = output.style;
            if (style === 'success')
                context.writer.writeSuccess(output.value);
            else if (style === 'error')
                context.writer.writeError(output.value);
            else if (style === 'info')
                context.writer.writeInfo(output.value);
            else if (style === 'warning')
                context.writer.writeWarning(output.value);
            else context.writer.writeln(output.value);
            break;
        }
        case 'table':
            if (!(await viewReady(context))) return;
            await context.view.table(output.headers, output.rows);
            if (output.page) writePageFooter(output.page, output.rows.length, context, rawCommand);
            break;
        case 'list':
            context.writer.writeList(output.items, {
                ordered: output.ordered,
            });
            break;
        case 'json':
            context.writer.writeJson(output.value);
            break;
        case 'key-value': {
            if (!(await viewReady(context))) return;
            await context.view.keyValue(output.entries.map((e): [string, string] => [e.key, e.value]));
            break;
        }
    }
}

/** Loads the view's renderer, then tells whether the command is still running: after Ctrl+C nothing is drawn. */
async function viewReady(context: ICliExecutionContext): Promise<boolean> {
    await context.view.ready();
    return !context.signal?.aborted;
}

export { nextRowsCommand } from './output/paging';

/**
 * The line under a paged server table: `Rows 51–100 of 1987 · next: <cmd> --skip 100`,
 * or, for a table the server cut, how many rows were left out.
 */
function writePageFooter(
    page: CliServerTablePage,
    rowCount: number,
    context: ICliExecutionContext,
    rawCommand?: string,
): void {
    const footer = pageFooter(page, rowCount, context.translator, rawCommand);
    if (footer.warning) context.writer.writeWarning(footer.text);
    else context.writer.writeln(`\x1b[2m${footer.text}\x1b[0m`);
}

/**
 * Whether a block is plain output v1 (no v2 fields, no id): it is written with
 * the writer's own methods, exactly as before output v2.
 */
export function isLegacyBlock(output: CliServerOutput): boolean {
    if (!output || output.id) return false;
    switch (output.type) {
        case 'text':
            return !output.spans?.length;
        case 'table':
            return !output.columns?.length && !output.rowCommands && !output.interactive;
        case 'list':
        case 'json':
            return true;
        case 'key-value':
            return Array.isArray(output.entries) && output.entries.every((e) => !e?.type);
        default:
            return false;
    }
}

function createRenderer(
    context: ICliExecutionContext,
    options: { rawCommand?: string; live: boolean; interactive: boolean; absolute?: boolean },
): ServerOutputSink {
    return new ServerOutputSink(context, {
        ...options,
        isLegacy: isLegacyBlock,
        // Only ever called with a plain v1 block: written with no renderer
        renderLegacy: (block) => renderSingleOutput(block, context, options.rawCommand),
    });
}

/**
 * Render a CliServerResponse to the terminal (all blocks at once: no live
 * updates, prompts or pager).
 */
export async function renderServerResponse(
    response: CliServerResponse,
    context: ICliExecutionContext,
    rawCommand?: string,
): Promise<void> {
    const renderer = createRenderer(context, { rawCommand, live: false, interactive: false });
    for (const output of response.outputs ?? []) {
        renderer.write(output);
    }
    await renderer.finish();

    if (response.exitCode !== 0) {
        context.process.exit(response.exitCode);
    }
}

/**
 * After the output: interactive tables open in the pager, then numbered
 * actions and rows are offered. Resolves with a row command picked in the
 * pager, if any, and whether the pager could not be loaded (the command then
 * ends with exit code 1, the offers are made all the same).
 */
async function afterOutput(
    renderer: ServerOutputSink,
    connection: CliServerConnection,
    serverCommand: CliProcessCommand,
    context: ICliExecutionContext,
    rawCommand: string | undefined,
    absolute: boolean,
): Promise<{ run?: string; pagerFailed: boolean }> {
    let pagerFailed = false;
    for (const table of renderer.pagerTables) {
        const pager = await loadChunk(context, 'table pager', () => lazyChunks.pager());
        // Ctrl+C meanwhile: back at the prompt, nothing more is done for this command
        if (!pager && context.signal?.aborted) return { pagerFailed: false };
        if (!pager) {
            // The command ends with exit code 1; what the output offered by number still works
            pagerFailed = true;
            break;
        }
        const { run } = await pager.openTablePager(context, table, {
            rawCommand,
            absolute,
            fetchPage: async (skip) => {
                const response = await connection.execute({
                    ...serverCommand,
                    args: { ...(serverCommand.args ?? {}), skip },
                    rawCommand: rawCommand ? nextRowsCommand(rawCommand, skip) : serverCommand.rawCommand,
                }, { signal: context.signal });
                const tables = (response.outputs ?? []).filter(
                    (o): o is Extract<CliServerOutput, { type: 'table' }> => o?.type === 'table',
                );
                return tables.find((t) => t.interactive) ?? tables[0] ?? null;
            },
        });
        if (run) return { run, pagerFailed };
    }

    const hint = renderer.offerHint();
    context.services.get<ICliCommandOffers>(ICliCommandOffers_TOKEN)?.offer(context, renderer.numbered);
    if (hint) context.writer.writeln(hint);
    return { pagerFailed };
}

/**
 * Execute a command on a specific server connection and render the response.
 * Shared by both single-proxy and multi-proxy processors.
 *
 * Asks for output v2. Streaming servers send blocks as they are written
 * (live updates) and, when the command runs in an interactive terminal, may
 * ask questions (`event: prompt`); other servers answer with all blocks at once.
 */
export async function executeOnServer(
    connection: CliServerConnection,
    serverName: string,
    descriptor: CliServerCommandDescriptor,
    command: CliProcessCommand,
    context: ICliExecutionContext,
    commandPath?: string[],
): Promise<void> {
    if (!connection.connected) {
        context.writer.writeError(
            `Server '${serverName}' is not reachable. Run 'server reconnect ${serverName}' to retry.`,
        );
        context.process.exit(1);
        return;
    }

    // Build server command with full path: first element is the root command,
    // remaining elements are chainCommands for sub-processor traversal.
    const serverCommand: CliProcessCommand = {
        ...command,
        command: commandPath && commandPath.length > 0 ? commandPath[0] : descriptor.command,
        chainCommands: commandPath && commandPath.length > 1 ? commandPath.slice(1) : [],
    };

    const cmdLabel = commandPath && commandPath.length > 0 ? commandPath.join(' ') : descriptor.command;
    context.notifier.info(`executing command: ${cmdLabel} on server ${serverName}`);

    const interactive = context.interactive === true;
    const absolute = !!command.args?.['absolute'];
    const streaming = !!connection.capabilities?.streaming;
    const renderer = createRenderer(context, {
        rawCommand: command.rawCommand,
        live: streaming && interactive,
        interactive,
        absolute,
    });

    let exitCode: number;
    try {
        if (streaming) {
            // Streaming mode — render outputs as they arrive
            const result = await connection.executeStream(
                serverCommand,
                (output) => renderer.write(output),
                {
                    interactive,
                    signal: context.signal,
                    onPrompt: async (prompt) => {
                        await renderer.pause();
                        try {
                            return await askServerPrompt(prompt, context);
                        } finally {
                            await renderer.resume();
                        }
                    },
                },
            );
            exitCode = result.exitCode;
        } else {
            // Legacy mode — wait for full response
            context.spinner?.show('Executing on server...');
            const response = await connection.execute(serverCommand, { signal: context.signal, sessions: interactive });
            context.spinner?.hide();
            for (const output of response.outputs ?? []) {
                renderer.write(output);
            }
            exitCode = response.exitCode;
        }
        await renderer.finish();
    } catch (e: any) {
        // What the renderer still holds is drawn; its own failure (already thrown once) must not hide the reason
        await renderer.finish().catch(() => undefined);
        context.spinner?.hide();
        if (context.signal?.aborted) {
            // Ctrl+C: the request was ended on purpose
            return;
        }
        if (e.name === 'AbortError') {
            context.writer.writeError(
                `Request to server '${serverName}' timed out after ${connection.config.timeout ?? 30000}ms.`,
            );
        } else {
            context.writer.writeError(
                `Error communicating with server '${serverName}': ${e.message}`,
            );
        }
        context.process.exit(1);
        return;
    }

    if (context.signal?.aborted) return;
    // The renderer could not be loaded: `finish` told the user and set the exit code
    if (renderer.failedReported) return;

    // A session block: the command's last act; its end is the command's end
    if (renderer.session) {
        if (exitCode !== 0) {
            context.process.exit(exitCode);
            return;
        }
        await runSessionBlock(renderer.session, connection, context);
        return;
    }

    const after = interactive
        ? await afterOutput(renderer, connection, serverCommand, context, command.rawCommand, absolute)
        : undefined;
    const run = after?.run;

    if (after?.pagerFailed) {
        // The error line and exit code 1 were set where the chunk failed
        if (exitCode !== 0) context.process.exit(exitCode);
        return;
    }
    if (exitCode !== 0) {
        context.process.exit(exitCode);
        return;
    }
    if (run) {
        await context.executor.executeCommand(run, context, { interactive: true });
    }
}

export class CliServerProxyProcessor implements ICliCommandProcessor {
    command: string;
    aliases?: string[];
    description?: string;
    version?: string;
    metadata?: CliProcessorMetadata;
    parameters?: ICliCommandParameterDescriptor[];
    processors?: ICliCommandProcessor[];
    acceptsRawInput?: boolean;
    writeDescription?: (context: ICliExecutionContext) => void;
    /** Full command path from root to this processor (e.g. ["aws", "lambda", "list"]) */
    private readonly commandPath: string[];

    constructor(
        private readonly connection: CliServerConnection,
        private readonly descriptor: CliServerCommandDescriptor,
        private readonly serverName: string,
        isNested = false,
        parentPath: string[] = [],
    ) {
        this.commandPath = [...parentPath, descriptor.command];
        this.command = isNested
            ? descriptor.command
            : `${serverName}:${descriptor.command}`;
        this.description = descriptor.description === undefined ? undefined : plainText(descriptor.description);
        this.version = descriptor.version;
        // Server aliases: as they are on sub-commands, namespaced (`node:b64`) on the root
        const aliases = serverCommandAliases(descriptor);
        if (aliases.length) {
            this.aliases = isNested ? [...aliases] : aliases.map((a) => `${serverName}:${a}`);
        }
        this.metadata = serverCommandMetadata(descriptor, `server:${serverName}`, serverName);
        this.parameters = serverCommandParameters(descriptor);
        this.writeDescription = serverCommandWriteDescription(descriptor);
        this.processors = descriptor.processors?.map(
            (sub) =>
                new CliServerProxyProcessor(connection, sub, serverName, true, this.commandPath),
        );
        // The server receives the value (`node:hello world`); commands with
        // sub-commands resolve the next word as a sub-command instead
        this.acceptsRawInput = !this.processors?.length;
    }

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        return executeOnServer(
            this.connection,
            this.serverName,
            this.descriptor,
            command,
            context,
            this.commandPath,
        );
    }
}
