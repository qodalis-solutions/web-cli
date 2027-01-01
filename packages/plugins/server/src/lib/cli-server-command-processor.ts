import {
    CliForegroundColor,
    CliIcon,
    CliProcessCommand,
    CliStateConfiguration,
    CliViewCell,
    ICliCommandChildProcessor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliCommandProcessorRegistry_TOKEN,
    ICliExecutionContext,
    joinShellWords,
    writeExamples,
    writeHint,
    writeUsage,
    writeWrapped,
} from '@qodalis/cli-core';
import { CliServerConnection } from './cli-server-connection';
import { CliServerManager, CliServerManager_TOKEN } from './cli-server-manager';
import {
    defaultMarker,
    pingServer,
    resolveServer,
    serverManagerOf,
    statusCell,
    writeConfigureHint,
} from './cli-server-command-helpers';
import {
    ServerAddProcessor,
    ServerEditProcessor,
    ServerForgetAllProcessor,
    ServerRemoveProcessor,
    linkedTokenLabels,
} from './linked/cli-server-link-processors';
import { LIBRARY_VERSION } from './version';

/** Saved across reloads (the default server). */
interface ServerState {
    defaultServer?: string | null;
}

/**
 * `server`: the servers this terminal is connected to (configured by the
 * app in `options.servers`). Their commands are available directly (`echo`)
 * and namespaced (`node:echo`).
 */
export class CliServerCommandProcessor implements ICliCommandProcessor {
    command = 'server';

    version = LIBRARY_VERSION;
    aliases = ['servers', 'srv'];
    description = 'Manage remote CLI server connections';
    metadata = {
        icon: CliIcon.Server,
        module: 'server',
        sealed: true,
    };
    stateConfiguration: CliStateConfiguration = {
        storeName: 'server',
        initialState: { defaultServer: null } as ServerState,
        autoPersist: true,
    };
    processors: ICliCommandChildProcessor[] = [
        new ServerListProcessor(),
        new ServerStatusProcessor(),
        new ServerCommandsProcessor(),
        new ServerReconnectProcessor(),
        new ServerDefaultProcessor(),
        new ServerAddProcessor(),
        new ServerRemoveProcessor(),
        new ServerEditProcessor(),
        new ServerForgetAllProcessor(),
    ];

    /** Restore the default server saved by `server default <name>`. */
    async initialize(context: ICliExecutionContext): Promise<void> {
        const saved = context.state.getState<ServerState>().defaultServer;
        const manager = context.services.get(CliServerManager_TOKEN);
        if (saved && manager?.connections.has(saved)) {
            manager.setDefaultServer(saved);
        }
    }

