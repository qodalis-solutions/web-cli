import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    CliStateConfiguration,
    ICliCommandAuthor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliConfigurationOption,
    ICliExecutionContext,
    ICliTranslationService,
    ICliTranslationService_TOKEN,
    DefaultLibraryAuthor,
    resolveConfigurationCategories,
    joinShellWords,
    splitShellWords,
} from '@qodalis/cli-core';

import { CliProcessorsRegistry_TOKEN } from '../../tokens';
import {
    applySystemSettings,
    buildConfigureDefaults,
    configureStateConfiguration,
    SYSTEM_OPTIONS,
} from '../../services/cli-configure-restore';
import { ConfigureState } from './types';
import { LIBRARY_VERSION } from '../../version';

export class CliConfigureCommandProcessor implements ICliCommandProcessor {
    command = 'configure';

    description = 'Manage system and plugin configuration';

    author?: ICliCommandAuthor | undefined = DefaultLibraryAuthor;

    version = LIBRARY_VERSION;

    processors?: ICliCommandProcessor[] | undefined = [];

    metadata?: CliProcessorMetadata | undefined = {
        sealed: true,
        icon: '⚙',
        module: 'settings',
    };

    stateConfiguration?: CliStateConfiguration | undefined =
        configureStateConfiguration();

    constructor() {
        this.processors = [
            this.buildListProcessor(),
            this.buildGetProcessor(),
            this.buildSetProcessor(),
            this.buildResetProcessor(),
        ];
    }

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const registry =
            context.services.getRequired<ICliCommandProcessorRegistry>(
                CliProcessorsRegistry_TOKEN,
            );
        const pluginCategories = resolveConfigurationCategories(registry);
        await this.showMainMenu(context, pluginCategories);
    }

    writeDescription?(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;

        writer.writeln(
            t.t(
                'cli.configure.long_description',
                'Manage system and plugin configuration interactively or via subcommands',
            ),
        );
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(
            `  ${writer.wrapInColor('configure', CliForegroundColor.Cyan)}                          ${t.t('cli.configure.open_menu', 'Open interactive configuration menu')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('configure list', CliForegroundColor.Cyan)}                     ${t.t('cli.configure.list_opts', 'List all configuration options')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('configure get <category.key>', CliForegroundColor.Cyan)}       ${t.t('cli.configure.get_value', 'Get a configuration value')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('configure set <category.key> <value>', CliForegroundColor.Cyan)}  ${t.t('cli.configure.set_value', 'Set a configuration value')}`,
        );
        writer.writeln(
            `  ${writer.wrapInColor('configure reset [category]', CliForegroundColor.Cyan)}         ${t.t('cli.configure.reset_defaults', 'Reset configuration to defaults')}`,
        );
        writer.writeln();
        writer.writeln(t.t('cli.common.examples', 'Examples:'));
        writer.writeln(
            `  configure get system.logLevel            ${writer.wrapInColor('# Get the current log level', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  configure set system.logLevel Debug      ${writer.wrapInColor('# Set log level to Debug', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  configure set system.welcomeMessage never ${writer.wrapInColor('# Disable welcome message', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  configure reset system                   ${writer.wrapInColor('# Reset system config to defaults', CliForegroundColor.Green)}`,
        );
        writer.writeln(
            `  configure reset                          ${writer.wrapInColor('# Reset all configuration', CliForegroundColor.Green)}`,
        );
    }

    // ── Interactive menus ───────────────────────────────────────────────

    private async showMainMenu(
        context: ICliExecutionContext,
        pluginCategories: Map<
            string,
            { processorCommand: string; options: ICliConfigurationOption[] }
        >,
    ): Promise<void> {
        const t = context.translator;
        while (true) {
            const menuOptions: { label: string; value: string }[] = [
                {
                    label: t.t('cli.configure.system', 'System'),
                    value: 'system',
                },
            ];

            for (const [category] of pluginCategories) {
                menuOptions.push({
                    label: category.charAt(0).toUpperCase() + category.slice(1),
                    value: category,
                });
            }

            menuOptions.push({
                label: t.t('cli.configure.exit', 'Exit'),
                value: '__exit__',
            });

            const selected = await context.reader.readSelect(
                'Configuration categories:',
                menuOptions,
            );

            if (selected === null || selected === '__exit__') {
                return;
            }

            if (selected === 'system') {
                await this.showCategoryMenu(
                    context,
                    'System',
                    'system',
                    SYSTEM_OPTIONS,
                );
            } else {
                const cat = pluginCategories.get(selected);
                if (cat) {
                    await this.showCategoryMenu(
                        context,
                        selected,
                        selected,
                        cat.options,
                    );
                }
            }
        }
    }

    private async showCategoryMenu(
        context: ICliExecutionContext,
        label: string,
        stateKey: string,
        options: ICliConfigurationOption[],
    ): Promise<void> {
        if (stateKey === 'system') {
            this.refreshLanguageOptions(context);
        }

        while (true) {
            const menuOptions: { label: string; value: string }[] = [];

            for (const opt of options) {
                const currentValue = this.getConfigValue(
                    context,
                    stateKey,
                    opt.key,
                    opt.defaultValue,
                );
                const display = `${opt.label.padEnd(25)} [${this.displayValue(context, stateKey, opt.key, currentValue)}]`;
                menuOptions.push({ label: display, value: opt.key });
            }

            menuOptions.push({
                label: context.translator.t('cli.configure.back', 'Back'),
                value: '__back__',
            });

            const selected = await context.reader.readSelect(
                `${label} settings:`,
                menuOptions,
            );

            if (selected === null || selected === '__back__') {
                return;
            }

            const option = options.find((o) => o.key === selected);
            if (option) {
                await this.editOption(context, stateKey, option);
            }
        }
    }

    private async editOption(
        context: ICliExecutionContext,
        stateKey: string,
        option: ICliConfigurationOption,
    ): Promise<void> {
        const currentValue = this.getConfigValue(
            context,
            stateKey,
            option.key,
            option.defaultValue,
        );

        context.writer.writeln();
        context.writer.writeln(
            `${context.writer.wrapInColor(option.label, CliForegroundColor.Cyan)}: ${option.description}`,
        );
        context.writer.writeln(
            `  ${context.translator.t('cli.configure.current_value', 'Current value:')} ${context.writer.wrapInColor(this.displayValue(context, stateKey, option.key, currentValue), CliForegroundColor.Yellow)}`,
        );
        context.writer.writeln();

        let newValue: any = null;

        switch (option.type) {
            case 'select': {
                if (!option.options) break;
                const selectOptions = option.options.map((o) => ({
                    label:
                        o.value === currentValue
                            ? `${o.label} (current)`
                            : o.label,
                    value: o.value,
                }));
                newValue = await context.reader.readSelect(
                    'Select a value:',
                    selectOptions,
                    { default: currentValue },
                );
                break;
            }
            case 'boolean': {
                newValue = await context.reader.readConfirm(
                    `${option.label}?`,
                    currentValue === true,
                );
                break;
            }
            case 'number': {
                newValue = await context.reader.readNumber(
                    `${option.label}: `,
                    {
                        default:
                            typeof currentValue === 'number'
                                ? currentValue
                                : undefined,
                    },
                );
                break;
            }
            case 'string': {
                // The control starts on the current value and keeps the person on the prompt
                // until the option's validator accepts; an erased line keeps the current value.
                newValue = await context.reader.readLine(`${option.label}: `, {
                    default: currentValue === undefined || currentValue === null ? undefined : String(currentValue),
                    validate: option.validator
                        ? (value: string) => {
                              if (value === '') return null;
                              const result = option.validator!(value);
                              return result.valid
                                  ? null
                                  : result.message ||
                                        context.translator.t(
                                            'cli.configure.invalid_value',
                                            'Invalid value',
                                        );
                          }
                        : undefined,
                });
                if (newValue === '') {
                    newValue = currentValue;
                }
                break;
            }
        }

        if (newValue === null) {
            return;
        }

        // Validate if validator is defined (a string was already checked by the control)
        if (option.validator && option.type !== 'string') {
            const result = option.validator(newValue);
            if (!result.valid) {
                context.writer.writeError(
                    result.message ||
                        context.translator.t(
                            'cli.configure.invalid_value',
                            'Invalid value',
                        ),
                );
                return;
            }
        }

        this.setConfigValue(context, stateKey, option.key, newValue);
        await context.state.persist();

        context.writer.writeSuccess(
            context.translator.t(
                'cli.configure.set_to',
                'Set {label} to {value}',
                { label: option.label, value: String(newValue) },
            ),
        );
        this.noteReload(context, stateKey, option.key);
    }

    /** A value as shown to the user: an unset look reads as the host's default. */
    private displayValue(
        context: ICliExecutionContext,
        stateKey: string,
        key: string,
        value: unknown,
    ): string {
        return value === undefined &&
            stateKey === 'system' &&
            (key === 'look' || key === 'suggestions')
            ? context.translator.t('cli.configure.look.unset', '(host default)')
            : String(value);
    }

    /** The look is read once at start: say so after it changed. */
    private noteReload(
        context: ICliExecutionContext,
        stateKey: string,
        key: string,
    ): void {
        if (stateKey === 'system' && key === 'look') {
            context.writer.writeInfo(
                context.translator.t(
                    'cli.configure.look.reload',
                    'Reload the page to apply the look.',
                ),
            );
        }
    }

    // ── State helpers ───────────────────────────────────────────────────

    private setConfigValue(
        context: ICliExecutionContext,
        stateKey: string,
        key: string,
        value: any,
    ): void {
        const state = context.state.getState<ConfigureState>();

        if (stateKey === 'system') {
            state.system = { ...state.system, [key]: value };
            context.state.updateState({ system: state.system });
            applySystemSettings(state.system, context);
        } else {
            const pluginState = state.plugins[stateKey] || {};
            state.plugins = {
                ...state.plugins,
                [stateKey]: { ...pluginState, [key]: value },
            };
            context.state.updateState({ plugins: state.plugins });
        }

        context.events?.emit(
            'config:changed',
            { category: stateKey, key, value },
            { source: 'configure' },
        );
    }

    private getConfigValue(
        context: ICliExecutionContext,
        stateKey: string,
        key: string,
        defaultValue: any,
    ): any {
        const state = context.state.getState<ConfigureState>();

        if (stateKey === 'system') {
            return state?.system?.[key] ?? defaultValue;
        }

        return state?.plugins?.[stateKey]?.[key] ?? defaultValue;
    }

    /**
     * The language choices are the locales loaded so far: a language pack
     * installed after boot (`pkg add @qodalis/cli-lang-de`) adds one.
     */
    private refreshLanguageOptions(context: ICliExecutionContext): void {
        const langOption = SYSTEM_OPTIONS.find((o) => o.key === 'language');
        const translator = context.services.get<ICliTranslationService>(
            ICliTranslationService_TOKEN,
        );
        const locales = translator?.getAvailableLocales() ?? [];
        if (langOption && locales.length > 0) {
            langOption.options = locales.map((l) => ({
                label: this.getLanguageLabel(l),
                value: l,
            }));
        }
    }

    private getAllOptions(
        registry: ICliCommandProcessorRegistry,
        context: ICliExecutionContext,
    ): { stateKey: string; option: ICliConfigurationOption }[] {
        this.refreshLanguageOptions(context);
        const result: { stateKey: string; option: ICliConfigurationOption }[] =
            [];

        // System options first
        for (const option of SYSTEM_OPTIONS) {
            result.push({ stateKey: 'system', option });
        }

        // Plugin options
        const categories = resolveConfigurationCategories(registry);
        for (const [category, { options }] of categories) {
            for (const option of options) {
                result.push({ stateKey: category, option });
            }
        }

        return result;
    }

    // ── Child processor builders ────────────────────────────────────────

    private buildListProcessor(): ICliCommandProcessor {
        return {
            command: 'list',
            aliases: ['ls'],
            description:
                'List all configuration options and their current values',
            processCommand: async (
                _: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const registry =
                    context.services.getRequired<ICliCommandProcessorRegistry>(
                        CliProcessorsRegistry_TOKEN,
                    );
                const allOptions = this.getAllOptions(registry, context);

                const output: Record<string, Record<string, any>> = {};
                const blocks = new Map<string, [string, string][]>();

                for (const { stateKey, option } of allOptions) {
                    const value = this.getConfigValue(
                        context,
                        stateKey,
                        option.key,
                        option.defaultValue,
                    );

                    const entries = blocks.get(stateKey) ?? [];
                    blocks.set(stateKey, entries);
                    entries.push([
                        `${stateKey}.${option.key}`,
                        this.displayValue(context, stateKey, option.key, value),
                    ]);

                    if (!output[stateKey]) {
                        output[stateKey] = {};
                    }
                    output[stateKey][option.key] = value;
                }

                for (const [stateKey, entries] of blocks) {
                    await context.view.keyValue(entries, {
                        title: stateKey === 'system' ? 'System' : stateKey,
                    });
                }

                context.process.output(output);
            },
        };
    }

    private buildGetProcessor(): ICliCommandProcessor {
        return {
            command: 'get',
            description:
                'Get a configuration value (e.g. configure get system.logLevel)',
            valueRequired: true,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const path = joinShellWords(command.value ?? '');
                const dotIndex = path.indexOf('.');

                if (dotIndex === -1) {
                    context.writer.writeError(
                        context.translator.t(
                            'cli.configure.invalid_format_get',
                            'Invalid format. Use: configure get <category.key>',
                        ),
                    );
                    return;
                }

                const category = path.substring(0, dotIndex);
                const key = path.substring(dotIndex + 1);

                const registry =
                    context.services.getRequired<ICliCommandProcessorRegistry>(
                        CliProcessorsRegistry_TOKEN,
                    );
                const allOptions = this.getAllOptions(registry, context);
                const match = allOptions.find(
                    (o) => o.stateKey === category && o.option.key === key,
                );

                if (!match) {
                    context.writer.writeError(
                        context.translator.t(
                            'cli.configure.unknown_key',
                            'Unknown configuration key: {path}',
                            { path },
                        ),
                    );
                    return;
                }

                const value = this.getConfigValue(
                    context,
                    category,
                    key,
                    match.option.defaultValue,
                );

                context.writer.writeln(
                    `${context.writer.wrapInColor(path, CliForegroundColor.Cyan)} = ${context.writer.wrapInColor(this.displayValue(context, category, key, value), CliForegroundColor.Yellow)}`,
                );
                context.process.output(value);
            },
        };
    }

    private buildSetProcessor(): ICliCommandProcessor {
        return {
            command: 'set',
            description:
                'Set a configuration value (e.g. configure set system.logLevel Debug)',
            valueRequired: true,
            acceptsRawInput: true,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                // `configure set <path> <value>`: the value may be quoted ("a b")
                const [path = '', ...valueWords] =
                    command.positionals ?? splitShellWords(command.value ?? '');

                if (valueWords.length === 0) {
                    context.writer.writeError(
                        context.translator.t(
                            'cli.configure.invalid_format_set',
                            'Invalid format. Use: configure set <category.key> <value>',
                        ),
                    );
                    return;
                }

                const rawValue = valueWords.join(' ');
                const dotIndex = path.indexOf('.');

                if (dotIndex === -1) {
                    context.writer.writeError(
                        context.translator.t(
                            'cli.configure.invalid_format_set',
                            'Invalid format. Use: configure set <category.key> <value>',
                        ),
                    );
                    return;
                }

                const category = path.substring(0, dotIndex);
                const key = path.substring(dotIndex + 1);

                const registry =
                    context.services.getRequired<ICliCommandProcessorRegistry>(
                        CliProcessorsRegistry_TOKEN,
                    );
                const allOptions = this.getAllOptions(registry, context);
                const match = allOptions.find(
                    (o) => o.stateKey === category && o.option.key === key,
                );

                if (!match) {
                    context.writer.writeError(
                        context.translator.t(
                            'cli.configure.unknown_key',
                            'Unknown configuration key: {path}',
                            { path },
                        ),
                    );
                    return;
                }

                // Coerce value based on type
                const coerceResult = this.coerceValue(
                    rawValue,
                    match.option,
                    context.translator,
                );
                if (coerceResult.error) {
                    context.writer.writeError(coerceResult.error);
                    return;
                }
                const coerced = coerceResult.value;

                // Validate if validator is defined
                if (match.option.validator) {
                    const result = match.option.validator(coerced);
                    if (!result.valid) {
                        context.writer.writeError(
                            result.message || `Invalid value for ${path}`,
                        );
                        return;
                    }
                }

                this.setConfigValue(context, category, key, coerced);
                await context.state.persist();

                context.writer.writeSuccess(
                    context.translator.t(
                        'cli.configure.set_success',
                        'Set {path} to {value}',
                        { path, value: String(coerced) },
                    ),
                );
                this.noteReload(context, category, key);
            },
        };
    }

    private buildResetProcessor(): ICliCommandProcessor {
        return {
            command: 'reset',
            description:
                'Reset configuration to defaults (optionally for a specific category)',
            acceptsRawInput: true,
            processCommand: async (
                command: CliProcessCommand,
                context: ICliExecutionContext,
            ) => {
                const t = context.translator;
                const category = joinShellWords(command.value ?? '');

                if (category) {
                    // Reset a specific category
                    if (category === 'system') {
                        const defaults =
                            buildConfigureDefaults(
                                SYSTEM_OPTIONS,
                            );
                        const state = context.state.getState<ConfigureState>();
                        context.state.updateState({
                            system: defaults,
                            plugins: state.plugins,
                        });
                        applySystemSettings(defaults, context);
                        await context.state.persist();
                        context.events?.emit(
                            'config:reset',
                            { category: 'system' },
                            { source: 'configure' },
                        );
                        context.writer.writeSuccess(
                            t.t(
                                'cli.configure.system_reset',
                                'System configuration reset to defaults',
                            ),
                        );
                    } else {
                        const registry =
                            context.services.getRequired<ICliCommandProcessorRegistry>(
                                CliProcessorsRegistry_TOKEN,
                            );
                        const categories =
                            resolveConfigurationCategories(registry);
                        const cat = categories.get(category);

                        if (!cat) {
                            context.writer.writeError(
                                t.t(
                                    'cli.configure.unknown_category',
                                    'Unknown category: {category}',
                                    { category },
                                ),
                            );
                            return;
                        }

                        const defaults =
                            buildConfigureDefaults(
                                cat.options,
                            );

                        const state = context.state.getState<ConfigureState>();
                        const updatedPlugins = {
                            ...state.plugins,
                            [category]: defaults,
                        };
                        context.state.updateState({
                            system: state.system,
                            plugins: updatedPlugins,
                        });
                        await context.state.persist();
                        context.events?.emit(
                            'config:reset',
                            { category },
                            { source: 'configure' },
                        );
                        context.writer.writeSuccess(
                            t.t(
                                'cli.configure.category_reset',
                                'Configuration for "{category}" reset to defaults',
                                { category },
                            ),
                        );
                    }
                } else {
                    // Reset all
                    const confirmed = await context.reader.readConfirm(
                        t.t(
                            'cli.configure.reset_confirm',
                            'Reset all configuration to defaults?',
                        ),
                        false,
                    );

                    if (!confirmed) {
                        context.writer.writeInfo(
                            t.t(
                                'cli.configure.reset_cancelled',
                                'Reset cancelled',
                            ),
                        );
                        return;
                    }

                    context.state.reset();
                    await context.state.persist();

                    // Re-apply system defaults
                    const defaults =
                        buildConfigureDefaults(
                            SYSTEM_OPTIONS,
                        );
                    applySystemSettings(defaults, context);

                    context.writer.writeSuccess(
                        t.t(
                            'cli.configure.all_reset',
                            'All configuration reset to defaults',
                        ),
                    );
                }
            },
        };
    }

    // ── Helpers ─────────────────────────────────────────────────────────

    private coerceValue(
        rawValue: string,
        option: ICliConfigurationOption,
        translator: ICliExecutionContext['translator'],
    ): { value: any; error?: string } {
        switch (option.type) {
            case 'number': {
                const num = Number(rawValue);
                if (isNaN(num)) {
                    return {
                        value: null,
                        error: translator.t(
                            'cli.configure.invalid_number',
                            'Invalid number: {value}',
                            { value: rawValue },
                        ),
                    };
                }
                return { value: num };
            }
            case 'boolean': {
                const lower = rawValue.toLowerCase();
                if (['true', '1', 'yes'].includes(lower))
                    return { value: true };
                if (['false', '0', 'no'].includes(lower))
                    return { value: false };
                return {
                    value: null,
                    error: translator.t(
                        'cli.configure.invalid_boolean',
                        'Invalid boolean value: "{value}". Use true or false.',
                        { value: rawValue },
                    ),
                };
            }
            case 'select':
                if (option.options) {
                    const match = option.options.find(
                        (o) =>
                            String(o.value).toLowerCase() ===
                            rawValue.toLowerCase(),
                    );
                    if (!match) {
                        const validOptions = option.options
                            .map((o) => o.value)
                            .join(', ');
                        return {
                            value: null,
                            error: translator.t(
                                'cli.configure.invalid_options',
                                'Invalid value. Valid options: {options}',
                                { options: validOptions },
                            ),
                        };
                    }
                    return { value: match.value };
                }
                return { value: rawValue };
            default:
                return { value: rawValue };
        }
    }

    private getLanguageLabel(locale: string): string {
        const labels: Record<string, string> = {
            en: 'English',
            es: 'Español',
            fr: 'Français',
            de: 'Deutsch',
            pt: 'Português',
            it: 'Italiano',
            ja: '日本語',
            ko: '한국어',
            zh: '中文',
            ru: 'Русский',
            ar: 'العربية',
            ro: 'Română',
        };
        return labels[locale] || locale;
    }
}
