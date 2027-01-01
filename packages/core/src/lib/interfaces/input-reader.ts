import { CliFilePickerOptions, CliFileResult } from './file-picker';

/**
 * Represents an option for the readSelect and readSelectInline prompts.
 */
export interface CliSelectOption {
    /** Display text shown to the user */
    label: string;
    /** Value returned when this option is selected */
    value: string;
    /** Optional description shown as dimmed italic text after the label */
    description?: string;
    /** Group name — options sharing the same group are displayed under a group header */
    group?: string;
    /** When true, the option is visible but cannot be selected (rendered dimmed) */
    disabled?: boolean;
}

/**
 * Represents an option for the readMultiSelect prompt.
 */
export interface CliMultiSelectOption extends CliSelectOption {
    /** Whether the option is pre-selected */
    checked?: boolean;
}

/**
 * Options for readLine input.
 */
export interface CliLineOptions {
    /**
     * Pre-filled default value. Shown in the buffer when the prompt opens.
     * The cursor starts at the end of the default text.
     */
    default?: string;
    /**
     * Validation function called on Enter.
     * Return an error message string to reject the input and display the error.
     * Return null to accept the input.
     */
    validate?: (value: string) => string | null;
    /** Placeholder text shown dimmed when the buffer is empty */
    placeholder?: string;
    /** Run `validate` after every key (the error row follows the text); Enter still refuses an invalid value. */
    validateOnType?: boolean;
    /**
     * Suggestions for the typed text. The best one that starts with it (case-insensitive) shows as dim
     * ghost text after the cursor; Tab or → at the end of the line accepts it. A function may answer late:
     * an answer for an older value is ignored.
     */
    suggestions?: string[] | ((value: string) => string[] | Promise<string[]>);
    /** The most characters the line takes; further input is refused and `n/max` shows in the hint. */
    maxLength?: number;
}

/**
 * Options for readPassword input.
 */
export interface CliPasswordOptions {
    /** Ctrl+R shows or hides the typed text. The answered line never shows it. */
    reveal?: boolean;
    /** Called on Enter: return an error message to refuse the password, or null to accept it. */
    validate?: (value: string) => string | null;
}

/**
 * Options for readSelect and readSelectInline.
 */
export interface CliSelectOptions {
    /** Pre-select an option by its value */
    default?: string;
    /** Enable type-to-filter. When true, printable keystrokes filter the option list. Default: false. */
    searchable?: boolean;
    /** Callback invoked each time the highlighted option changes */
    onChange?: (value: string) => void;
    /** How many options the list shows at once (readSelect); a longer list scrolls. Default: what fits the terminal. */
    pageSize?: number;
}

/**
 * Options for readMultiSelect.
 */
export interface CliMultiSelectOptions {
    /** Enable type-to-filter. When true, printable keystrokes filter the option list. Default: false. */
    searchable?: boolean;
    /** Callback invoked each time the set of checked options changes */
    onChange?: (values: string[]) => void;
    /** How many options the list shows at once; a longer list scrolls. Default: what fits the terminal. */
    pageSize?: number;
    /** The fewest options that may be checked; Enter below it shows an error. */
    min?: number;
    /** The most options that may be checked; checking beyond it shows an error. */
    max?: number;
}

/**
 * Options for readNumber input.
 */
export interface CliNumberOptions {
    /** Minimum allowed value */
    min?: number;
    /** Maximum allowed value */
    max?: number;
    /** Pre-filled default value */
    default?: number;
    /** How much ↑/↓ change the value. Default 1. */
    step?: number;
    /** Show a slider track under the input (needs `min` and `max`): ←/→ one step, Shift+←/→ or PageUp/PageDown ten. */
    slider?: boolean;
}

/**
 * Options for readDate input.
 */
export interface CliDateOptions {
    /**
     * Date format string. Supported tokens: YYYY (4-digit year), MM (2-digit month),
     * DD (2-digit day). Separators can be `-`, `/`, or `.`.
     * @default 'YYYY-MM-DD'
     */
    format?: string;
    /** Minimum allowed date in the same format as `format` */
    min?: string;
    /** Maximum allowed date in the same format as `format` */
    max?: string;
    /** Pre-filled default value */
    default?: string;
}

/**
 * Options for readText (multi-line text).
 */
