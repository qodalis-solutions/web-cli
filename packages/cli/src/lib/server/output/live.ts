import { CliServerOutput, ICliExecutionContext } from '@qodalis/cli-core';
import { BlockRenderEnv, progressLines, renderBlock } from './blocks';
import { CellOptions } from './cells';
import { TableBlock } from './table';
import { dim, displayWidth, outputStyle } from './text';

type ProgressBlock = Extract<CliServerOutput, { type: 'progress' }>;

/** Options of a {@link ServerOutputRenderer}. */
export interface ServerOutputRendererOptions {
    /** The command line that produced the output (next-page hints, the pager) */
    rawCommand?: string;
    /**
     * Blocks arrive one by one on an interactive terminal: ids are replaced in
     * place, progress is redrawn, spinners turn. Off for `/execute` and for
     * output going into a pipe, a file or a script.
     */
    live?: boolean;
    /** A person reads the output: numbered actions and rows, the pager */
    interactive?: boolean;
    /** Datetimes as dates (`--absolute`) */
    absolute?: boolean;
    /** v1 blocks without v2 fields go through the writer's own methods (as before v2) */
    renderLegacy?: (block: CliServerOutput) => boolean;
    /** Syntax highlighting of code blocks */
    highlight?: BlockRenderEnv['highlight'];
    /** For tests: the time relative datetimes are measured from */
    now?: number;
}

const SPINNER_INTERVAL_MS = 120;

/** Remove OSC 8 hyperlinks (keeping their text) for output that is not shown in a terminal. */
function stripLinks(text: string): string {
     
    return text.replace(/\x1b\]8;;[^\x07]*\x07/g, '');
}

/**
 * Renders the blocks of one server response (output v1 and v2, spec sections
 * 2, 4 and 7).
 *
 * Live updates: a block whose `id` was already shown replaces it, in place
 * when it is still the last thing on the screen, else printed below. Running
 * `progress` blocks stay at the bottom: they are cleared when another block
 * arrives and drawn again under it until `done`.
 *
 * Numbered commands (actions, row commands) are collected in {@link numbered};
 * the caller offers them after the command ends. Tables that ask for the pager
 * are kept in {@link pagerTables} instead of printed when `interactive`.
 */
export class ServerOutputRenderer {
    /** Commands offered by number, in order (1 is the first) */
    readonly numbered: string[] = [];
    /** Tables waiting for the pager (interactive tables on an interactive terminal) */
    readonly pagerTables: TableBlock[] = [];

    /** The last block printed above the progress area, when it can still be redrawn */
    private last: { id?: string; rows: number } | null = null;
    /** Running progress blocks, by id, in the order they started */
    private readonly progress = new Map<string, ProgressBlock>();
    /** Terminal rows the progress area takes now */
    private progressRows = 0;
    private frame = 0;
    private spinner: ReturnType<typeof setInterval> | null = null;
    private paused = false;
    /** Ids already shown in this response */
    private readonly seen = new Set<string>();

    constructor(
        private readonly context: ICliExecutionContext,
        private readonly options: ServerOutputRendererOptions = {},
    ) {}

    private get cols(): number {
        return this.context.terminal?.cols || 80;
    }

    private get rows(): number {
        return this.context.terminal?.rows || 24;
    }

    private env(): BlockRenderEnv {
        const cell: CellOptions = {
            ...outputStyle(this.context),
            locale: this.context.translator?.getLocale?.() ?? 'en',
            absolute: this.options.absolute,
            now: this.options.now,
        };
        return {
            cell,
            cols: this.cols,
            t: this.context.translator,
            rawCommand: this.options.rawCommand,
            numbered: this.options.interactive ? this.numbered : undefined,
            highlight: this.options.highlight,
            frame: this.frame,
        };
    }

