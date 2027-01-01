import { movedCommandLines } from '../../executor/moved-commands';
import {
    ICliExecutionContext,
    CliProcessCommand,
    ICliCommandProcessor,
    CliForegroundColor,
    CliIcon,
    ICliCommandProcessorRegistry,
    writeWrapped,
    isJsonOutput,
    writeJsonResult,
    translateCommandDescription,
    translateLongDescription,
    translateExample,
    translateOptionDescription,
    translateOptionExample,
    translateChoiceLabel,
    ICliServerManager,
    ICliServerManager_TOKEN,
    ICliModuleRegistry_TOKEN,
    CliCommandCategory,
    ICliTranslationService,
    isLazyCommand,
    CliViewCell,
    CliViewTreeNode,
} from '@qodalis/cli-core';
import { resolveWithSpinner } from '../../executor/lazy-resolve';
import { CliProcessorsRegistry_TOKEN } from '../../tokens';

const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

/** The standard categories: translation key suffix and English name. `shell` and `settings` come first in `help`. */
const CATEGORIES: Record<CliCommandCategory, string> = {
    shell: 'Shell',
    settings: 'Settings',
    files: 'Files',
    text: 'Text and data',
    network: 'Network',
    encoding: 'Encoding',
    generators: 'Generators',
    datetime: 'Date and time',
    browser: 'Browser',
    system: 'System',
    server: 'Server',
    productivity: 'Productivity',
    games: 'Games',
};
const FIRST_CATEGORIES = ['shell', 'settings'];
/** The group of a command that has no category and no providing module: after every other group. */
const LAST_RESORT = '\0';

interface HelpGroup {
    name: string;
    /** 0: a standard category, 1: another string, 2: a connected server's commands */
    rank: number;
    processors: ICliCommandProcessor[];
}

/** The rendering of `help` (loaded on first use by {@link CliHelpCommandProcessor}). */
export class CliHelpRenderer {
    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const { writer } = context;
        const t = context.translator;
        const registry = context.services.getRequired<ICliCommandProcessorRegistry>(
            CliProcessorsRegistry_TOKEN,
        );

        const [_, ...commandsToHelp] = command.command.split(' ');

        // `help --json`: what can be called, as data (see `ICliCommandProcessorRegistry.describe`)
        if (isJsonOutput(command.args)) {
            const tree = registry.describe?.({ command: commandsToHelp.join(' '), translator: context.translator });
            if (!tree) {
                writeJsonResult(
                    context,
                    { success: false, error: t.t('cli.help.json_unsupported', 'This engine cannot describe its commands.'), errorCode: 'not_supported' },
                    { exitCode: 1 },
                );
            } else if (commandsToHelp.length === 0) {
                writeJsonResult(context, tree);
            } else if (tree.length === 0) {
                writeJsonResult(
                    context,
                    { success: false, error: t.t('cli.help.unknown_command', 'Unknown command: {command}', { command: commandsToHelp.join(' ') }), errorCode: 'not_found' },
                    { exitCode: 1 },
                );
            } else {
                writeJsonResult(context, tree[0]);
            }
            return;
        }

