import type { ICliTerminalWriter } from './terminal-writer';

/** The state a badge shows. */
export type CliViewStatus = 'success' | 'running' | 'pending' | 'warning' | 'error' | 'off';

/** How a cell or a line is drawn. */
export type CliViewStyle = 'default' | 'muted' | 'accent' | 'strong';

/** A value of a table, list or key/value block: plain text, or text with a status, a link or a style. */
export type CliViewCell =
    | string
    | number
    | null
    | undefined
    | {
          text: string;
          status?: CliViewStatus;
          link?: string;
          style?: CliViewStyle;
          /** What programs receive when the output is captured (a pipe, a file, `$(...)`); defaults to `text`. */
          plain?: string;
      };

export interface CliViewColumn {
    header: string;
    align?: 'left' | 'right';
    /** Dropped, from the right, when the table does not fit the terminal. */
    optional?: boolean;
    /** Shortened with an ellipsis when the table does not fit the terminal. */
    truncate?: 'end' | 'middle';
    /** The narrowest a truncated column gets (default 6). */
    minWidth?: number;
}

export interface CliViewTableOptions {
    title?: string;
    /** Shown instead of the table when there are no rows. */
    empty?: string;
    footer?: string;
}

export interface CliViewTreeNode {
    label: CliViewCell;
    detail?: string;
    children?: CliViewTreeNode[];
}

/** One task of a task list. Calls after the task finished, or after the list did, are ignored. */
export interface CliViewTask {
    /** Running, with a spinner; `note` is shown after the label. */
    start(note?: string): void;
    /** Running, with a bar; `value` from 0 to 1. */
    progress(value: number, note?: string): void;
    succeed(note?: string): void;
    fail(note?: string): void;
    skip(note?: string): void;
}

/** A live list of tasks (`context.view.tasks`). */
export interface CliViewTaskList {
    /** Adds a task, pending. */
    add(label: string): CliViewTask;
    /** Finalises the block (tasks still pending or running become skipped) and resolves with the counts. Safe to call twice. */
    done(): Promise<{ succeeded: number; failed: number; skipped: number }>;
}

/** One tab of `context.view.tabs`. */
export interface CliViewTab {
    title: string;
    /** Short text after the title, dim: a count or a state. */
    badge?: string;
    /**
     * Draws the tab with the same view methods a command uses; called the first time the tab is shown (and again when the
     * terminal's width changed). Use only the `view` and `writer` it is given: anything written elsewhere, and prompts, are not part of the tab.
     */
    render: (view: ICliOutputView, writer: ICliTerminalWriter) => void | Promise<void>;
}

export interface CliViewTabsOptions {
    title?: string;
    /** The tab shown first (default 0). */
    initial?: number;
    /** Called with the index of the tab each time another one is shown. */
    onChange?: (index: number) => void;
}

/**
 * The output helpers of `context.view`: one style for tables, key/value blocks, trees, lists, sections, errors and hints.
 * A call writes all its lines before its promise resolves, so `await` every call.
 * Captured output (pipes, `$(...)`) gets the same text without colour, truncation or folding.
 */
export interface ICliOutputView {
    table(columns: (CliViewColumn | string)[], rows: CliViewCell[][], options?: CliViewTableOptions): Promise<void>;
    keyValue(entries: [string, CliViewCell][] | Record<string, CliViewCell>, options?: { title?: string }): Promise<void>;
    tree(nodes: CliViewTreeNode[], options?: { title?: string }): Promise<void>;
    list(items: CliViewCell[], options?: { ordered?: boolean; title?: string }): Promise<void>;
    section(title: string): Promise<void>;
    error(message: string, options?: { detail?: string | string[]; hint?: string }): Promise<void>;
    hint(text: string): Promise<void>;
    /** A live list of tasks, each pending, running (spinner or bar), done, failed or skipped. One live list per context: a second call returns it. */
    tasks(options?: { title?: string }): Promise<CliViewTaskList>;
    /**
     * Tabs in the terminal: ←/→ switch, ↑/↓ scroll, `q` closes. Closing leaves the tab that was showing in the scrollback.
     * Resolves with the index of the tab shown when it closed, `null` when cancelled (Ctrl+C) or without tabs.
     * Captured output, and a single tab, print the content without a frame (every tab under its title) and resolve `0`.
     */
    tabs(tabs: CliViewTab[], options?: CliViewTabsOptions): Promise<number | null>;
    /** Text of a badge, for use inside a cell or a line. Synchronous once the view is loaded; see `ready()`. */
    badge(status: CliViewStatus, label?: string): string;
    /** Loads the renderer; afterwards `badge()` answers with the drawn badge. */
    ready(): Promise<void>;
}
