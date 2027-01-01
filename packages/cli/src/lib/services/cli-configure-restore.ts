import {
    CliLogLevel,
    CliStateConfiguration,
    ICliConfigurationOption,
    ICliExecutionContext,
    ICliStateStore,
    ICliTranslationService,
    ICliTranslationService_TOKEN,
    readLookCache,
    writeLookCache,
} from '@qodalis/cli-core';
import {
    defaultFontSize,
    DEFAULT_TERMINAL_FONT_FAMILY,
} from '../engine/cli-terminal-setup';
import type { ConfigureState } from '../processors/configure/types';

/** Built-in system configuration options. */
export const SYSTEM_OPTIONS: ICliConfigurationOption[] = [
    {
        key: 'logLevel',
        label: 'Log Level',
        description: 'Controls how much logging the CLI outputs',
        type: 'select',
        defaultValue: 'ERROR',
        options: [
            { label: 'None', value: 'None' },
            { label: 'Debug', value: 'Debug' },
            { label: 'Log', value: 'Log' },
            { label: 'Info', value: 'Info' },
            { label: 'Warn', value: 'Warn' },
            { label: 'Error', value: 'Error' },
        ],
    },
    {
        key: 'welcomeMessage',
        label: 'Welcome Message',
        description: 'When to display the welcome message on startup',
        type: 'select',
        defaultValue: 'always',
        options: [
            { label: 'Always', value: 'always' },
            { label: 'Once', value: 'once' },
            { label: 'Daily', value: 'daily' },
            { label: 'Never', value: 'never' },
        ],
    },
    {
        key: 'look',
        label: 'Look',
        description:
            'The look of the CLI (applies on reload); unset: the host decides',
        type: 'select',
        // No stored default: unset means the host's look option decides
        defaultValue: undefined,
        options: [
            { label: 'Modern', value: 'modern' },
            { label: 'Legacy', value: 'legacy' },
        ],
    },
    {
        key: 'suggestions',
        label: 'Suggestions',
        description: 'Completions while typing: popover or list; unset: the host decides',
        type: 'select',
        defaultValue: undefined,
        options: [
            { label: 'Popover', value: 'popover' },
            { label: 'List', value: 'list' },
        ],
    },
    {
        key: 'language',
        label: 'Language',
        description: 'Display language for the CLI interface',
        type: 'select',
        defaultValue: 'en',
        options: [{ label: 'English', value: 'en' }],
    },
    {
        key: 'cursorBlink',
        label: 'Cursor Blink',
        description: 'Whether the terminal cursor blinks',
        type: 'boolean',
        defaultValue: true,
    },
    {
        key: 'cursorStyle',
        label: 'Cursor Style',
        description: 'Terminal cursor shape',
        type: 'select',
        defaultValue: 'block',
        options: [
            { label: 'Block', value: 'block' },
            { label: 'Underline', value: 'underline' },
            { label: 'Bar', value: 'bar' },
        ],
    },
    {
        key: 'scrollback',
        label: 'Scrollback',
        description: 'Number of scrollback lines to retain',
        type: 'number',
        defaultValue: 1000,
        validator: (value: number) => {
            if (value < 0 || value > 100000) {
                return {
                    valid: false,
                    message: 'Scrollback must be between 0 and 100,000',
                };
            }
            return { valid: true };
        },
    },
    {
        key: 'fontSize',
        label: 'Font Size',
        description: 'Terminal font size in pixels',
        type: 'number',
        defaultValue: defaultFontSize(),
        validator: (value: number) => {
            if (value < 8 || value > 40) {
                return {
                    valid: false,
                    message: 'Font size must be between 8 and 40',
                };
            }
            return { valid: true };
        },
    },
    {
        key: 'fontFamily',
        label: 'Font Family',
        description: 'Terminal font family',
        type: 'string',
        defaultValue: DEFAULT_TERMINAL_FONT_FAMILY,
    },
    {
        key: 'smoothScrollDuration',
        label: 'Smooth Scroll',
        description: 'Smooth scroll duration in milliseconds (0 to disable)',
        type: 'number',
        defaultValue: 0,
        validator: (value: number) => {
            if (value < 0 || value > 1000) {
                return {
                    valid: false,
                    message:
                        'Smooth scroll duration must be between 0 and 1,000 ms',
                };
            }
            return { valid: true };
        },
    },
    {
        key: 'greeting',
        label: 'Greeting',
        description: 'Show animated time-based greeting on startup',
        type: 'boolean',
        defaultValue: true,
    },
    {
        key: 'bootLogs',
        label: 'Boot Logs',
        description:
            'Show each startup step in the terminal while the CLI boots',
        type: 'boolean',
        defaultValue: true,
    },
];

