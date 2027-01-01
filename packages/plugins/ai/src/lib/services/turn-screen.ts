import { ICliExecutionContext, truncateToWidth } from '@qodalis/cli-core';
import { approvalLines, argsText, blockEnv, cleanLine, cleanText, dim, formatElapsed, renderBlocks, toolError, toolLabel, toolLine, ToolState } from '../render';

const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const FRAME_MS = 80;
const CURSOR_UP = '\x1b[1A';
const ERASE_LINE = '\r\x1b[2K';
const BLUE = '\x1b[34m';
const RESET = '\x1b[0m';
/** A turn that took longer than this gets a footer even when it used no tools. */
const SLOW_MS = 2000;

type Tr = (key: string, fallback: string, params?: Record<string, string | number>) => string;

interface Call {
    /** The tool's name: the label of its line. */
    title: string;
    /** The first line of the tool's description; shown under an approval. */
    description: string;
    start: number;
    running: boolean;
    /** The terminal width when the line was written: a line is rewritten in place only at the same width. */
    cols: number;
}

/** What the turn wrote last: decides where a blank line goes. */
type Last = 'none' | 'blank' | 'tool' | 'text' | 'other';

/**
 * What a turn writes to the terminal. It keeps what the turn wrote last so that
 * - a tool call's line is rewritten in place (one cursor-up, never more) only while it is the last line the turn wrote;
 *   else its result is a new line below, and a line that scrolled away is never touched;
 * - the "Thinking…" line (a spinner without a newline) is erased before anything else is written;
 * - blank lines go between the groups of output, never doubled.
 * Output that is captured (a pipe, a file, `$(...)`) gets the answer text only: no spinner, tool lines or footer.
 */
export class TurnScreen {
    private readonly writer = this.context.writer;
    private readonly captured = (this.writer as { muted?: boolean }).muted === true;
    private readonly began = Date.now();
    private readonly calls = new Map<string, Call>();
    private last: Last = 'none';
    /** The call whose line is the last line written by the turn. */
    private lastCall: string | undefined;
    private timer: ReturnType<typeof setInterval> | undefined;
    private frame = 0;
    private spinning = false;
    /** Ctrl+C came: the engine writes its own echo now, so nothing is rewritten in place any more. */
    private aborted = false;
    private tools = 0;
    private approvals = 0;

    constructor(
        private readonly context: ICliExecutionContext,
        private readonly tr: Tr,
    ) {}

    private get cols(): number {
        return this.context.terminal?.cols || 80;
    }

    // ── waiting ────────────────────────────────────────────────────────────────

    /** Shows "Thinking…" until something else is written. */
    wait(): void {
        if (this.captured || this.spinning || this.aborted) return;
        this.spinning = true;
        this.frame = 0;
        this.drawSpinner();
        this.timer = setInterval(() => this.drawSpinner(), FRAME_MS);
    }

    private drawSpinner(): void {
        const frame = FRAMES[this.frame++ % FRAMES.length];
        const text = truncateToWidth(this.tr('cli.ai.thinking', 'Thinking…'), Math.max(1, this.cols - 4));
        this.writer.write(`${ERASE_LINE}${BLUE}${frame}${RESET} ${dim(text)}`);
    }

    /** Erases the waiting line, when it is shown. */
    idle(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        if (!this.spinning) return;
        this.spinning = false;
        this.writer.write(ERASE_LINE);
    }

    // ── lines ──────────────────────────────────────────────────────────────────

    /** Writes one line of the turn (anything but a tool call's line), after erasing the waiting line. */
    line(text: string, kind: Last = 'other', force = false): void {
        // Captured output is the answer text only
        if (this.captured && kind !== 'text' && !force) return;
        this.idle();
        this.lastCall = undefined;
        this.writer.writeln(text);
        this.last = text === '' ? 'blank' : kind;
    }

    /** A message about the turn (stopped, reconnecting...): a line in the terminal, and on the error channel when output is captured. */
    notice(text: string): void {
        if (this.captured) this.direct(text);
        else this.line(text);
    }

    /** Straight to the terminal, past the writer: the path of the engine's own echo, which no pipe or file takes. */
    private direct(text: string): void {
        const terminal = this.context.terminal as { writeln?: (text: string) => void } | undefined;
        if (terminal?.writeln) terminal.writeln(text);
        else this.writer.writeError(text);
    }

    private gap(): void {
        if (this.last !== 'blank') this.line('');
    }

    /** Lines of the answer (Markdown): one blank line after tool lines. */
    answer(lines: string[]): void {
        if (!lines.length) return;
        if (this.last === 'tool') this.gap();
        for (const l of lines) this.line(l, 'text');
    }

    // ── tool calls ─────────────────────────────────────────────────────────────

    call(data: Record<string, any>): void {
        this.tools++;
        if (this.captured) return;
        this.idle();
        if (this.last !== 'tool') this.gap();
        const title = toolLabel(data['name'], data['title']);
        const cols = this.cols;
        this.writer.writeln(toolLine('running', title, argsText(data['args']), cols));
        this.calls.set(String(data['callId']), { title, description: cleanText(data['title']), start: Date.now(), running: true, cols });
        this.last = 'tool';
        this.lastCall = String(data['callId']);
    }