    /** `server` alone: the servers, then what can be done with them. */
    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const t = context.translator;
        const manager = serverManagerOf(context);
        if (!manager) return;
        writeServerTable(context, manager, await linkedTokenLabels(context, manager));
        context.writer.writeln();
        writeHint(context, 'help server', t.t('cli.server.help.see_everything_you_can', 'to see everything you can do'));
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        const { writer } = context;
        writeWrapped(
            context,
            t.t('cli.server.help.connect_terminal_remote_cli', 'Connect the terminal to remote CLI servers (.NET, Node.js, Python) and run their commands.'),
        );
        writer.writeln();
        writeWrapped(
            context,
            t.t(
                'cli.server.help.by_name_or_prefix',
                "Each server's commands are available by name ({byName}) and with the server as prefix ({prefixed}). When several servers have the same command, the default server runs it; without one you are asked which server to use. A local command with the same name wins: use the prefixed name. A server that goes down is retried every 30 seconds, and its commands come back when it does.",
                {
                    byName: writer.wrapInColor('echo hi', CliForegroundColor.Cyan),
                    prefixed: writer.wrapInColor('node:echo hi', CliForegroundColor.Cyan),
                },
            ),
        );
        writer.writeln();
        writeUsage(context, [
            ['server', t.t('cli.server.help.overview_servers', 'Overview of the servers')],
            ['server list|ls', t.t('cli.server.help.servers_status_version_commands', 'Servers with status, version and commands')],
            ['server status|ping [name]', t.t('cli.server.help.check_servers_reachable_all', 'Check servers are reachable (all, or one in detail)')],
            ['server commands|cmds [name]', t.t('cli.server.help.commands_each_server_provides', 'Commands each server provides')],
            ['server reconnect|rc [name]', t.t('cli.server.help.connect_again_unreachable_servers', 'Connect again (unreachable servers, or one)')],
            ['server default|use [name]', t.t('cli.server.help.show_set_server_shared', 'Show or set the server for shared commands')],
            ['server add [name] [url]', t.t('cli.server.help.add', 'Link a server to this terminal (kept across reloads)')],
            ['server edit <name> --url|--token', t.t('cli.server.help.edit', 'Change a linked server')],
            ['server remove <name>', t.t('cli.server.help.remove', 'Unlink a server and delete its token')],
            ['server forget-all', t.t('cli.server.help.forget_all', 'Unlink every linked server')],
            ['ssh [name] [command]', t.t('cli.server.help.open_shell_server_run', 'Open a shell on a server, or run one command')],
        ]);
        writer.writeln();
        writeExamples(context, [
            ['server status node', t.t('cli.server.help.ping_node_show_details', 'Ping node and show its details')],
            ['server commands node', t.t('cli.server.help.what_node_can_do', 'What node can do')],
            ['node:echo hello', t.t('cli.server.help.run_echo_node_explicitly', 'Run echo on node explicitly')],
            ['server use node', t.t('cli.server.help.shared_commands_run_node', 'Shared commands run on node')],
            ['server rc', t.t('cli.server.help.retry_every_unreachable_server', 'Retry every unreachable server')],
        ]);
        writer.writeln();
        writer.writeln(`🔗 ${t.t('cli.help.aliases', 'Aliases:')} ${writer.wrapInColor('servers', CliForegroundColor.Magenta)}, ${writer.wrapInColor('srv', CliForegroundColor.Magenta)}`);
    }
}

// ── list ────────────────────────────────────────────────────────────

class ServerListProcessor implements ICliCommandChildProcessor {
    command = 'list';
    aliases = ['ls'];
    description = 'Show the servers with their status, version and commands';
    parent?: ICliCommandProcessor;

    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const manager = serverManagerOf(context);
        if (manager) await writeServerTable(context, manager, await linkedTokenLabels(context, manager));
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.server.list.help.list_configured_servers_connection', 'List the configured servers: connection status, URL, server and API version, number of commands and shell access.'),
        );
        context.writer.writeln();
        writeUsage(context, [['server list', ''], ['server ls', '']]);
    }
}

/** The number of commands of a server, with how many a local command hides (`12 (2 hidden)`). */
function commandCountLabel(
    context: ICliExecutionContext,
    manager: CliServerManager,
    name: string,
    count: number,
): string {
    const hidden = manager.hiddenCommands.filter((h) => h.server === name).length;
    if (!hidden) return String(count);
    return `${count} (${context.translator.t('cli.server.list.hidden_count', '{count} hidden', { count: String(hidden) })})`;
}

async function writeServerTable(
    context: ICliExecutionContext,
    manager: CliServerManager,
    tokenLabels: Map<string, string> = new Map(),
): Promise<void> {
    const t = context.translator;
    const { writer } = context;
    if (manager.connections.size === 0) {
        writer.writeInfo('No servers configured.');
        writeConfigureHint(context);
        return;
    }

    const rows: CliViewCell[][] = [];
    let unreachable = 0;
    for (const [name, connection] of manager.connections) {
        const connected = connection.connected;
        if (!connected) unreachable++;
        rows.push([
            name + (manager.defaultServer === name ? ' *' : ''),
            statusCell(connection),
            connection.config.url,
            connected ? (connection.capabilities?.version ?? '-') : '-',
            connected ? `v${connection.apiVersion}` : '-',
            connected ? commandCountLabel(context, manager, name, connection.commands.length) : '-',
            connected ? (connection.capabilities?.shell ? 'yes' : 'no') : '-',
            manager.isLinked(name) ? `linked ${tokenLabels.get(name) ?? ''}`.trim() : 'app',
        ]);
    }

    await context.view.table(
        [
            'Name',
            'Status',
            { header: 'URL', truncate: 'middle' },
            { header: 'Version', optional: true },
            { header: 'API', optional: true },
            { header: 'Commands', align: 'right' },
            { header: 'Shell', optional: true },
            { header: 'Source', optional: true },
        ],
        rows,
        {
            title: `🖥  Servers (${manager.connections.size}):`,
            footer: manager.defaultServer ? '* default server' : undefined,
        },
    );
    if (unreachable > 0) {
        writer.writeln();
        writeHint(
            context,
            'server status <name>',
            t.t('cli.server.list.help.see_why_server_unreachable', 'to see why a server is unreachable, server reconnect to retry'),
        );
    }
}