        if (commandsToHelp.length === 0) {
            await context.executor.executeCommand('version', context);

            const sortedModules = this.groupCommands(
                registry.processors.filter((p) => !p.metadata?.hidden),
                context,
            );

            for (const { name: displayName, processors } of sortedModules) {
                await context.view.section(displayName);
                await context.view.table(
                    [
                        { header: t.t('cli.help.column.command', 'Command'), truncate: 'middle' },
                        { header: t.t('cli.help.column.aliases', 'Aliases'), optional: true },
                        { header: t.t('cli.help.column.description', 'Description'), truncate: 'end' },
                    ],
                    processors.map((processor) => [
                        {
                            text: `${processor?.metadata?.icon || CliIcon.Extension} ${processor.command}`,
                            style: 'accent',
                        },
                        processor.aliases?.join(', '),
                        this.translateDescription(
                            processor.description,
                            processor.command,
                            context,
                            processor.descriptionKey,
                        ),
                    ]),
                );
            }

            await context.view.section(t.t('cli.help.shortcuts', 'Shortcuts'));
            await context.executor.executeCommand('hotkeys', context);

            await context.view.hint(
                `${t.t('cli.help.type', 'Type')} ${t.t('cli.help.help_command', 'help <command>')} ${t.t('cli.help.for_details', 'for detailed information')}`,
            );
        } else {
            let processor = registry.findProcessor(
                commandsToHelp[0],
                commandsToHelp.slice(1),
            );

            if (processor && isLazyCommand(processor)) {
                // The long help of a command is code (`writeDescription`): load it. When it cannot be loaded, the
                // stub's own description, parameters and examples are shown
                try {
                    processor = await resolveWithSpinner(registry, processor, context.spinner);
                } catch (e) {
                    context.logger?.warn?.(`Loading the "${commandsToHelp.join(' ')}" command for help failed:`, e);
                }
            }

            const moved = !processor && commandsToHelp.length === 1 ? movedCommandLines(t, commandsToHelp[0]) : undefined;

            if (processor) {
                await this.writeProcessorDescription(
                    processor,
                    context,
                    this.commandPath(registry, commandsToHelp) || processor.command,
                );
            } else if (moved) {
                // A command that moved to a package: where it lives, as when it is typed
                moved.forEach((line) => writer.writeError(line));
            } else {
                await context.view.error(
                    t.t('cli.help.unknown_command', 'Unknown command: {command}', { command: commandsToHelp[0] }),
                    { hint: `${t.t('cli.help.type', 'Type')} help ${t.t('cli.help.see_all', 'to see all available commands')}` },
                );
            }
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer } = context;
        const t = context.translator;
        writer.writeln(t.t('cli.help.long_description', 'Displays help information for commands'));
        writer.writeln();
        writer.writeln(
            writer.wrapInColor(t.t('cli.common.usage', 'Usage:'), CliForegroundColor.Yellow),
        );
        writer.writeln(
            `  ${writer.wrapInColor('help', CliForegroundColor.Cyan)}                    ${t.t('cli.help.show_all', 'Show all available commands')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('help <command>', CliForegroundColor.Cyan)}            ${t.t('cli.help.show_details', 'Show details for a command')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('help <command> <sub>', CliForegroundColor.Cyan)}      ${t.t('cli.help.show_sub_details', 'Show details for a subcommand')}`,
        );
        writer.writeln();
        writer.writeln(
            writer.wrapInColor(t.t('cli.common.examples', 'Examples:'), CliForegroundColor.Yellow),
        );
        writer.writeln(
            `  help pkg                         ${DIM}# ${t.t('cli.help.example_pkg', 'Package manager help')}${RESET}`,
        );
        writer.writeln(
            `  help theme apply                 ${DIM}# ${t.t('cli.help.example_theme', 'Theme apply subcommand help')}${RESET}`,
        );
    }

    private translateDescription(
        description: string | undefined,
        processorCommand: string,
        context: ICliExecutionContext,
        descriptionKey?: string,
    ): string {
        return translateCommandDescription(
            context.translator,
            processorCommand.split('.'),
            { description, descriptionKey },
        );
    }

    /**
     * Canonical path of the command being described (`server.status` for
     * `help srv ping`), so a sub-command's translation keys include its
     * parents: `cli.server.status.description`.
     */
    private commandPath(
        registry: ICliCommandProcessorRegistry,
        words: string[],
    ): string {
        const path: string[] = [];
        let candidates: ICliCommandProcessor[] | undefined = registry.processors;
        for (const word of words) {
            const lower = word.toLowerCase();
            const match: ICliCommandProcessor | undefined = candidates?.find(
                (p) =>
                    p.command.toLowerCase() === lower ||
                    p.aliases?.some((a) => a.toLowerCase() === lower),
            );
            if (!match) break;
            path.push(match.command);
            candidates = match.processors;
        }
        return path.join('.');
    }

    private async writeProcessorDescription(
        processor: ICliCommandProcessor,
        context: ICliExecutionContext,
        keyPath: string,
    ) {
        const { writer, view } = context;
        const t = context.translator;

        // ── Header: the name, the short description, then the facts ──
        await view.section(processor.command);
        if (processor.description) {
            writeWrapped(
                context,
                this.translateDescription(processor.description, keyPath, context, processor.descriptionKey),
                2,
            );
        }
        const facts: [string, CliViewCell][] = [];
        if (processor.version) {
            facts.push([t.t('cli.help.column.version', 'Version'), processor.version]);
        }
        if (processor.aliases?.length) {
            facts.push([t.t('cli.help.aliases', 'Aliases:').replace(/[:：]$/, ''), processor.aliases.join(', ')]);
        }
        if (processor.metadata?.module) {
            facts.push([
                t.t('cli.help.column.module', 'Module'),
                this.categoryLabel(processor.metadata.module, t),
            ]);
        }
        if (processor.author?.name) {
            facts.push([t.t('cli.help.column.author', 'Author'), processor.author.name]);
        }
        if (facts.length > 0) await view.keyValue(facts);

        // ── Extension chain ──────────────────────────────────────
        if (processor.originalProcessor) {
            const chain = (current: ICliCommandProcessor): CliViewTreeNode => ({
                label: { text: current.command, style: 'accent' },
                detail: [
                    current.version ? `v${current.version}` : '',
                    `(${this.categoryLabel(current.metadata?.module || 'unknown', t)})`,
                ]
                    .filter(Boolean)
                    .join(' '),
                children: current.originalProcessor ? [chain(current.originalProcessor)] : undefined,
            });
            await view.tree([chain(processor.originalProcessor)], {
                title: t.t('cli.help.extension_chain', 'Extension chain'),
            });
        }

        // ── Description ──────────────────────────────────────────
        const path = keyPath.split('.');
        const longDescription = translateLongDescription(t, path, processor);
        if (longDescription) {
            writer.writeln();
            writeWrapped(context, longDescription, 2);
        }
        if (processor.writeDescription) {
            // An eager command whose help text is code in a chunk (`loadBody`): the chunk loads first, so the text is
            // written here, in order. When it cannot load, the short description stands in
            const loadBody = (processor as { loadBody?: (c: ICliExecutionContext) => Promise<unknown> }).loadBody;
            const ready = loadBody ? await loadBody.call(processor, context) : true;
            writer.writeln();
            if (ready) processor.writeDescription(context);
            else if (processor.description) writer.writeln(`  ${processor.description}`);
        }
        if (processor.examples?.length) {
            await view.list(
                processor.examples.map((example, index) => translateExample(t, path, index, example)),
                { title: t.t('cli.common.examples', 'Examples:').replace(/[:：]$/, '') },
            );
        }

        // ── Subcommands ──────────────────────────────────────────
        if (processor.processors?.length) {
            await view.tree(
                processor.processors.map((sub) => ({
                    label: { text: sub.command, style: 'accent' as const },
                    detail: [
                        this.translateDescription(sub.description, `${keyPath}.${sub.command}`, context, sub.descriptionKey),
                        sub.aliases?.length ? `(${sub.aliases.join(', ')})` : '',
                    ]
                        .filter(Boolean)
                        .join(' '),
                })),
                { title: t.t('cli.help.subcommands', 'Subcommands') },
            );
        }

        // ── Parameters ───────────────────────────────────────────
        const commandParams = processor.parameters || [];
        const globalParams = context.executor.getGlobalParameters();

        if (commandParams.length > 0) {
            await this.writeParameters(
                commandParams,
                context,
                t.t('cli.help.options', 'Options'),
                path,
            );
        }

        if (globalParams.length > 0) {
            // --help, --version, --context: translated by the language packs
            await this.writeParameters(
                globalParams.map((param) => ({
                    ...param,
                    description: t.t(`cli.help.global_${param.name}`, param.description),
                })),
                context,
                t.t('cli.help.global_options', 'Global options'),
            );
        }

        // ── Server commands of the same name ─────────────────────
        const hidden = context.services
            .get<ICliServerManager>(ICliServerManager_TOKEN)
            ?.hiddenCommands.filter((h) => h.localCommand === processor.command);
        if (hidden?.length) {
            writer.writeln();
            for (const h of hidden) {
                writeWrapped(
                    context,
                    `${writer.wrapInColor('◇', CliForegroundColor.Magenta)} ${t.t('cli.help.hides_server_command', 'Server "{server}" also has "{command}": run it as {key}', { server: h.server, command: h.command, key: `${h.server}:${h.command}` })}`,
                    2,
                );
            }
        }

        // ── Server notice ────────────────────────────────────────
        if (processor.metadata?.requireServer) {
            const server = processor.metadata.server as string | undefined;
            writer.writeWarning(
                server
                    ? t.t('cli.help.runs_on_server', 'Runs on server {server}', { server })
                    : t.t('cli.help.requires_server', 'Requires a connected server'),
            );
        }
    }

    /**
     * The commands by category: `shell`, `settings`, the other standard categories by display name, other strings,
     * then the connected servers. A command without a category is listed under the module that provides it.
     */
    private groupCommands(processors: ICliCommandProcessor[], context: ICliExecutionContext): HelpGroup[] {
        const t = context.translator;
        const owners = new Map<string, string>();
        for (const mod of context.services.get(ICliModuleRegistry_TOKEN)?.getAll() ?? []) {
            for (const p of mod.processors ?? []) {
                const key = p.command.toLowerCase();
                if (!owners.has(key)) owners.set(key, mod.name);
            }
        }

        const groups = new Map<string, HelpGroup>();
        for (const processor of processors) {
            let module = processor.metadata?.module || owners.get(processor.command.toLowerCase()) || LAST_RESORT;
            // `@qodalis/cli-server` joins the "Server" category, not a second heading of the same name
            const named = /^@qodalis\/cli-(.+)$/.exec(module)?.[1];
            if (named && Object.prototype.hasOwnProperty.call(CATEGORIES, named)) module = named;
            let group = groups.get(module);
            if (!group) {
                const standard = Object.prototype.hasOwnProperty.call(CATEGORIES, module);
                group = {
                    name: this.categoryLabel(module, t),
                    rank: standard ? 0 : module === LAST_RESORT ? 3 : module.startsWith('server:') ? 2 : 1,
                    processors: [],
                };
                groups.set(module, group);
            }
            group.processors.push(processor);
        }

        const first = (module: string) => FIRST_CATEGORIES.indexOf(module);
        return [...groups.entries()]
            .sort(([ma, a], [mb, b]) => {
                if (a.rank !== b.rank) return a.rank - b.rank;
                if (a.rank === 0 && (first(ma) >= 0 || first(mb) >= 0)) {
                    return (first(ma) < 0 ? 99 : first(ma)) - (first(mb) < 0 ? 99 : first(mb));
                }
                return a.name.localeCompare(b.name, validLocale(t.getLocale()));
            })
            .map(([, group]) => group);
    }

    /** The heading a category or module is listed under (translated for a standard category). */
    private categoryLabel(module: string, t: ICliTranslationService): string {
        if (module === LAST_RESORT) return t.t('cli.help.category.commands', 'Commands');
        return Object.prototype.hasOwnProperty.call(CATEGORIES, module)
            ? t.t(`cli.help.category.${module}`, CATEGORIES[module as CliCommandCategory])
            : this.formatModuleName(module);
    }

    private formatModuleName(module: string): string {
        // @qodalis/cli-server → Server
        if (module.startsWith('@qodalis/cli-')) {
            const name = module.replace('@qodalis/cli-', '');
            return name.charAt(0).toUpperCase() + name.slice(1);
        }
        // server:myhost → Server (myhost)
        if (module.startsWith('server:')) {
            const name = module.substring(7);
            return `Server (${name})`;
        }
        // inventory → Inventory
        return module.charAt(0).toUpperCase() + module.slice(1);
    }

    /** The options of a command (or the global ones) as one table: option, type, description and what else is known of it. */
    private async writeParameters(
        params: {
            name: string;
            aliases?: string[];
            type: string;
            description: string;
            descriptionKey?: string;
            required: boolean;
            defaultValue?: any;
            allowedValues?: string[];
            examples?: string[];
        }[],
        context: ICliExecutionContext,
        title: string,
        path?: string[],
    ): Promise<void> {
        const translator = context.translator;
        const rows = params.map((param) => {
            const aliases = param.aliases?.length ? `, ${param.aliases.map((a) => `-${a}`).join(', ')}` : '';
            // Command options are translated (`cli.<path>.options.<name>.*`); global ones are passed translated
            const description = path ? translateOptionDescription(translator, path, param) : param.description;
            const notes: string[] = [];
            if (param.required) notes.push(translator.t('cli.help.required', '(required)').replace(/^\((.*)\)$/, '$1'));
            if (param.defaultValue !== undefined && !param.required) notes.push(`[${param.defaultValue}]`);
            if (param.allowedValues?.length) {
                notes.push(
                    `${translator.t('cli.help.one_of', 'one of:')} ${param.allowedValues
                        .map((v) => {
                            const label = path ? translateChoiceLabel(translator, path, param.name, v) : undefined;
                            return label ? `${v} (${label})` : v;
                        })
                        .join(', ')}`,
                );
            }
            if (param.examples?.length) {
                notes.push(
                    `${translator.t('cli.help.for_example', 'e.g.')} ${param.examples
                        .map((v, i) => (path ? translateOptionExample(translator, path, param.name, i, v) : v))
                        .join(', ')}`,
                );
            }
            return [
                { text: `--${param.name}${aliases}`, style: 'accent' as const },
                `<${param.type}>`,
                description,
                notes.join('; '),
            ];
        });
        // The Notes column is there only when an option has notes
        const hasNotes = rows.some((row) => row[3]);
        await context.view.table(
            [
                { header: translator.t('cli.help.column.option', 'Option'), truncate: 'middle' },
                { header: translator.t('cli.help.column.type', 'Type'), optional: true },
                { header: translator.t('cli.help.column.description', 'Description'), truncate: 'end' },
                ...(hasNotes ? [translator.t('cli.help.column.notes', 'Notes')] : []),
            ],
            hasNotes ? rows : rows.map((row) => row.slice(0, 3)),
            { title },
        );
    }
}

/** A language tag `localeCompare` accepts (`en_US` is read as `en-US`); anything else (`''`) sorts by the default locale. */
function validLocale(locale: string | undefined): string | undefined {
    try {
        return Intl.getCanonicalLocales((locale ?? '').replace('_', '-'))[0];
    } catch {
        return undefined;
    }
}