/** Map of string labels to CliLogLevel enum values. */
const LOG_LEVEL_MAP: Record<string, CliLogLevel> = {
    None: CliLogLevel.None,
    Debug: CliLogLevel.DEBUG,
    Log: CliLogLevel.LOG,
    Info: CliLogLevel.INFO,
    Warn: CliLogLevel.WARN,
    Error: CliLogLevel.ERROR,
};

/**
 * @param onBoot at startup, terminal options still at their default are skipped so the
 *               host's `terminalOptions` (e.g. its own fontSize) are not overridden.
 */
export function applySystemSettings(
    settings: Record<string, any>,
    context: ICliExecutionContext,
    onBoot = false,
): void {
    // Apply log level
    if (settings['logLevel']) {
        const level = LOG_LEVEL_MAP[settings['logLevel']];
        if (level !== undefined) {
            context.logger.setCliLogLevel(level);
        }
    }

    // The look is read before the state store exists: keep its cache in step with the stored setting
    if (!onBoot || readLookCache() !== settings['look']) {
        writeLookCache(settings['look']);
    }

    // Apply language
    if (settings['language']) {
        const translator = context.services.get<ICliTranslationService>(
            ICliTranslationService_TOKEN,
        );
        translator?.setLocale(settings['language']);
    }

    // Terminal options
    if (context.terminal?.options) {
        const terminal = onBoot
            ? Object.fromEntries(
                  Object.entries(settings).filter(([key, value]) => {
                      const option = SYSTEM_OPTIONS.find(
                          (o) => o.key === key,
                      );
                      // 'monospace' was the stored default before the
                      // platform font stack; treat it as not set.
                      if (key === 'fontFamily' && value === 'monospace') {
                          return false;
                      }
                      return !option || value !== option.defaultValue;
                  }),
              )
            : settings;
        if (terminal['cursorBlink'] !== undefined) {
            context.terminal.options.cursorBlink = terminal['cursorBlink'];
        }
        if (terminal['cursorStyle']) {
            context.terminal.options.cursorStyle = terminal['cursorStyle'];
        }
        if (terminal['scrollback'] !== undefined) {
            context.terminal.options.scrollback = terminal['scrollback'];
        }
        if (terminal['fontSize'] !== undefined) {
            context.terminal.options.fontSize = terminal['fontSize'];
        }
        if (terminal['fontFamily']) {
            context.terminal.options.fontFamily = terminal['fontFamily'];
        }
        if (terminal['smoothScrollDuration'] !== undefined) {
            context.terminal.options.smoothScrollDuration =
                terminal['smoothScrollDuration'];
        }
    }

    // Welcome message and greeting settings are persisted in state
    // and read directly by the welcome module on next boot — no
    // runtime mutation needed here.
}

/** The default value of every option, by key. */
export function buildConfigureDefaults(
    options: ICliConfigurationOption[],
): Record<string, any> {
    return options.reduce(
        (acc, opt) => {
            acc[opt.key] = opt.defaultValue;
            return acc;
        },
        {} as Record<string, any>,
    );
}

/**
 * The state `configure` keeps, with the system defaults. Computed when the
 * engine starts (the default font size depends on the viewport), so the stub
 * of the lazy command uses it instead of the generated manifest's copy.
 */
export function configureStateConfiguration(): CliStateConfiguration {
    return {
        initialState: {
            system: buildConfigureDefaults(SYSTEM_OPTIONS),
            plugins: {},
        },
        storeName: 'configure',
    };
}

/**
 * Boot work of `configure`, kept out of the lazy command: apply the saved
 * system settings (log level, language, terminal options). `state` is the
 * `configure` command's store.
 */
export function restoreSavedConfiguration(
    context: ICliExecutionContext,
    state: ICliStateStore,
): void {
    const saved = state.getState<ConfigureState>();
    if (saved?.system) {
        applySystemSettings(saved.system, context, true);
    }
}