// ── status ──────────────────────────────────────────────────────────

class ServerStatusProcessor implements ICliCommandChildProcessor {
    command = 'status';
    aliases = ['ping', 'info'];
    description = 'Check that servers are reachable (all, or one in detail)';
    acceptsRawInput = true;
    parent?: ICliCommandProcessor;

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const manager = serverManagerOf(context);
        if (!manager) return;
        const name = joinShellWords(command.value ?? '');

        if (!name) {
            await this.statusOfAll(context, manager);
            return;
        }

        const server = resolveServer(context, manager, name);
        if (!server) return;
        await this.statusOfOne(context, manager, server.name, server.connection);
    }

    private async statusOfAll(
        context: ICliExecutionContext,
        manager: CliServerManager,
    ): Promise<void> {
        const t = context.translator;
        const { writer } = context;
        if (manager.connections.size === 0) {
            writer.writeInfo('No servers configured.');
            writeConfigureHint(context);
            return;
        }

        context.spinner?.show(`Pinging ${manager.connections.size} server(s)...`);
        const entries = [...manager.connections.entries()];
        const results = await Promise.all(
            entries.map(([, connection]) => pingServer(connection)),
        );
        context.spinner?.hide();

        const rows: CliViewCell[][] = entries.map(([name, connection], i) => {
            const { reachable, ms } = results[i];
            const label = name + (manager.defaultServer === name ? ' (default)' : '');
            if (!reachable) {
                return [label, { text: 'unreachable', status: 'error' }, '', connection.config.url];
            }
            return connection.connected
                ? [label, { text: 'connected', status: 'success' }, `${ms} ms`, `${connection.commands.length} commands`]
                : [label, { text: 'reachable', status: 'warning' }, `${ms} ms`, 'not connected'];
        });
        await context.view.table(
            [
                'Name',
                'Status',
                { header: 'Latency', align: 'right' },
                { header: 'Details', truncate: 'middle' },
            ],
            rows,
        );

        if (results.some((r) => !r.reachable)) {
            writer.writeln();
            writeHint(context, 'server status <name>', t.t('cli.server.status.help.details_server', 'for details on a server'));
        }
        if (results.some((r, i) => r.reachable && !entries[i][1].connected)) {
            writeHint(context, 'server reconnect', t.t('cli.server.status.help.load_commands_all', 'to load the commands of the servers that are not connected'));
        }
    }

    private async statusOfOne(
        context: ICliExecutionContext,
        manager: CliServerManager,
        name: string,
        connection: CliServerConnection,
    ): Promise<void> {
        const t = context.translator;
        const { writer } = context;
        context.spinner?.show(`Pinging ${name}...`);
        const { reachable, ms } = await pingServer(connection);
        context.spinner?.hide();

        const caps = connection.capabilities;
        const yesNo = (value?: boolean) =>
            value === undefined ? '-' : value ? 'yes' : 'no';

        await context.view.keyValue({
            URL: connection.config.url,
            Status: reachable
                ? connection.connected
                    ? { text: 'connected', status: 'success' }
                    : { text: 'reachable, not connected', status: 'warning' }
                : { text: 'unreachable', status: 'error' },
            ...(reachable ? { Latency: `${ms} ms` } : {}),
            ...(connection.connected
                ? {
                      'Server version': caps?.version ?? '-',
                      'API version': `v${connection.apiVersion}`,
                      Commands: String(connection.commands.length),
                      OS: caps?.os ?? '-',
                      Shell: yesNo(caps?.shell),
                      Streaming: yesNo(caps?.streaming),
                  }
                : {}),
        }, { title: `🖥  ${name}${manager.defaultServer === name ? ' (default)' : ''}` });

        const hidden = manager.hiddenCommands.filter((h) => h.server === name);
        if (connection.connected && hidden.length) {
            writer.writeln();
            writer.writeWarning(
                t.t('cli.server.status.hidden_commands', 'Hidden by local commands, run them with the server prefix:'),
            );
            for (const h of hidden) {
                writer.writeln(
                    `  ${writer.wrapInColor(`${name}:${h.command}`, CliForegroundColor.Cyan)}  ${t.t('cli.server.status.hidden_by', '(local: {command})', { command: h.localCommand })}`,
                );
            }
        }

        writer.writeln();
        if (!reachable) {
            writer.writeError(`No answer from ${connection.config.url}.`);
            writer.writeln('  Check that:');
            for (const check of [
                '• the server is running and the URL is right',
                `• it allows this page's origin (CORS: ${globalThis.location?.origin ?? 'this origin'})`,
                '• nothing (VPN, proxy, firewall) blocks the connection',
            ]) {
                writeWrapped(context, check, 2);
            }
            writer.writeln();
            writeHint(context, `server reconnect ${name}`, t.t('cli.server.status.help.try_again', 'to try again'));
        } else if (!connection.connected) {
            writeHint(context, `server reconnect ${name}`, t.t('cli.server.status.help.load_commands', 'to load its commands'));
        } else {
            writeHint(context, `server commands ${name}`, t.t('cli.server.status.help.see_commands', 'to see its commands'));
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.server.status.help.ping_servers_without_name', 'Ping the servers. Without a name, every server is checked at once with its round-trip time; with a name, that server is shown in detail (versions, OS, shell, streaming) with hints when it cannot be reached.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['server status', t.t('cli.server.status.help.check_every_server', 'Check every server')],
            ['server status <name>', t.t('cli.server.status.help.details_one_server', 'Details of one server')],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['server ping', t.t('cli.server.status.help.same_server_status', 'Same as server status')],
            ['server info node', t.t('cli.server.status.help.details_node', 'Details of node')],
        ]);
    }
}

