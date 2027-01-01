import {
    CliDiagnosticsSnapshot,
    CliForegroundColor,
    CliViewCell,
    CliIcon,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry_TOKEN,
    ICliDiagnostics_TOKEN,
    ICliExecutionContext,
    ICliModule,
    ICliModuleRegistry_TOKEN,
    ICliServerManager_TOKEN,
    LIBRARY_VERSION as CORE_VERSION,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';

/** The snapshot of the engine's internals, or `undefined` (an error is written) when the CLI offers none. */
function collectDiagnostics(context: ICliExecutionContext): CliDiagnosticsSnapshot | undefined {
    const diagnostics = context.services.get(ICliDiagnostics_TOKEN);
    if (!diagnostics) {
        context.writer.writeError('Diagnostics not available.');
        return undefined;
    }
    return diagnostics.collect();
}

/** The core version the engine runs: from its snapshot, since a plugin may carry its own copy of cli-core. */
const coreVersionOf = (snapshot?: CliDiagnosticsSnapshot): string => snapshot?.coreVersion ?? CORE_VERSION;

const DIAGNOSTICS_MISSING = 'Diagnostics are not available';

export class CliDebugCommandProcessor implements ICliCommandProcessor {
    command = 'debug';

    version = LIBRARY_VERSION;

    description = 'Displays detailed system diagnostics and CLI internals';

    author = DefaultLibraryAuthor;

    metadata?: CliProcessorMetadata = {
        sealed: true,
        icon: CliIcon.Bug,
        module: 'system',
        hidden: true,
    };

    processors?: ICliCommandProcessor[] = [
        {
            command: 'processors',
            description: 'List all registered command processors',
            metadata: { icon: CliIcon.Extension, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;
                const registry =
                    context.services.getRequired(
                        ICliCommandProcessorRegistry_TOKEN,
                    );

                const rows: string[][] = [];
                for (const p of registry.processors) {
                    // Arrow function captures `this` from class instance for countProcessors()
                    const childCount = this.countProcessors(p.processors || []);
                    rows.push([
                        p.command,
                        p.aliases?.join(', ') || '-',
                        p.version || '-',
                        this.categoryOf(p, context),
                        p.metadata?.sealed ? 'yes' : 'no',
                        p.metadata?.hidden ? 'yes' : 'no',
                        String(childCount),
                        p.originalProcessor?.metadata?.module || '-',
                        p.author?.name || '-',
                    ]);
                }

                await context.view.table(
                    [
                        'Command',
                        { header: 'Aliases', optional: true },
                        { header: 'Version', optional: true },
                        'Module',
                        { header: 'Sealed', optional: true },
                        { header: 'Hidden', optional: true },
                        { header: 'Children', align: 'right' },
                        { header: 'Extends', optional: true },
                        { header: 'Author', optional: true },
                    ],
                    rows,
                    {
                        title: 'Registered Processors:',
                        footer: `Total: ${registry.processors.length} root processors`,
                    },
                );
            },
        } as ICliCommandProcessor,
        {
            command: 'modules',
            description: 'List all loaded CLI modules',
            metadata: { icon: CliIcon.Module, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;

                const moduleRegistry = context.services.get(
                    ICliModuleRegistry_TOKEN,
                );
                if (!moduleRegistry) {
                    writer.writeError('Module registry not available.');
                    return;
                }

                const modules = moduleRegistry.getAll();

                const rows: string[][] = modules.map((m: ICliModule) => [
                    m.name,
                    m.version || '-',
                    m.description || '-',
                    String(m.processors?.length || 0),
                    m.dependencies?.join(', ') || '-',
                ]);

                await context.view.table(
                    [
                        { header: 'Name', truncate: 'middle' },
                        'Version',
                        { header: 'Description', truncate: 'end', optional: true },
                        { header: 'Processors', align: 'right' },
                        { header: 'Dependencies', truncate: 'end', optional: true },
                    ],
                    rows,
                    {
                        title: 'Loaded Modules:',
                        footer: `Total: ${modules.length} modules`,
                    },
                );
            },
        } as ICliCommandProcessor,
        {
            command: 'state',
            description: 'Inspect all state stores and their values',
            metadata: { icon: CliIcon.Database, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;
                const snapshot = collectDiagnostics(context);
                if (!snapshot) return;

                const entries = snapshot.stateStores;

                writer.writeln(
                    writer.wrapInColor(
                        'State Stores:',
                        CliForegroundColor.Yellow,
                    ),
                );
                writer.writeln();

                if (entries.length === 0) {
                    writer.writeln('  No state stores initialized yet.');
                } else {
                    for (const entry of entries) {
                        writer.writeln(
                            `  ${writer.wrapInColor(entry.name, CliForegroundColor.Cyan)}:`,
                        );
                        writer.writeJson(entry.state);
                        writer.writeln();
                    }
                }

                writer.writeln(
                    `Total: ${writer.wrapInColor(String(entries.length), CliForegroundColor.Cyan)} stores`,
                );
            },
        } as ICliCommandProcessor,
        {
            command: 'services',
            description: 'List all registered services in the DI container',
            metadata: { icon: CliIcon.Gear, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;

                const snapshot = collectDiagnostics(context);
                if (!snapshot) return;
                const details = snapshot.services;

                await context.view.table(
                    [{ header: 'Token', truncate: 'middle' }, 'Type', 'Multi'],
                    details.map((d) => [
                        d.token,
                        d.type,
                        d.multi ? 'yes' : 'no',
                    ]),
                    {
                        title: 'Registered Services:',
                        footer: `Total: ${details.length} services`,
                    },
                );
            },
        } as ICliCommandProcessor,
        {
            command: 'environment',
            description: 'Show browser, terminal, and framework information',
            metadata: { icon: CliIcon.Network, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;
                const snapshot = context.services.get(ICliDiagnostics_TOKEN)?.collect();

                await context.view.keyValue(
                    [
                        ['Core Version', coreVersionOf(snapshot)],
                        ...(snapshot ? [['CLI Version', snapshot.cliVersion] as [string, string]] : []),
                        ['Framework', context.services.get<string>('cli-framework') ?? 'vanilla'],
                        ['Terminal Cols', context.terminal.cols],
                        ['Terminal Rows', context.terminal.rows],
                        ['Log Level', context.options?.logLevel ?? 'default'],
                    ],
                    { title: 'Environment:' },
                );

                if (typeof navigator !== 'undefined') {
                    await context.view.keyValue([
                        ['User Agent', navigator.userAgent],
                        ['Language', navigator.language],
                        ['Platform', navigator.platform],
                        ['Online', String(navigator.onLine)],
                        ['Cookies Enabled', String(navigator.cookieEnabled)],
                    ]);
                } else {
                    writer.writeln('Browser information not available.');
                }
                if (!snapshot) {
                    writer.writeln();
                    writer.writeInfo(DIAGNOSTICS_MISSING);
                }
            },
        } as ICliCommandProcessor,
        {
            command: 'history',
            description: 'Show command history statistics',
            metadata: { icon: CliIcon.Logs, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;
                const snapshot = collectDiagnostics(context);
                if (!snapshot) return;

                const commands = snapshot.history;
                const total = commands.length;

                const stats: [string, string | number][] = [['Total Commands', total]];
                if (total > 0) {
                    stats.push(['Unique Commands', new Set(commands.map((c) => c.split(' ')[0])).size]);
                }
                await context.view.keyValue(stats, { title: 'Command History Stats:' });

                if (total > 0) {
                    const freq = new Map<string, number>();
                    for (const cmd of commands) {
                        const root = cmd.split(' ')[0];
                        freq.set(root, (freq.get(root) || 0) + 1);
                    }
                    const top = Array.from(freq.entries())
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 10);
                    await context.view.table(
                        ['Command', { header: 'Count', align: 'right' }],
                        top.map(([cmd, count]) => [cmd, count]),
                        { title: 'Most Used:' },
                    );

                    const recent = commands.slice(-10);
                    await context.view.table(
                        [{ header: '#', align: 'right' }, { header: 'Command', truncate: 'end' }],
                        recent.map((command, i) => [commands.length - (recent.length - 1 - i), command]).reverse(),
                        { title: 'Recent Commands:' },
                    );
                }
            },
        } as ICliCommandProcessor,
        {
            command: 'health',
            description:
                'Check system health: storage, connectivity, processor status',
            metadata: { icon: CliIcon.Heart, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;

                const ok = (text: string): CliViewCell => ({ text, status: 'success' });
                const check = (good: boolean, yes: string, no: string): CliViewCell =>
                    good ? ok(yes) : { text: no, status: 'error' };
                const checks: [string, CliViewCell][] = [];

                checks.push(['IndexedDB', check(typeof indexedDB !== 'undefined', 'available', 'unavailable')]);

                let localStorageAvailable = false;
                try {
                    localStorage.setItem('__cli_health_test', '1');
                    localStorage.removeItem('__cli_health_test');
                    localStorageAvailable = true;
                } catch {
                    // not available
                }
                checks.push(['localStorage', check(localStorageAvailable, 'available', 'unavailable')]);

                const online =
                    typeof navigator !== 'undefined' ? navigator.onLine : false;
                checks.push(['Network', check(online, 'online', 'offline')]);

                const registry =
                    context.services.getRequired(
                        ICliCommandProcessorRegistry_TOKEN,
                    );
                checks.push(['Processors', ok(`${registry.processors.length} loaded`)]);

                try {
                    const moduleRegistry =
                        context.services.getRequired(
                            ICliModuleRegistry_TOKEN,
                        );
                    checks.push(['Modules', ok(`${moduleRegistry.getAll().length} loaded`)]);
                } catch {
                    checks.push(['Modules', { text: 'registry not available', status: 'warning' }]);
                }

                const snapshot = context.services.get(ICliDiagnostics_TOKEN)?.collect();
                if (snapshot) {
                    checks.push([
                        'WASM Accelerator',
                        snapshot.wasmAccelerated ? ok('loaded') : { text: 'using JS fallback', status: 'warning' },
                    ]);
                    checks.push(['History', ok(`${snapshot.history.length} commands stored`)]);
                }

                await context.view.keyValue(checks, { title: 'Health Check:' });
                if (!snapshot) {
                    writer.writeInfo(DIAGNOSTICS_MISSING);
                }
            },
        } as ICliCommandProcessor,
        {
            command: 'export',
            description: 'Export all debug info as JSON',
            metadata: { icon: CliIcon.Save, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;
                const registry =
                    context.services.getRequired(
                        ICliCommandProcessorRegistry_TOKEN,
                    );
                const snapshot = collectDiagnostics(context);
                if (!snapshot) return;

                const report: Record<string, any> = {
                    versions: {
                        core: coreVersionOf(snapshot),
                        cli: snapshot.cliVersion,
                    },
                    wasmAccelerated: snapshot.wasmAccelerated,
                    environment: {
                        userAgent:
                            typeof navigator !== 'undefined'
                                ? navigator.userAgent
                                : 'N/A',
                        language:
                            typeof navigator !== 'undefined'
                                ? navigator.language
                                : 'N/A',
                        platform:
                            typeof navigator !== 'undefined'
                                ? navigator.platform
                                : 'N/A',
                        online:
                            typeof navigator !== 'undefined'
                                ? navigator.onLine
                                : false,
                        terminalCols: context.terminal.cols,
                        terminalRows: context.terminal.rows,
                    },
                    processors: registry.processors.map((p) => ({
                        command: p.command,
                        aliases: p.aliases || [],
                        version: p.version || null,
                        module: this.categoryOf(p, context),
                        sealed: p.metadata?.sealed || false,
                        hidden: p.metadata?.hidden || false,
                        children: this.countProcessors(p.processors || []),
                        extends: p.originalProcessor?.metadata?.module || null,
                    })),
                    history: {
                        total: snapshot.history.length,
                    },
                    state: snapshot.stateStores,
                };

                try {
                    const moduleRegistry =
                        context.services.getRequired(
                            ICliModuleRegistry_TOKEN,
                        );
                    report['modules'] = moduleRegistry
                        .getAll()
                        .map((m: ICliModule) => ({
                            name: m.name,
                            version: m.version || null,
                            description: m.description || null,
                            processors: m.processors?.length || 0,
                            dependencies: m.dependencies || [],
                        }));
                } catch {
                    report['modules'] = 'registry not available';
                }

                report['services'] = snapshot.serviceTokens;

                try {
                    const serverManager =
                        context.services.getRequired(
                            ICliServerManager_TOKEN,
                        );
                    if (serverManager && serverManager.connections.size > 0) {
                        report['servers'] = Array.from(
                            serverManager.connections.entries(),
                        ).map(([name, conn]) => ({
                            name,
                            url: conn.config.url,
                            connected: conn.connected,
                            commands: conn.connected ? conn.commands.length : 0,
                        }));
                    }
                } catch {
                    // skip
                }

                writer.writeJson(report);
            },
        } as ICliCommandProcessor,
        {
            command: 'servers',
            description: 'List configured servers and their connection status',
            metadata: { icon: CliIcon.Server, module: 'system' },
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const { writer } = context;

                const manager = context.services.get(
                    ICliServerManager_TOKEN,
                );

                if (!manager) {
                    writer.writeInfo('No server client installed.');
                    return;
                }

                if (manager.connections.size === 0) {
                    writer.writeInfo('No servers configured.');
                    return;
                }

                const rows: CliViewCell[][] = [];
                for (const [name, connection] of manager.connections) {
                    rows.push([
                        name,
                        connection.config.url,
                        connection.connected
                            ? { text: 'Connected', status: 'success' }
                            : { text: 'Disconnected', status: 'error' },
                        connection.connected
                            ? String(connection.commands.length)
                            : '-',
                        connection.config.timeout
                            ? `${connection.config.timeout}ms`
                            : 'default',
                    ]);
                }

                const connected = Array.from(
                    manager.connections.values(),
                ).filter((c) => c.connected).length;
                const total = manager.connections.size;
                await context.view.table(
                    [
                        'Name',
                        { header: 'URL', truncate: 'middle' },
                        'Status',
                        { header: 'Commands', align: 'right' },
                        { header: 'Timeout', optional: true },
                    ],
                    rows,
                    {
                        title: 'Configured Servers:',
                        footer: `Total: ${total} servers (${connected} connected)`,
                    },
                );
            },
        } as ICliCommandProcessor,
    ];

    async processCommand(
        _: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;
        const registry = context.services.getRequired(
            ICliCommandProcessorRegistry_TOKEN,
        );

        const summaryFramework = context.services.get<string>('cli-framework') ?? 'vanilla';
        const summaryModuleRegistry = context.services.get(
            ICliModuleRegistry_TOKEN,
        );
        const summaryServerManager = context.services.get(
            ICliServerManager_TOKEN,
        );
        const snapshot = collectDiagnostics(context);
        if (!snapshot) return;
        const wasmStatus = snapshot.wasmAccelerated ? 'active' : 'inactive (JS fallback)';

        const lines: [string, string | number][] = [
            ['Core Version', coreVersionOf(snapshot)],
            ['CLI Version', snapshot.cliVersion],
            ['Framework', summaryFramework],
            ['Terminal', `${context.terminal.cols}x${context.terminal.rows}`],
            ['Processors', registry.processors.length],
        ];

        if (summaryModuleRegistry) {
            lines.push(['Modules', summaryModuleRegistry.getAll().length]);
        }

        if (summaryServerManager && summaryServerManager.connections.size > 0) {
            const connected = Array.from(
                summaryServerManager.connections.values(),
            ).filter((c) => c.connected).length;
            lines.push(['Servers', `${connected}/${summaryServerManager.connections.size} connected`]);
        }

        const timeToPromptMs = snapshot.timeToPromptMs;
        if (timeToPromptMs !== undefined) {
            lines.push(['Time to prompt', `${Math.round(timeToPromptMs)} ms`]);
        }

        lines.push(
            ['History', `${snapshot.history.length} commands`],
            ['WASM Accelerator', wasmStatus],
        );

        await context.view.keyValue(lines, { title: 'CLI Debug Info' });
        await context.view.keyValue(
            (this.processors || []).map((sub) => [`debug ${sub.command}`, sub.description] as [string, string]),
            { title: `${CliIcon.Light} Subcommands:` },
        );
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        writer.writeln(
            t.t('cli.debug.long_description', 'Displays detailed system diagnostics and CLI internals.'),
        );
        writer.writeln(
            t.t('cli.debug.hidden_note', 'This command is hidden from the help listing but accessible directly.'),
        );
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(
            `  ${writer.wrapInColor('debug', CliForegroundColor.Cyan)}                  ${t.t('cli.debug.summary', 'System summary')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug processors', CliForegroundColor.Cyan)}       ${t.t('cli.debug.processors', 'All registered processors')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug modules', CliForegroundColor.Cyan)}          ${t.t('cli.debug.modules', 'All loaded modules')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug state', CliForegroundColor.Cyan)}            ${t.t('cli.debug.state', 'Inspect state stores')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug services', CliForegroundColor.Cyan)}         List DI services`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug environment', CliForegroundColor.Cyan)}      Browser/terminal info`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug history', CliForegroundColor.Cyan)}          Command history stats`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug health', CliForegroundColor.Cyan)}           System health check`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug export', CliForegroundColor.Cyan)}           Export all as JSON`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('debug servers', CliForegroundColor.Cyan)}          Server connections`,
        );
    }

    /** The category `help` lists a command under: its own, else the module that provides it, else "Commands". */
    private categoryOf(p: ICliCommandProcessor, context: ICliExecutionContext): string {
        const owner = context.services
            .get(ICliModuleRegistry_TOKEN)
            ?.getAll()
            .find((m) => m.processors?.some((o) => o.command.toLowerCase() === p.command.toLowerCase()))?.name;
        return p.metadata?.module || owner || context.translator.t('cli.help.category.commands', 'Commands');
    }

    private countProcessors(processors: ICliCommandProcessor[]): number {
        let count = processors.length;
        for (const p of processors) {
            if (p.processors) {
                count += this.countProcessors(p.processors);
            }
        }
        return count;
    }
}
