import type {
    ICliCommandProcessorRegistry,
    ICliTranslationService,
} from '@qodalis/cli-core';
import type { CommandLineMode } from '../input/command-line-mode';
import type { ICliStateStoreManager } from '../state/cli-state-store-manager';
import { Suggestions } from './suggestions';

export { Suggestions } from './suggestions';
export type { SuggestionsHost } from './suggestions';
export { showLinkTooltip, hideLinkTooltip, linkTip } from './link-tooltip';
export { Picker } from './picker';
export type { PickerOptions } from './picker';
export { fuzzyFilter, fuzzyScore } from './fuzzy';

// The service names and the store name are literals: importing their constants would share modules with the eager
// code, and every module shared with a lazy chunk is split out of the entry (more bytes on the critical path).

/** The names of the services and the store the controller reads (literals, see above; a spec compares them with the constants). */
export const SERVICE_NAMES = {
    registry: 'cli-processors-registry',
    translator: 'cli-translation-service',
    stateStores: 'cli-state-store-manager',
    serverManager: 'cli-server-manager',
    configureStore: 'configure',
};

/** The suggestions of one command line; the registry, translator and the setting come from its execution context. */
export function createSuggestions(mode: CommandLineMode): Suggestions {
    const { host } = mode;
    const context = host.getExecutionContext();
    const { services } = context;
    return new Suggestions({
        terminal: host.terminal,
        container: host.terminal.element!,
        lineBuffer: host.lineBuffer,
        completionEngine: host.completionEngine,
        registry: services.getRequired<ICliCommandProcessorRegistry>(
            SERVICE_NAMES.registry,
        ),
        translator: services.getRequired<ICliTranslationService>(
            SERVICE_NAMES.translator,
        ),
        mode: () => {
            const stored = services
                .get<ICliStateStoreManager>(SERVICE_NAMES.stateStores)
                ?.getStateStore(SERVICE_NAMES.configureStore)
                .getState<{ system?: { suggestions?: string } }>()
                ?.system?.suggestions;
            return (stored ?? context.options?.suggestions) === 'list'
                ? 'list'
                : 'popover';
        },
        isIdleAtPrompt: () =>
            !mode.isExecutingCommand &&
            // A command started from code (engine.execute) does not set the mode's flag, the context does
            !(context as { isExecuting?: boolean }).isExecuting &&
            !host.isRawModeActive() &&
            !host.isProgressRunning(),
        globals: () => context.executor?.getGlobalParameters() ?? [],
        hideGhost: () => {
            mode.clearGhostText();
            mode.refreshLine();
        },
        applyCompletion: (replacement, c, partial) => {
            mode.clearGhostText();
            mode.applyCompletion(replacement, c.tokenStart, c.token, partial);
        },
        printBelowPrompt: (lines) => mode.printBelowPrompt(lines),
        history: () => host.commandHistory.getHistory(),
        hiddenCommands: () => [
            ...(services.get<{
                hiddenCommands: { server: string; command: string }[];
            }>(SERVICE_NAMES.serverManager)?.hiddenCommands ?? []),
        ],
        setLine: (text) => {
            host.lineBuffer.clear();
            // A line is one line: each newline and tab is a space
            mode.handleInputText(text.replace(/\r\n|[\r\n\t]/g, ' '));
        },
    });
}
