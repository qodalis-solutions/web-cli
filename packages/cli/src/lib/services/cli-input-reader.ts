import {
    ICliInputReader,
    CliSelectOption,
    CliMultiSelectOption,
    CliLineOptions,
    CliSelectOptions,
    CliMultiSelectOptions,
    CliNumberOptions,
    CliDateOptions,
    CliTextOptions,
    CliSearchOptions,
    CliSearchSource,
    CliFormField,
    CliFormOptions,
    CliStep,
    CliStepsOptions,
    CliPasswordOptions,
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

const GAVE_UP = Symbol('gave up');

/** Holds the keyboard while a prompt's code loads: keeps the typed data, cancels on Esc / Ctrl+C. */
class LoadingMode implements IInputMode {
    onCancel?: () => void;
    private readonly typed: string[] = [];

    async handleInput(data: string): Promise<void> {
        this.typed.push(data);
    }

    handleKeyEvent(event: KeyboardEvent): boolean {
        if (event.code === 'Escape' || (event.code === 'KeyC' && event.ctrlKey)) {
            this.onCancel?.();
            return false;
        }
        return true;
    }

    onResize(): void {
        // nothing is drawn yet
    }

    /** Keys typed during the load already: they belong to the next prompt (type-ahead). */
    constructor(ahead: string[] = []) {
        this.typed.push(...ahead);
    }

    /** The keys typed so far (they leave the placeholder). */
    take(): string[] {
        return this.typed.splice(0);
    }

    /** Hand what was typed while loading to the prompt, in order; the keys left once it has answered come back. */
    async replayInto(mode: IInputMode): Promise<string[]> {
        const queue = this.typed.splice(0);
        for (let i = 0; i < queue.length; i++) {
            if (mode.isResolved) return queue.slice(i);
            await mode.handleInput(queue[i]);
        }
        return [];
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
        text: () => import('../input/modes/text-input-mode'),
        search: () => import('../input/modes/search-input-mode'),
        form: () => import('../input/modes/form-input-mode'),
        steps: () => import('../input/steps'),
        file: () => import('../input/modes/file-input-mode'),
    };

    /**
     * Load a prompt's code, then push the mode it makes. While the code loads a
     * placeholder mode holds the keyboard: what is typed is kept and replayed
     * into the prompt (it never reaches the command line, which would run a
     * typed password as a command), and Esc / Ctrl+C give up at once. A Ctrl+C
     * (the command's abort) while the code loads resolves `null` too.
     */
    /** Prompts open one at a time: the next waits until the one before has answered. */
    private queue: Promise<unknown> = Promise.resolve();
    private waiting = 0;
    /** Keys typed ahead for the next prompt (left over when a prompt answered in the middle of a replay). */
    private pendingKeys: string[] = [];
    private aheadAbort?: { unsubscribe(): void };
    /** Chunks already loaded, by loader: a later prompt of the same kind needs no placeholder. */
    private readonly loaded = new WeakMap<object, unknown>();

    /** While set, every prompt is refused with this message (a full-screen view owns the terminal). */
    private locked?: string;

    /**
     * Refuses every prompt with `message` until the returned function is called: a command's code that runs while a
     * full-screen view is open must not queue a prompt behind it. @internal
     */
    lockInput(message: string): () => void {
        this.locked = message;
        return () => {
            if (this.locked === message) this.locked = undefined;
        };
    }

    private async readLazy<M, T>(
        what: string,
        load: () => Promise<M>,
        create: (module: M, resolve: (value: T | null) => void) => IInputMode,
    ): Promise<T | null> {
        if (this.locked) throw new Error(this.locked);
        // Nothing is open or waiting: open now, so the placeholder already holds the keyboard when this returns
        if (this.waiting === 0) {
            return this.track(this.open(what, load, create));
        }
        // A command abort while this prompt is still waiting for its turn answers it with null
        let aborted = false;
        const abortWatch = this.host.onAbort?.subscribe(() => {
            aborted = true;
        });
        const run = this.queue.then(() => {
            abortWatch?.unsubscribe();
            return aborted ? null : this.open(what, load, create);
        });
        return this.track(run);
    }

    /** Count the prompts that are open or waiting; the next one starts when this one has settled. */
    private track<T>(run: Promise<T>): Promise<T> {
        this.waiting++;
        this.queue = run.then(() => undefined, () => undefined).then(() => {
            this.waiting--;
        });
        return run;
    }

    /**
     * Load a chunk. While it loads (first use only) a placeholder mode holds the keyboard and keeps what is
     * typed (`ahead` first); Esc / Ctrl+C / the command's abort give up (`null`). The placeholder comes back
     * with the keys so the caller can replay them.
     */
    private async loadHeld<M>(
        what: string,
        load: () => Promise<M>,
        ahead: string[],
    ): Promise<{ module: M; holder: LoadingMode | null } | null> {
        if (this.loaded.has(load)) {
            return { module: this.loaded.get(load) as M, holder: null };
        }
        const holder = new LoadingMode(ahead.splice(0));
        this.host.pushMode(holder);
        let left = false;
        const leave = () => {
            if (!left) {
                left = true;
                this.host.popMode();
            }
        };
        let gaveUp = false;
        let subscription: { unsubscribe(): void } | undefined;
        const giveUp = new Promise<typeof GAVE_UP>((resolve) => {
            const stop = () => {
                gaveUp = true;
                leave();
                resolve(GAVE_UP);
            };
            holder.onCancel = stop;
            subscription = this.host.onAbort?.subscribe(stop);
        });
        let module: M;
        try {
            const loaded = await Promise.race([loadMode(what, load), giveUp]);
            if (loaded === GAVE_UP) return null;
            module = loaded;
            this.loaded.set(load, module);
        } catch (e) {
            leave();
            // A prompt that was given up on does not report its failure into a command that has ended
            if (gaveUp) return null;
            throw e;
        } finally {
            subscription?.unsubscribe();
        }
        leave();
        return { module, holder };
    }

    private async open<M, T>(
        what: string,
        load: () => Promise<M>,
        create: (module: M, resolve: (value: T | null) => void) => IInputMode,
    ): Promise<T | null> {
        const ahead = this.pendingKeys.splice(0);
        this.aheadAbort?.unsubscribe();
        const held = await this.loadHeld(what, load, ahead);
        if (!held) return null;
        const { module, holder } = held;
        const keys = holder ?? new LoadingMode(ahead);
        let replayed: Promise<unknown> = Promise.resolve();
        const value = await new Promise<T | null>((resolve) => {
            // The command's abort cancels the open prompt too, as Esc does
            const watch: { abort?: { unsubscribe(): void } } = {};
            const mode = create(module, (answer) => {
                watch.abort?.unsubscribe();
                resolve(answer);
            });
            // Subscribed before the mode is pushed: a mode may answer inside its own `activate`
            watch.abort = this.host.onAbort?.subscribe(() =>
                mode.cancelPrompt?.());
            this.host.pushMode(mode);
            replayed = keys.replayInto(mode).then((rest) => {
                this.keepAhead(rest);
            });
        });
        await replayed;
        return value;
    }

    /** Keys left after a prompt answered belong to the next prompt of this command, if it opens at once. */
    private keepAhead(keys: string[], dropAfterMs = 0): void {
        if (!keys.length) return;
        this.pendingKeys = keys;
        const drop = () => {
            if (this.pendingKeys === keys) this.pendingKeys = [];
            this.aheadAbort?.unsubscribe();
        };
        // Thrown away when the command aborts or does not open another prompt at once
        this.aheadAbort = this.host.onAbort?.subscribe(drop);
        setTimeout(drop, dropAfterMs);
    }

    readLine(prompt: string, options?: CliLineOptions): Promise<string | null> {
        return this.readLazy('line', this.loaders.line, (m, resolve: (v: string | null) => void) =>
            new m.LineInputMode(this.host, resolve, prompt, options));
    }

    readPassword(prompt: string, options?: CliPasswordOptions): Promise<string | null> {
        return this.readLazy('password', this.loaders.password, (m, resolve: (v: string | null) => void) =>
            new m.PasswordInputMode(this.host, resolve, prompt, options));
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

    readText(prompt: string, options?: CliTextOptions): Promise<string | null> {
        return this.readLazy('text', this.loaders.text, (m, resolve: (v: string | null) => void) =>
            new m.TextInputMode(this.host, resolve, prompt, options));
    }

    readSearch(prompt: string, source: CliSearchSource, options?: CliSearchOptions): Promise<string | null> {
        return this.readLazy('search', this.loaders.search, (m, resolve: (v: string | null) => void) =>
            new m.SearchInputMode(this.host, resolve, prompt, source, options));
    }

    readForm(title: string, fields: CliFormField[], options?: CliFormOptions): Promise<Record<string, unknown> | null> {
        return this.readLazy('form', this.loaders.form, (m, resolve: (v: Record<string, unknown> | null) => void) =>
            new m.FormInputMode(this.host, resolve, title, fields, options));
    }

    async readSteps(steps: CliStep[], _options?: CliStepsOptions): Promise<Record<string, unknown> | null> {
        if (this.locked) throw new Error(this.locked);
        // Keys typed while the code loads are held (a first step may ask for a password) and go to the first prompt
        const held = await this.loadHeld('steps', this.loaders.steps, this.pendingKeys.splice(0));
        if (!held) return null;
        const { module, holder } = held;
        if (holder) this.keepAhead(holder.take(), 500);
        return module.runSteps(this, this.host, steps);
    }

    readFile(prompt: string, options?: CliFilePickerOptions): Promise<CliFileResult[] | null> {
        return this.readLazy('file', this.loaders.file, (m, resolve: (v: CliFileResult[] | null) => void) =>
            new m.FileInputMode(this.host, resolve, prompt, options));
    }
}
