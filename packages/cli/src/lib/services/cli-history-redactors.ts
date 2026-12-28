import { ICliHistoryRedactors } from '@qodalis/cli-core';

/**
 * The redactors that rewrite a command before it is kept in the history or
 * sent in the `command:executed` event (token `ICliHistoryRedactors_TOKEN`).
 */
export class CliHistoryRedactors implements ICliHistoryRedactors {
    private readonly redactors: ((command: string) => string)[] = [];

    register(redact: (command: string) => string): () => void {
        this.redactors.push(redact);
        return () => {
            const index = this.redactors.indexOf(redact);
            if (index !== -1) this.redactors.splice(index, 1);
        };
    }

    redact(command: string): string {
        return this.redactors.reduce((text, redact) => redact(text), command);
    }
}