    /** The call's line is the last line written, still one row at this width, and nothing else writes after it. */
    private rewritable(id: string): boolean {
        const call = this.calls.get(id);
        return !this.aborted && !!call && this.lastCall === id && call.cols === this.cols && call.cols > 20;
    }

    /** Finishes the line of a call: in place when it is the last line written, else as a new line below. */
    private finish(id: string, state: ToolState, detail: string): void {
        const call = this.calls.get(id)!;
        call.running = false;
        const text = toolLine(state, call.title, detail, this.cols);
        if (this.rewritable(id)) {
            this.writer.writeln(`${CURSOR_UP}${ERASE_LINE}${text}`);
            this.lastCall = undefined;
        } else {
            this.line(text, 'tool');
        }
        this.last = 'tool';
    }

    result(data: Record<string, any>, truncatedNote: string): void {
        // A result still in flight after Ctrl+C has no line to finish and must not print a bare detail line
        if (this.captured || this.aborted) return;
        this.idle();
        const id = String(data['callId']);
        const call = this.calls.get(id);
        const text = cleanLine(data['text'], 200);
        if (data['isError']) {
            const message = toolError(data['text']) || this.tr('cli.ai.failed_tool', 'failed');
            if (call?.running) this.finish(id, 'failed', message);
            else this.line(toolLine('failed', call?.title ?? message, call ? message : '', this.cols), 'tool');
            this.wait();
            return;
        }
        const known = !!call?.running;
        const blocks = renderBlocks(data['blocks'], blockEnv(this.context));
        // A one-line text of 60 characters or less is the summary of a known call; a longer one goes below as a dim line
        const short = !!text && text.length <= 60 && !/\n/.test(String(data['text']).trim());
        const useText = known && short && !blocks.length;
        if (known) {
            const note = data['truncated'] ? ` ${truncatedNote}` : '';
            this.finish(id, 'done', [useText ? `${text}${note}` : '', formatElapsed(Date.now() - call!.start)].filter(Boolean).join(' · '));
        }
        for (const l of blocks) this.line(`  ${l}`, 'tool');
        if (!blocks.length && !useText) {
            const body = [text, text ? (data['truncated'] ? '…' : '') : data['truncated'] ? truncatedNote : ''].join('').trim();
            if (body) this.line(dim(`    ↳ ${cleanLine(body, Math.max(20, this.cols - 8))}`), 'tool');
        }
        this.wait();
    }

    /**
     * Ctrl+C: called from the abort listener, which runs before the engine writes its `Ctrl+C` echo. The waiting line is
     * erased and the calls still running are finished now (in place is safe at this moment); after it nothing is rewritten.
     */
    abort(): void {
        this.stopRunning();
        this.aborted = true;
    }

    /** The calls still shown as running are finished as stopped (Ctrl+C). */
    stopRunning(): void {
        this.idle();
        if (this.captured) return;
        for (const [id, call] of this.calls) {
            if (call.running) this.finish(id, 'stopped', this.tr('cli.ai.tool_stopped', 'stopped'));
        }
    }

    // ── approvals and the end ──────────────────────────────────────────────────

    approval(approval: { callId?: string; tool?: string; class?: unknown; args?: unknown; preview?: unknown }): void {
        this.idle();
        this.approvals++;
        const id = String(approval.callId);
        const call = this.calls.get(id);
        if (call?.running && this.rewritable(id) && !this.captured) {
            this.writer.writeln(`${CURSOR_UP}${ERASE_LINE}${toolLine('stopped', call.title, this.tr('cli.ai.waiting_approval', 'waiting for approval'), this.cols)}`);
            this.lastCall = undefined;
        }
        this.gap();
        const name = call?.title ?? approval.tool;
        const title = call?.description ?? (approval as { title?: string }).title;
        const labels = {
            heading: this.tr('cli.ai.approval_needed', 'Approval needed'),
            more: (n: number) => this.tr('cli.ai.more', '… {n} more', { n }),
        };
        const preview = renderBlocks(approval.preview, blockEnv(this.context)).map((l) => `  ${l}`);
        const shown = [
            ...approvalLines(approval as { class?: unknown; args?: unknown }, name, title, this.cols, labels),
            ...(preview.length ? [dim(`    ${this.tr('cli.ai.preview', 'Preview')}`), ...preview] : []),
        ];
        // Captured: the block goes to the terminal, not into the pipe; the question below is asked as before
        for (const l of shown) {
            if (this.captured) this.direct(l);
            else this.line(l, 'other');
        }
    }

    /** `┄ 2 tools · 4.1s`, after a turn that used tools or took a while. */
    footer(): void {
        this.idle();
        if (this.captured) return;
        const elapsed = Date.now() - this.began;
        if (!this.tools && elapsed <= SLOW_MS) return;
        const parts: string[] = [];
        if (this.tools) parts.push(this.tools === 1 ? this.tr('cli.ai.one_tool', '1 tool') : this.tr('cli.ai.n_tools', '{n} tools', { n: this.tools }));
        parts.push(formatElapsed(elapsed));
        if (this.approvals) parts.push(this.approvals === 1 ? this.tr('cli.ai.one_approval', '1 approval') : this.tr('cli.ai.n_approvals', '{n} approvals', { n: this.approvals }));
        this.gap();
        this.line(dim(`  ┄ ${parts.join(' · ')}`));
    }

    dispose(): void {
        this.idle();
    }
}
