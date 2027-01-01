import { CliServerOutput, ICliExecutionContext, truncateToWidth, visibleLength } from '@qodalis/cli-core';
import { renderMarkdown } from '@qodalis/cli-markdown';
import { BlockRenderEnv, renderBlock } from '@qodalis/cli-server/internals';

const DIM = '\x1b[2m';
const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const BOLD = '\x1b[1m';

/**
 * Everything that moves the cursor, changes the screen or the terminal: escape sequences and control characters; also
 * the line and paragraph separators and the bidi overrides, which can make an argument read differently from what runs.
 */
const CONTROL = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]|\x9b[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Text from the server or the model made safe to write: no escape sequence, no control character. New lines stay (the
 * Markdown renderer styles the text itself afterwards); a tab becomes spaces and a carriage return is dropped.
 */
export function cleanText(text: unknown): string {
    if (text === null || text === undefined) return '';
    return String(text).replace(/\t/g, '    ').replace(/\r/g, '').replace(CONTROL, '');
}

/** Text for one line: {@link cleanText} with the line ends turned into spaces, cut at `max` characters. */
export function cleanLine(text: unknown, max = Infinity): string {
    const line = cleanText(text).replace(/\s*\n\s*/g, ' ').trim();
    return line.length > max ? `${line.slice(0, Math.max(0, max - 1))}…` : line;
}

/** The block renderer's settings for this terminal. */
export function blockEnv(context: ICliExecutionContext): BlockRenderEnv {
    return {
        cell: { ascii: !!context.options?.['asciiIcons'], locale: context.translator?.getLocale?.() ?? 'en' },
        cols: context.terminal?.cols || 80,
        t: context.translator,
    };
}

/** The lines of output blocks the server sent (a preview or a result); a block that cannot be drawn is left out. */
export function renderBlocks(blocks: unknown, env: BlockRenderEnv): string[] {
    if (!Array.isArray(blocks)) return [];
    const lines: string[] = [];
    for (const block of blocks) {
        try {
            lines.push(...renderBlock(block as CliServerOutput, env));
        } catch {
            // a block the renderer does not know is not shown
        }
    }
    return lines;
}

/**
 * The model's text arrives in pieces; this turns it into Markdown lines as soon as a paragraph is complete (a blank line
 * outside a code fence), so a long answer appears while it is written, and the rest at {@link flush}.
 */
export class MarkdownStream {
    private pending = '';

    /** Adds a piece; returns the lines that can be written now. */
    push(delta: string): string[] {
        this.pending += cleanText(delta);
        const out: string[] = [];
        let from = 0;
        for (;;) {
            const cut = this.pending.indexOf('\n\n', from);
            if (cut < 0) break;
            if (this.fences(this.pending.slice(0, cut)) % 2 === 0) {
                out.push(...this.take(cut + 2));
                from = 0;
            } else {
                // inside a code block: the paragraph is not complete before the fence closes
                from = cut + 2;
            }
        }
        return out;
    }

    /** The rest, as lines. */
    flush(): string[] {
        return this.take(this.pending.length);
    }

    private fences(text: string): number {
        return text.split('\n').filter((l) => l.startsWith('```')).length;
    }

    private take(length: number): string[] {
        const chunk = this.pending.slice(0, length);
        this.pending = this.pending.slice(length);
        return chunk.trim() ? renderMarkdown(chunk.replace(/\n+$/, '')) : [];
    }
}

export type ToolState = 'running' | 'done' | 'failed' | 'stopped';

/** The glyph and colour of each state: the view's (running blue, done green, failed red, stopped muted). */
const TOOL_GLYPHS: Record<ToolState, [string, string]> = {
    running: ['\x1b[34m', '◐'],
    done: ['\x1b[32m', '✓'],
    failed: ['\x1b[31m', '✕'],
    stopped: ['\x1b[90m', '○'],
};

/**
 * A tool call as one line of at most `cols - 1` characters, so it is one row and can be rewritten in place:
 * `  ◐ <title>  <detail>`; the detail is dim (red for a failure).
 */
export function toolLine(state: ToolState, title: unknown, detail: unknown, cols: number): string {
    const [color, glyph] = TOOL_GLYPHS[state];
    const width = Math.max(20, cols - 1);
    // Measured in terminal cells (a CJK character takes two), so the line is one row and can be rewritten in place
    const name = truncateToWidth(cleanLine(title), Math.max(10, Math.min(80, width - 6)));
    const room = width - (4 + visibleLength(name) + 2);
    const text = cleanLine(detail);
    const tail = text && room > 4 ? `  ${state === 'failed' ? RED : DIM}${truncateToWidth(text, room)}${RESET}` : '';
    return `  ${color}${glyph}${RESET} ${name}${tail}`;
}

/** The label of a tool line: the tool's name; without one its title, and without both `fallback`. */
export function toolLabel(name: unknown, title: unknown, fallback = 'tool'): string {
    return cleanLine(name, 80) || cleanLine(title, 80) || fallback;
}

/**
 * The message of a failed call, for one line: a JSON object's first non-empty string among `error` (or its `message`),
 * `message` and `detail`; any other text with its runs of whitespace collapsed. Cleaned and cut at `max`.
 */
export function toolError(text: unknown, max = 200): string {
    const raw = cleanText(text).trim();
    let message = '';
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const error = (parsed as Record<string, unknown>)['error'];
            const candidates = [typeof error === 'object' && error ? (error as Record<string, unknown>)['message'] : error, parsed['message'], parsed['detail']];
            message = (candidates.find((c) => typeof c === 'string' && c.trim()) as string | undefined) ?? '';
        }
    } catch {
        // not JSON: the text itself
    }
    return cleanLine((message || raw).replace(/\s+/g, ' '), max);
}

