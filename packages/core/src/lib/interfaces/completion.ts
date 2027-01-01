/**
 * Context passed to completion providers describing the current input state.
 */
export interface ICliCompletionContext {
    /** Full current line text */
    input: string;

    /** Cursor position in the line */
    cursor: number;

    /** The token (word) being completed at the cursor position */
    token: string;

    /** Start index of the token in the input string */
    tokenStart: number;

    /** Index of the token among all tokens (0 = command, 1+ = arguments) */
    tokenIndex: number;

    /** All tokens parsed from the input */
    tokens: string[];
}

/** A completion candidate with optional display details. */
export interface CliCompletionItem {
    value: string;
    description?: string;
    kind?: 'command' | 'option' | 'value' | 'file' | 'history';
}

/**
 * Provides tab-completion candidates for CLI input.
 * Plugins can register providers to extend completion (e.g. file paths, custom values).
 */
export interface ICliCompletionProvider {
    /**
     * Priority order. Lower values are checked first.
     * Built-in defaults: 100 (commands), 200 (parameters).
     * Plugins should use lower values (e.g. 50) to take precedence for specific commands.
     */
    priority: number;

    /**
     * Return completion candidates for the current input context.
     * Return an empty array if this provider does not apply.
     */
    getCompletions(
        context: ICliCompletionContext,
    ): string[] | Promise<string[]>;

    /**
     * Like `getCompletions`, with a description and kind per candidate. Asked first when present;
     * when it throws, `getCompletions` is used.
     */
    getCompletionItems?(
        context: ICliCompletionContext,
    ): CliCompletionItem[] | Promise<CliCompletionItem[]>;
}