    /** Terminal rows `lines` take (long lines wrap). */
    private rowsOf(lines: string[]): number {
        const cols = this.cols;
        return lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(displayWidth(line) / cols)), 0);
    }

    private writeLines(lines: string[]): void {
        const writer = this.context.writer;
        for (const line of lines) writer.writeln(this.options.interactive ? line : stripLinks(line));
    }

    /** Move up `rows` rows and clear from there to the end of the screen. */
    private erase(rows: number): void {
        if (rows > 0) this.context.writer.write(`\x1b[${rows}A\r\x1b[J`);
    }

    private clearProgress(): void {
        if (this.progressRows) {
            this.erase(this.progressRows);
            this.progressRows = 0;
        }
    }

    private drawProgress(): void {
        if (!this.options.live || this.paused || !this.progress.size) return;
        const env = this.env();
        const lines = [...this.progress.values()].flatMap((p) => progressLines(p, env));
        this.writeLines(lines);
        this.progressRows = this.rowsOf(lines);
        this.updateSpinner();
    }

    /** A spinner turns while a running progress block has no value and total. */
    private updateSpinner(): void {
        const spinning =
            this.options.live &&
            [...this.progress.values()].some((p) => typeof p.value !== 'number' || typeof p.total !== 'number');
        if (spinning && !this.spinner) {
            this.spinner = setInterval(() => {
                if (this.paused) return;
                this.frame++;
                this.clearProgress();
                this.drawProgress();
            }, SPINNER_INTERVAL_MS);
        } else if (!spinning && this.spinner) {
            clearInterval(this.spinner);
            this.spinner = null;
        }
    }

    /** Render one block of the response. */
    write(block: CliServerOutput): void {
        if (!block || typeof block !== 'object') return;
        const id = typeof block.id === 'string' && block.id ? block.id : undefined;
        const replaces = !!id && this.seen.has(id);
        if (id) this.seen.add(id);

        if (block.type === 'progress') {
            this.writeProgress(block as ProgressBlock, id);
            return;
        }

        if (
            block.type === 'table' &&
            block.interactive &&
            this.options.interactive &&
            Array.isArray(block.rows)
        ) {
            // Shown in the pager when the command ends
            this.pagerTables.push(block);
            return;
        }

        this.clearProgress();

        // The earlier version is the last thing on the screen: redraw it in place
        if (replaces && this.options.live && this.last?.id === id && this.last.rows < this.rows) {
            this.erase(this.last.rows);
            this.last = null;
        }

        if (!id && this.options.renderLegacy?.(block)) {
            this.last = null;
        } else {
            const lines = renderBlock(block, this.env());
            this.writeLines(lines);
            this.last = { id, rows: this.rowsOf(lines) };
        }

        this.drawProgress();
    }

    private writeProgress(block: ProgressBlock, id: string | undefined): void {
        const key = id ?? `progress-${this.progress.size}`;
        if (!block.done) {
            if (!this.options.live) return; // only the final line is printed without live updates
            this.clearProgress();
            this.progress.set(key, block);
            this.drawProgress();
            return;
        }
        this.clearProgress();
        this.progress.delete(key);
        const lines = progressLines(block, this.env());
        this.writeLines(lines);
        this.last = lines.length ? { id: undefined, rows: this.rowsOf(lines) } : this.last;
        this.drawProgress();
        this.updateSpinner();
    }

    /** Hide running progress (before a prompt). */
    pause(): void {
        this.clearProgress();
        this.paused = true;
        this.last = null;
    }

    /** Show running progress again (after a prompt). */
    resume(): void {
        this.paused = false;
        this.drawProgress();
    }

    /**
     * The response ended: stop spinners and leave running progress as it is
     * (the server never said it was done).
     */
    finish(): void {
        if (this.spinner) {
            clearInterval(this.spinner);
            this.spinner = null;
        }
        this.progress.clear();
        this.progressRows = 0;
    }

    /** The hint under numbered commands: `Type a number to run it` (dimmed). */
    offerHint(): string | null {
        if (!this.options.interactive || !this.numbered.length) return null;
        return dim(
            this.context.translator.t('cli.server.output.offer', 'Type its number and Enter to run it'),
        );
    }
}
