import type {
    ICliCommandProcessorRegistry,
    ICliTranslationService,
} from '@qodalis/cli-core';
import type { CommandLineMode } from '../input/command-line-mode';
import type { ICliStateStoreManager } from '../state/cli-state-store-manager';
import { Suggestions } from './suggestions';

export { Suggestions } from './suggestions';
export type { SuggestionsHost } from './suggestions';

// The service names and the store name are literals: importing their constants would share modules with the eager
// code, and every module shared with a lazy chunk is split out of the entry (more bytes on the critical path).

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
            'cli-processors-registry',
        ),
        translator: services.getRequired<ICliTranslationService>(
            'cli-translation-service',
        ),
        mode: () => {
            const stored = services
                .get<ICliStateStoreManager>('cli-state-store-manager')
                ?.getStateStore('configure')
                .getState<{ system?: { suggestions?: string } }>()
                ?.system?.suggestions;
            return (stored ?? context.options?.suggestions) === 'list'
                ? 'list'
                : 'popover';
        },
        isIdleAtPrompt: () =>
            !mode.isExecutingCommand &&
            !host.isRawModeActive() &&
            !host.isProgressRunning(),
        applyCompletion: (replacement, c, partial) =>
            mode.applyCompletion(replacement, c.tokenStart, c.token, partial),
        printBelowPrompt: (lines) => mode.printBelowPrompt(lines),
    });
}
