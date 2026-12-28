/**
 * Opaque state value carried between lines during syntax highlighting.
 * Encodes context such as "inside a multi-line string" or "inside a block comment"
 * so the highlighter can resume correctly on the next line.
 * `0` typically represents the default/root state.
 */
export type LineState = number;

export interface ISyntaxHighlightRule {
    pattern: RegExp;
    tokenType: string;
    captureGroup?: number;
}

export interface ISyntaxHighlighter {
    id: string;
    /** Human-readable language name (e.g. 'TypeScript'). Falls back to `id` when absent. */
    name?: string;
    extensions: string[];
    initialState: LineState;
    getRules(state: LineState): ISyntaxHighlightRule[];
    getNextLineState(line: string, currentState: LineState): LineState;
}

export interface ISyntaxTheme {
    name: string;
    colors: Record<string, string>;
}

/**
 * Renders lines of one file with a highlighter (the editor's engine implements it).
 * Lines are rendered in order: a line's colours depend on the lines above it.
 */
export interface ICliSyntaxHighlightEngine {
    /** Forget what was rendered from `fromLine` on (call after an edit). */
    invalidate(fromLine: number): void;
    /** The line with ANSI colours, cut to `cols` visible characters. */
    renderLine(lineIdx: number, line: string, cols: number): string;
}

/**
 * The syntax highlighters of the CLI by file extension (token `ICliSyntaxHighlighterRegistry_TOKEN`).
 */
export interface ICliSyntaxHighlighterRegistry {
    /** An engine that renders lines with the highlighter of an extension (`.json`), or `null` when there is none. */
    createEngine(ext: string): ICliSyntaxHighlightEngine | null;
}