export interface CliTextOptions {
    /** Pre-filled text (may have several lines); the cursor starts at its end. */
    default?: string;
    /** Placeholder shown dimmed while the text is empty */
    placeholder?: string;
    /** Called on submit: return an error message to refuse the text, or null to accept it. */
    validate?: (value: string) => string | null;
    /** How many rows of text show at once (default 10); more lines scroll with `↑ n more` / `↓ n more`. */
    maxLines?: number;
    /**
     * `'enter'` (default): Enter submits, Shift+Enter, Alt+Enter or Ctrl+J add a line.
     * `'ctrl-enter'`: Enter adds a line, Ctrl+Enter or Ctrl+D submits.
     */
    submit?: 'enter' | 'ctrl-enter';
}

/**
 * The source of readSearch: the options that match `query`. A newer query aborts the `signal`
 * of the call for an older one, and its late answer is dropped.
 */
export type CliSearchSource = (
    query: string,
    signal: AbortSignal,
) => CliSelectOption[] | Promise<CliSelectOption[]>;

/**
 * Options for readSearch (search select).
 */
export interface CliSearchOptions {
    /** The initial query */
    default?: string;
    /** Placeholder shown dimmed while the query is empty */
    placeholder?: string;
    /** The fewest characters before the source is asked (default 0) */
    minChars?: number;
    /** Milliseconds to wait after the last key before asking the source (default 150) */
    debounceMs?: number;
    /** Enter on no match returns the typed text */
    allowCustom?: boolean;
    /** How many results show at once (default: what fits the terminal) */
    pageSize?: number;
}

/** The kind of a form field: how it is edited and what value it gives. */
export type CliFormFieldKind =
    | 'text'
    | 'password'
    | 'number'
    | 'confirm'
    | 'select'
    | 'multiselect'
    | 'date'
    | 'textarea';

/**
 * A field of readForm. The value is a string for `text`, `password`, `textarea`, `date` (`YYYY-MM-DD`)
 * and `select`, a number (or `null` when left empty) for `number`, a boolean for `confirm`,
 * and a string array for `multiselect`.
 */
export interface CliFormField {
    /** The key of the value in the result */
    name: string;
    /** The label shown in the aligned column */
    label: string;
    kind: CliFormFieldKind;
    /** The field must not be empty (an empty text, no selected option, an empty number or date) */
    required?: boolean;
    /** The starting value (of the kind's value type) */
    default?: unknown;
    /** Dim text shown while a text-like field is empty */
    placeholder?: string;
    /** A dim line shown under the form while this field is current */
    help?: string;
    /** The options of a `select` or `multiselect` field */
    options?: CliSelectOption[];
    /** Lowest number (`number`) or earliest date `YYYY-MM-DD` (`date`) */
    min?: number | string;
    /** Highest number (`number`) or latest date `YYYY-MM-DD` (`date`) */
    max?: number | string;
    /** Reserved for numbers: the step of the value (kept for the answer's shape; typing is free) */
    step?: number;
    /** Called on submit with the field's value and every shown field's value: an error message, or null */
    validate?: (value: unknown, values: Record<string, unknown>) => string | null;
    /** The field is shown (and returned) only while this is true for the current values */
    when?: (values: Record<string, unknown>) => boolean;
    /** The section (shown as a tab) the field belongs to; fields without one are in the general section */
    section?: string;
}

/**
 * Options for readForm.
 */
export interface CliFormOptions {
    /** The name of the section of fields without a `section`, once any field has one (default `General`) */
    generalLabel?: string;
    /** The text of the submit row (default `Submit`) */
    submitLabel?: string;
}

/**
 * A step of readSteps.
 */
export interface CliStep {
    /** The key of the answer in the result */
    name: string;
    /** Shown in the dim line `Step 2 of 4 · <title>` */
    title: string;
    /** Asks the step; `null` (Esc) goes back to the previous step. `values` holds the answers so far (also this step's old one). */
    ask: (reader: ICliInputReader, values: Record<string, unknown>) => Promise<unknown | null>;
    /** The step is asked (and counted) only while this is true for the answers so far */
    when?: (values: Record<string, unknown>) => boolean;
}

/**
 * Options for readSteps (none yet).
 */
export type CliStepsOptions = Record<string, never>;