// ── commands ────────────────────────────────────────────────────────

class ServerCommandsProcessor implements ICliCommandChildProcessor {
    command = 'commands';
    aliases = ['cmds'];
    description = 'Show the commands each server provides';
    acceptsRawInput = true;
    parent?: ICliCommandProcessor;

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const manager = serverManagerOf(context);
        if (!manager) return;
        const name = joinShellWords(command.value ?? '');

        let servers: [string, CliServerConnection][];
        if (name) {
            const server = resolveServer(context, manager, name);
            if (!server) return;
            servers = [[server.name, server.connection]];
        } else {
            servers = [...manager.connections.entries()];
        }

        if (servers.length === 0) {
            context.writer.writeInfo('No servers configured.');
            writeConfigureHint(context);
            return;
        }

        const registry = context.services.get<ICliCommandProcessorRegistry>(
            ICliCommandProcessorRegistry_TOKEN,
        );
        let shared = false;
        let local = false;
        for (const [index, [serverName, connection]] of servers.entries()) {
            if (index > 0) context.writer.writeln();
            const result = await this.writeServerCommands(
                context,
                manager,
                registry,
                serverName,
                connection,
            );
            shared ||= result.shared;
            local ||= result.local;
        }

        const { writer } = context;
        if (shared || local) writer.writeln();
        if (shared) {
            writeWrapped(
                context,
                `${writer.wrapInColor('◆', CliForegroundColor.Cyan)} ${context.translator.t('cli.server.commands.help.shared_marker', 'on several servers: runs on the default server (server use <name>), or asks')}`,
                2,
            );
        }
        if (local) {
            writeWrapped(
                context,
                `${writer.wrapInColor('◇', CliForegroundColor.Cyan)} ${context.translator.t('cli.server.commands.help.local_marker', 'a local command has the same name: run it with the server prefix')}`,
                2,
            );
        }
    }

    private async writeServerCommands(
        context: ICliExecutionContext,
        manager: CliServerManager,
        registry: ICliCommandProcessorRegistry | undefined,
        name: string,
        connection: CliServerConnection,
    ): Promise<{ shared: boolean; local: boolean }> {
        const { writer } = context;
        const title = `🖥  ${writer.wrapInColor(name, CliForegroundColor.Cyan)}${defaultMarker(context, manager, name)}`;
        if (!connection.connected) {
            writer.writeln(
                `${title}  ${writer.wrapInColor('unreachable: its commands are not available', CliForegroundColor.Red)}`,
            );
            return { shared: false, local: false };
        }
        const commands = [...connection.commands].sort((a, b) =>
            a.command.localeCompare(b.command),
        );
        if (commands.length === 0) {
            writer.writeln(`${title}  ${commands.length} commands`);
            return { shared: false, local: false };
        }

        let shared = false;
        let local = false;
        const rows: CliViewCell[][] = [];
        for (const descriptor of commands) {
            const bare = registry?.findProcessor(descriptor.command, []);
            const module = bare?.metadata?.module;
            // The name to type: bare, unless a local command has it
            let marker = '';
            let typed = descriptor.command;
            if (module === 'server:multi') {
                marker = '◆';
                shared = true;
            } else if (module !== `server:${name}`) {
                marker = '◇';
                typed = `${name}:${descriptor.command}`;
                local = true;
            }
            const subs = descriptor.processors?.map((p) => p.command).join(', ') ?? '';
            rows.push([{ text: marker, style: marker ? 'accent' : 'default' }, typed, descriptor.description ?? '', subs]);
        }
        await context.view.table(
            ['', 'Command', { header: 'Description', truncate: 'end' }, { header: 'Sub-commands', truncate: 'end', optional: true }],
            rows,
            { title: `🖥  ${name}${manager.defaultServer === name ? ' (default)' : ''}  ${commands.length} commands` },
        );
        return { shared, local };
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        const { writer } = context;
        writeWrapped(
            context,
            t.t(
                'cli.server.commands.help.intro',
                'List the commands a server provides (all servers, or one). Run them by name, or with the server as prefix: {example} always runs on node, also when another server or a local command is called echo.',
                { example: writer.wrapInColor('node:echo', CliForegroundColor.Cyan) },
            ),
        );
        writer.writeln();
        writeUsage(context, [
            ['server commands', t.t('cli.server.commands.help.commands_every_server', 'Commands of every server')],
            ['server commands <name>', t.t('cli.server.commands.help.commands_one_server', 'Commands of one server')],
        ]);
        writer.writeln();
        writeExamples(context, [['server cmds node', t.t('cli.server.commands.help.what_node_can_do', 'What node can do')]]);
    }
}