/** The arguments of a call as compact JSON, for {@link toolLine}; nothing when there are none. */
export function argsText(args: unknown): string {
    try {
        return args && typeof args === 'object' && Object.keys(args).length ? JSON.stringify(args) : '';
    } catch {
        return '';
    }
}

/** `0.8s`, `12.4s`, `1m 5s`. */
export function formatElapsed(ms: number): string {
    const seconds = Math.max(0, ms) / 1000;
    if (seconds < 60) return `${seconds.toFixed(1)}s`;
    return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

const MAX_ARGUMENT_LINES = 8;

/** The heading of an approval (the tool's name, its class), one dim line with the tool's title, and its arguments, one aligned `key   value` line per top-level key (at most 8). */
export function approvalLines(approval: { class?: unknown; args?: unknown }, name: unknown, title: unknown, cols: number, labels: { heading: string; more: (n: number) => string }): string[] {
    const kind = cleanLine(approval.class, 20);
    const coloredKind = kind === 'destructive' ? `${BOLD}${RED}${kind}${RESET}` : kind === 'change' ? `\x1b[33m${kind}${RESET}` : kind;
    const lines = [`  \x1b[33m! ${labels.heading}${RESET}   ${cleanLine(name, 60)}   ${coloredKind}`];
    const description = cleanLine(title);
    if (description && description !== cleanLine(name)) lines.push(`    ${DIM}${truncateToWidth(description, Math.max(10, cols - 5))}${RESET}`);
    const args = approval.args && typeof approval.args === 'object' && !Array.isArray(approval.args) ? Object.entries(approval.args as Record<string, unknown>) : [];
    const shown = args.slice(0, MAX_ARGUMENT_LINES);
    const keys = shown.map(([k]) => cleanLine(k, 30));
    const width = keys.reduce((n, k) => Math.max(n, k.length), 0);
    shown.forEach(([, value], i) => {
        let text: string;
        try {
            text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
        } catch {
            text = '';
        }
        lines.push(`    ${DIM}${keys[i].padEnd(width)}${RESET}   ${cleanLine(text, Math.max(10, cols - 8 - width))}`);
    });
    if (args.length > shown.length) lines.push(`    ${DIM}${labels.more(args.length - shown.length)}${RESET}`);
    return lines;
}

/** Removes the fields that name a provider or a model, at any depth: no output of the command names one. */
export function withoutModelFields<T>(value: T): T {
    if (Array.isArray(value)) return value.map((v) => withoutModelFields(v)) as unknown as T;
    if (value && typeof value === 'object') {
        const copy: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
            if (key === 'model' || key === 'providerType' || key === 'smallModel') continue;
            copy[key] = withoutModelFields(inner);
        }
        return copy as T;
    }
    return value;
}

export const dim = (text: string): string => `${DIM}${text}${RESET}`;
