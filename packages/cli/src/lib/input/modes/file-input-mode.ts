import { ICliFilePickerProvider, CliFilePickerOptions, CliFileResult } from '@qodalis/cli-core';
import { InputModeBase } from './input-mode-base';
import { InputModeHost } from '../input-mode';

/**
 * Input mode for selecting files via the environment's native file picker.
 * Delegates to the host's ICliFilePickerProvider.
 * Keystroke input is ignored — the mode resolves asynchronously when the dialog closes.
 */
export class FileInputMode extends InputModeBase<CliFileResult[]> {
    private waiting = false;
    private status = '';

    /** The whole row, cut to the terminal width so it never wraps. */
    private row(): string {
        const acceptHint = this.options?.accept ? ` \x1b[2m(${this.options.accept})\x1b[0m` : '';
        return this.question(`${this.promptText}${acceptHint}: ${this.status}`);
    }

    onResize(): void {
        if (this.isResolved) return;
        this.host.terminal.write(`\x1b[2K\r${this.row()}`);
        this.refit();
    }

    constructor(
        host: InputModeHost,
        resolve: (value: CliFileResult[] | null) => void,
        private readonly promptText: string,
        private readonly options?: CliFilePickerOptions,
    ) {
        super(host, resolve, promptText);
    }

    activate(): void {
        const provider = this.host.filePickerProvider;
        if (!provider.isSupported) {
            this.status = '\x1b[2m(file picker not available)\x1b[0m';
            this.host.writeToTerminal(this.row());
            this.abort();
            return;
        }

        this.status = '\x1b[33mOpening file picker...\x1b[0m';
        this.host.writeToTerminal(this.row());
        this.waiting = true;
        this.pickFiles(provider);
    }

    private async pickFiles(provider: ICliFilePickerProvider): Promise<void> {
        try {
            let results: CliFileResult[] | null;
            if (this.options?.directory) {
                const dir = await provider.pickDirectory();
                results = dir ? [dir] : null;
            } else {
                results = await provider.pickFiles(this.options);
            }
            this.waiting = false;

            if (this.isResolved) return;
            if (!results || results.length === 0) {
                this.cancel();
                return;
            }
            this.finish(
                results,
                results.length <= 2 ? results.map((f) => f.name).join(', ') : `${results.length} files`,
            );
        } catch {
            this.waiting = false;
            if (this.isResolved) return;
            this.cancel();
        }
    }

    async handleInput(_data: string): Promise<void> {
        // No keystroke handling — waiting for async dialog
    }
}