// ── reconnect ───────────────────────────────────────────────────────

class ServerReconnectProcessor implements ICliCommandChildProcessor {
    command = 'reconnect';
    aliases = ['rc', 'connect'];
    description = 'Connect to servers again and reload their commands';
    acceptsRawInput = true;
    parent?: ICliCommandProcessor;
    parameters?: ICliCommandParameterDescriptor[] = [
        {
            name: 'all',
            aliases: ['a'],
            description: 'Reconnect every server, also the connected ones',
            required: false,
            type: 'boolean',
        },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const t = context.translator;
        const manager = serverManagerOf(context);
        if (!manager) return;
        const { writer } = context;
        const name = joinShellWords(command.value ?? '');

        let names: string[];
        if (name) {
            const server = resolveServer(context, manager, name);
            if (!server) return;
            names = [server.name];
        } else {
            const all = !!(command.args['all'] || command.args['a']);
            names = [...manager.connections.entries()]
                .filter(([, connection]) => all || !connection.connected)
                .map(([serverName]) => serverName);
            if (manager.connections.size === 0) {
                writer.writeInfo('No servers configured.');
                writeConfigureHint(context);
                return;
            }
            if (names.length === 0) {
                writer.writeSuccess('All servers are connected.');
                writeHint(context, 'server reconnect --all', t.t('cli.server.reconnect.help.reconnect_them_anyway', 'to reconnect them anyway'));
                return;
            }
        }

        let failed = 0;
        for (const serverName of names) {
            context.spinner?.show(`Connecting to ${serverName}...`);
            const result = await manager.reconnect(serverName);
            context.spinner?.hide();
            if (result.success) {
                writer.writeSuccess(
                    `Connected to ${serverName}: ${result.commandCount} commands available`,
                );
            } else {
                failed++;
                writer.writeError(
                    `Could not connect to ${serverName} (${manager.getConnection(serverName)?.config.url})`,
                );
            }
        }

        if (failed > 0) {
            writer.writeln();
            writeHint(context, 'server status <name>', t.t('cli.server.reconnect.help.see_why', 'to see why'));
            context.process.exit(1, { silent: true });
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.server.reconnect.help.connect_servers_again_reload', 'Connect to servers again and reload their commands, e.g. after a server was restarted or updated. Without a name, every unreachable server is retried.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['server reconnect', t.t('cli.server.reconnect.help.retry_unreachable_servers', 'Retry the unreachable servers')],
            ['server reconnect <name>', t.t('cli.server.reconnect.help.reconnect_one_server', 'Reconnect one server')],
            ['server reconnect --all', t.t('cli.server.reconnect.help.reconnect_every_server', 'Reconnect every server')],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['server rc', t.t('cli.server.reconnect.help.same_server_reconnect', 'Same as server reconnect')],
            ['server connect node', t.t('cli.server.reconnect.help.reload_commands_node', 'Reload the commands of node')],
        ]);
    }
}