/**
 * Provides interactive input reading from the terminal.
 * All methods resolve with `null` when the user aborts (Ctrl+C or Escape).
 */
export interface ICliInputReader {
    /**
     * Read a line of text input.
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional configuration for default value, validation, and placeholder
     * @returns The entered text, or null if aborted
     */
    readLine(prompt: string, options?: CliLineOptions): Promise<string | null>;

    /**
     * Read a password (masked input).
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional reveal toggle (Ctrl+R) and validation
     * @returns The entered password, or null if aborted
     */
    readPassword(prompt: string, options?: CliPasswordOptions): Promise<string | null>;

    /**
     * Read a yes/no confirmation.
     * @param prompt - The prompt text displayed to the user
     * @param defaultValue - Default value when Enter is pressed without input
     * @returns true for yes, false for no, or null if aborted
     */
    readConfirm(prompt: string, defaultValue?: boolean): Promise<boolean | null>;

    /**
     * Read a selection from a vertical list of options.
     * @param prompt - The prompt text displayed to the user
     * @param options - Array of options to choose from
     * @param selectOptions - Optional configuration for default, search, onChange
     * @returns The selected option's value, or null if aborted
     */
    readSelect(prompt: string, options: CliSelectOption[], selectOptions?: CliSelectOptions): Promise<string | null>;

    /**
     * Read a selection from an inline horizontal list.
     * @param prompt - The prompt text displayed to the user
     * @param options - Array of options to choose from
     * @param selectOptions - Optional configuration for default, search, onChange
     * @returns The selected option's value, or null if aborted
     */
    readSelectInline(prompt: string, options: CliSelectOption[], selectOptions?: CliSelectOptions): Promise<string | null>;

    /**
     * Read multiple selections from a checkbox list.
     * @param prompt - The prompt text displayed to the user
     * @param options - Array of options with optional pre-checked state
     * @param selectOptions - Optional configuration for search, onChange
     * @returns Array of selected option values, or null if aborted
     */
    readMultiSelect(prompt: string, options: CliMultiSelectOption[], selectOptions?: CliMultiSelectOptions): Promise<string[] | null>;

    /**
     * Read a number input.
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional configuration for min, max, and default value
     * @returns The entered number, or null if aborted
     */
    readNumber(prompt: string, options?: CliNumberOptions): Promise<number | null>;

    /**
     * Read a date input with format validation.
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional configuration for format, min/max range, default
     * @returns The date string in the specified format, or null if aborted
     */
    readDate(prompt: string, options?: CliDateOptions): Promise<string | null>;

    /**
     * Read multi-line text.
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional default, placeholder, validation, visible rows and submit key
     * @returns The entered text (lines joined with `\n`), or null if aborted
     */
    readText(prompt: string, options?: CliTextOptions): Promise<string | null>;

    /**
     * Read a selection from options a source finds for the typed query.
     * @param prompt - The prompt text displayed to the user
     * @param source - Called (debounced) with the query; may be asynchronous
     * @param options - Optional initial query, placeholder, minimum characters, debounce, custom values
     * @returns The chosen option's value (or the typed text with `allowCustom`), or null if aborted
     */
    readSearch(prompt: string, source: CliSearchSource, options?: CliSearchOptions): Promise<string | null>;

    /**
     * Read several values in one form.
     * @param title - The title of the form
     * @param fields - The fields, in order
     * @param options - Optional submit label
     * @returns The value of every shown field by name, or null if aborted
     */
    readForm(title: string, fields: CliFormField[], options?: CliFormOptions): Promise<Record<string, unknown> | null>;

    /**
     * Ask a short series of steps; Esc goes back one step.
     * @param steps - The steps, in order
     * @param options - Reserved
     * @returns The answer of every asked step by name, or null if the first step was cancelled or the command aborted
     */
    readSteps(steps: CliStep[], options?: CliStepsOptions): Promise<Record<string, unknown> | null>;

    /**
     * Read file(s) via the environment's file picker dialog.
     * @param prompt - The prompt text displayed to the user
     * @param options - Optional configuration for multiple, accept filter, directory mode
     * @returns Array of selected files with content, or null if cancelled/unsupported
     */
    readFile(prompt: string, options?: CliFilePickerOptions): Promise<CliFileResult[] | null>;
}
