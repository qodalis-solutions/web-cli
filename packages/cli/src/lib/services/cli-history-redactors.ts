import { ICliCommandProcessor, ICliHistoryRedactors } from '@qodalis/cli-core';
import type { SavedHistoryCleanup } from './cli-secret-redactor';
import { redactSecretFlagsByName } from './cli-secret-flags';

/** Where the declaration-based rules load from (replaceable for specs). */
export const redactionChunks = {
    declared: () => import('./cli-secret-redactor'),
};

/**
 * The redactors that rewrite a command before it is kept in the history or
 * sent in the `command:executed` event (token `ICliHistoryRedactors_TOKEN`).
 *
 * Two rules are built in. The one by flag name (`--token`, `--password`, ...) is always there. The one by declaration
 * (parameters declared `secret: true`) lives in a lazy chunk: `whenReady()` starts loading it and resolves once it is
 * in, or without it when it cannot load (then only the names are masked). Whoever keeps or emits a command awaits
 * `whenReady()` first, so a command is never kept unmasked because the chunk has not arrived.
 */
export class CliHistoryRedactors implements ICliHistoryRedactors {
    private readonly redactors: ((command: string) => string)[] = [];
    private ready?: Promise<void>;
    private declared?: (command: string) => string;
    private chunk?: Awaited<ReturnType<typeof redactionChunks.declared>>;

    constructor(private readonly getProcessors: () => ICliCommandProcessor[] = () => []) {}

    register(redact: (command: string) => string): () => void {
        this.redactors.push(redact);
        return () => {
            const index = this.redactors.indexOf(redact);
            if (index !== -1) this.redactors.splice(index, 1);
        };
    }

    redact(command: string): string {
        const text = redactSecretFlagsByName(this.declared ? this.declared(command) : command);
        return this.redactors.reduce((acc, redact) => redact(acc), text);
    }

    /** Loads the declaration-based rules (once); never rejects. */
    whenReady(): Promise<void> {
        this.ready ??= redactionChunks
            .declared()
            .then((chunk) => {
                this.chunk = chunk;
                this.declared = chunk.createDeclaredRedactor(this.getProcessors);
            })
            .catch(() => undefined);
        return this.ready;
    }

    /** Cleans a saved history with all the rules; nothing happens when they did not load (call after `whenReady()`). */
    cleanSaved(history: Omit<SavedHistoryCleanup, 'redact'>): Promise<void> {
        return this.chunk ? this.chunk.cleanSavedHistory({ ...history, redact: (c) => this.redact(c) }) : Promise.resolve();
    }
}
