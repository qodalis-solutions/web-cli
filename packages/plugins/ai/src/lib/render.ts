import { CliServerOutput, ICliExecutionContext } from '@qodalis/cli-core';
import { renderMarkdown } from '@qodalis/cli-markdown';
import { BlockRenderEnv, renderBlock } from '@qodalis/cli-server/internals';

const DIM = '\x1b[2m';
const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const CYAN = '\x1b[36m';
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

/** A tool call as one dim line: what it does and its arguments, cut to the terminal width. */
export function toolCallLine(call: { name?: unknown; title?: unknown; args?: unknown }, cols: number): string {
    const title = cleanLine(call.title || call.name, 80);
    let args: string;
    try {
        args = call.args && Object.keys(call.args as object).length ? cleanLine(JSON.stringify(call.args)) : '';
    } catch {
        args = '';
    }
    const room = Math.max(0, cols - title.length - 6);
    const tail = args && room > 8 ? ` ${args.length > room ? `${args.slice(0, room - 1)}…` : args}` : '';
    return `${DIM}  › ${title}${tail}${RESET}`;
}

/** The first line of a failed tool result. */
export function toolErrorLine(text: unknown, cols: number): string {
    return `${RED}  ✗ ${cleanLine(text, Math.max(20, cols - 6))}${RESET}`;
}

/** The heading of an approval. */
export function approvalHeading(approval: { tool?: unknown; class?: unknown; args?: unknown }, cols: number): string[] {
    const lines = [`${BOLD}${CYAN}Approval needed:${RESET} ${cleanLine(approval.tool, 60)} ${DIM}(${cleanLine(approval.class, 20)})${RESET}`];
    try {
        if (approval.args && Object.keys(approval.args as object).length) {
            lines.push(`${DIM}  ${cleanLine(JSON.stringify(approval.args), Math.max(20, cols - 4))}${RESET}`);
        }
    } catch {
        // arguments that cannot be shown are left out
    }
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
