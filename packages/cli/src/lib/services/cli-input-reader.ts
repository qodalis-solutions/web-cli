import {
    ICliInputReader,
    CliSelectOption,
    CliMultiSelectOption,
    CliLineOptions,
    CliSelectOptions,
    CliMultiSelectOptions,
    CliNumberOptions,
    CliDateOptions,
    CliFilePickerOptions,
    CliFileResult,
} from '@qodalis/cli-core';
import { IInputMode, InputModeHost } from '../input/input-mode';

/**
 * Every prompt loads on first use: the code of the line, password, confirm, select,
 * multi-select, inline select, number, date and file prompts is not part of the
 * engine's first download. A prompt that cannot be loaded (offline, a chunk missing
 * after a deploy) rejects with a clear message and leaves the terminal as it was.
 */
export async function loadMode<T>(what: string, load: () => Promise<T>): Promise<T> {
    try {
        return await load();
    } catch (cause) {
        const error = new Error(
            `Could not load the ${what} prompt. Check the connection and try again.`,
        );
        (error as Error & { cause?: unknown }).cause = cause;
        throw error;
    }
}

/**
 * Factory-based input reader. Creates the appropriate input mode
 * and pushes it onto the mode stack for each request.
 */
export class CliInputReader implements ICliInputReader {
    constructor(private readonly host: InputModeHost) {}

    /** How each lazy prompt loads (replaceable in tests). @internal */
    readonly loaders = {
        line: () => import('../input/modes/line-input-mode'),
        password: () => import('../input/modes/password-input-mode'),
        confirm: () => import('../input/modes/confirm-input-mode'),
        select: () => import('../input/modes/select-input-mode'),
        inlineSelect: () => import('../input/modes/inline-select-input-mode'),
        multiSelect: () => import('../input/modes/multi-select-input-mode'),
        number: () => import('../input/modes/number-input-mode'),
        date: () => import('../input/modes/date-input-mode'),
        file: () => import('../input/modes/file-input-mode'),
    };

    /**
     * Load a prompt's code, then push the mode it makes. A Ctrl+C (the command's
     * abort) while the code loads resolves `null` at once, as an aborted prompt
     * does, and pushes nothing.
     */
    private async readLazy<M, T>(
        what: string,
        load: () => Promise<M>,
        create: (module: M, resolve: (value: T | null) => void) => IInputMode,
    ): Promise<T | null> {
        let aborted = false;
        const subscription = this.host.onAbort?.subscribe(() => {
            aborted = true;
        });
        let module: M;
        try {
            module = await loadMode(what, load);
        } catch (e) {
            // A prompt that was given up on does not report its failure into a command that has ended
            if (aborted) return null;
            throw e;
        } finally {
            subscription?.unsubscribe();
        }
        if (aborted) return null;
        return new Promise<T | null>((resolve) => {
            this.host.pushMode(create(module, resolve));
        });
    }

    readLine(prompt: string, options?: CliLineOptions): Promise<string | null> {
        return this.readLazy('line', this.loaders.line, (m, resolve: (v: string | null) => void) =>
            new m.LineInputMode(this.host, resolve, prompt, options));
    }

    readPassword(prompt: string): Promise<string | null> {
        return this.readLazy('password', this.loaders.password, (m, resolve: (v: string | null) => void) =>
            new m.PasswordInputMode(this.host, resolve, prompt));
    }

    readConfirm(prompt: string, defaultValue: boolean = false): Promise<boolean | null> {
        return this.readLazy('confirm', this.loaders.confirm, (m, resolve: (v: boolean | null) => void) =>
            new m.ConfirmInputMode(this.host, resolve, prompt, defaultValue));
    }

    async readSelect(prompt: string, options: CliSelectOption[], selectOptions?: CliSelectOptions): Promise<string | null> {
        if (!options || options.length === 0) {
            throw new Error('readSelect requires at least one option');
        }
        return this.readLazy('select', this.loaders.select, (m, resolve: (v: string | null) => void) =>
            new m.SelectInputMode(this.host, resolve, prompt, options, selectOptions));
    }

    async readSelectInline(prompt: string, options: CliSelectOption[], selectOptions?: CliSelectOptions): Promise<string | null> {
        if (!options || options.length === 0) {
            throw new Error('readSelectInline requires at least one option');
        }
        return this.readLazy('inline select', this.loaders.inlineSelect, (m, resolve: (v: string | null) => void) =>
            new m.InlineSelectInputMode(this.host, resolve, prompt, options, selectOptions));
    }

    async readMultiSelect(prompt: string, options: CliMultiSelectOption[], selectOptions?: CliMultiSelectOptions): Promise<string[] | null> {
        if (!options || options.length === 0) {
            throw new Error('readMultiSelect requires at least one option');
        }
        return this.readLazy('multi-select', this.loaders.multiSelect, (m, resolve: (v: string[] | null) => void) =>
            new m.MultiSelectInputMode(this.host, resolve, prompt, options, selectOptions));
    }

    readNumber(prompt: string, options?: CliNumberOptions): Promise<number | null> {
        return this.readLazy('number', this.loaders.number, (m, resolve: (v: number | null) => void) =>
            new m.NumberInputMode(this.host, resolve, prompt, options));
    }

    readDate(prompt: string, options?: CliDateOptions): Promise<string | null> {
        return this.readLazy('date', this.loaders.date, (m, resolve: (v: string | null) => void) =>
            new m.DateInputMode(this.host, resolve, prompt, options));
    }

    readFile(prompt: string, options?: CliFilePickerOptions): Promise<CliFileResult[] | null> {
        return this.readLazy('file', this.loaders.file, (m, resolve: (v: CliFileResult[] | null) => void) =>
            new m.FileInputMode(this.host, resolve, prompt, options));
    }
}