// ── default ─────────────────────────────────────────────────────────

class ServerDefaultProcessor implements ICliCommandChildProcessor {
    command = 'default';
    aliases = ['use'];
    description = 'Show or set the server that runs commands several servers have';
    acceptsRawInput = true;
    parent?: ICliCommandProcessor;
    parameters?: ICliCommandParameterDescriptor[] = [
        {
            name: 'clear',
            description: 'Remove the default server',
            required: false,
            type: 'boolean',
        },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const manager = serverManagerOf(context);
        if (!manager) return;
        const { writer } = context;

        if (command.args?.['clear']) {
            manager.setDefaultServer(null);
            context.state.updateState({ defaultServer: null } as ServerState);
            writer.writeSuccess('Default server cleared.');
            writer.writeln(
                '  Commands several servers have will ask which server to use.',
            );
            return;
        }

        const name = joinShellWords(command.value ?? '');
        if (!name) {
            this.writeCurrent(context, manager);
            return;
        }

        const server = resolveServer(context, manager, name);
        if (!server) return;
        manager.setDefaultServer(server.name);
        context.state.updateState({ defaultServer: server.name } as ServerState);
        writer.writeSuccess(`Default server set to ${server.name}.`);
        if (!server.connection.connected) {
            writer.writeWarning(
                `${server.name} is unreachable right now: the next connected server is used until it is back.`,
            );
        }
    }

    private writeCurrent(
        context: ICliExecutionContext,
        manager: CliServerManager,
    ): void {
        const { writer } = context;
        const current = manager.defaultServer;
        if (current) {
            const connected = manager.getConnection(current)?.connected;
            writer.writeln(
                `Default server: ${writer.wrapInColor(current, CliForegroundColor.Cyan)}${connected ? '' : writer.wrapInColor(' (unreachable)', CliForegroundColor.Red)}`,
            );
        } else {
            writer.writeln('No default server set.');
        }
        writer.writeln(
            '  It runs commands that several servers have, and commands like server logs that need one server.',
        );
        const preferred = manager.preferredServer();
        if (preferred && preferred !== current) {
            writer.writeln(
                `  Commands that need one server use ${writer.wrapInColor(preferred, CliForegroundColor.Cyan)} now (the first connected).`,
            );
        }
        writer.writeln();
        writeHint(
            context,
            current ? 'server default --clear' : 'server use <name>',
            current
                ? context.translator.t('cli.server.default.help.to_remove', 'to remove it')
                : context.translator.t('cli.server.default.help.to_set_one', 'to set one'),
        );
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.server.default.help.default_server_runs_commands', 'The default server runs commands that several servers have (otherwise you are asked which one) and commands that need one server, like server logs. It is remembered across reloads.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['server default', t.t('cli.server.default.help.show_default_server', 'Show the default server')],
            ['server default <name>', t.t('cli.server.default.help.set', 'Set it')],
            ['server default --clear', t.t('cli.server.default.help.remove', 'Remove it')],
        ]);
        context.writer.writeln();
        writeExamples(context, [['server use node', t.t('cli.server.default.help.same_server_default_node', 'Same as server default node')]]);
    }
}
