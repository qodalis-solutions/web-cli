import { CliServerOutput, ICliExecutionContext } from '@qodalis/cli-core';
import { BlockRenderEnv, progressLines, renderBlock } from './blocks';
import { CellOptions } from './cells';
import { TableBlock } from './table';
import { sessionDowngradeText } from '../session-block';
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
    /** Whether a block is plain v1 (no v2 fields, no id): written by {@link renderLegacy} */
    isLegacy?: (block: CliServerOutput) => boolean;
    /** Writes a plain v1 block with the writer's own methods (as before v2) */
    renderLegacy?: (block: CliServerOutput) => void | Promise<void>;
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
    /** The session the command asked for (interactive terminals); the caller opens it after the blocks */
    session: Extract<CliServerOutput, { type: 'session' }> | null = null;

    /** The last block printed above the progress area, when it can still be redrawn */
    private last: { id?: string; rows: number } | null = null;
    /** Running progress blocks, by id, in the order they started */
    private readonly progress = new Map<string, ProgressBlock>();
    /** Terminal rows the progress area takes now */
    private progressRows = 0;
    private frame = 0;
    private spinner: ReturnType<typeof setInterval> | null = null;
    private paused = false;
    /** Legacy blocks whose drawing is still going on (the view may be loading): the progress area waits, as when paused */
    private legacyDrawing = 0;
    /** Ids already shown in this response */
    private readonly seen = new Set<string>();
    /** Kind of the last block printed (spacing) */
    private previous: BlockKind | 'none' = 'none';
    /** Which blocks got numbers (the hint says what the numbers are) */
    private rowNumbers = false;
    private actionNumbers = false;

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
        if (!this.options.live || this.paused || this.legacyDrawing > 0 || !this.progress.size) return;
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
                if (this.paused || this.legacyDrawing > 0) return;
                this.frame++;
                this.clearProgress();
                this.drawProgress();
            }, SPINNER_INTERVAL_MS);
        } else if (!spinning && this.spinner) {
            clearInterval(this.spinner);
            this.spinner = null;
        }
    }

    /** The drawing of the last legacy block, when it is still going on. */
    private legacyPending?: Promise<void>;

    /** Resolves when the last legacy block is on the screen (a legacy block is drawn through `context.view`, which is asynchronous). */
    async settled(): Promise<void> {
        await this.legacyPending;
        if (this.legacyError !== undefined) {
            const error = this.legacyError;
            this.legacyError = undefined;
            throw error;
        }
    }

    /** The first failure of a legacy block's drawing, reported once by `settled()` */
    private legacyError?: unknown;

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

        if (block.type === 'session') {
            if (this.options.interactive) {
                this.session ??= block;
            } else {
                // Nobody can open a session: the v1 text
                this.write({ type: 'text', value: sessionDowngradeText(block) });
            }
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

        const kind = blockKind(block);
        const numberedBefore = this.numbered.length;

        // The earlier version is the last thing on the screen: redraw it in
        // place (the blank line before it stays)
        if (replaces && this.options.live && this.last?.id === id && this.last.rows < this.rows) {
            this.erase(this.last.rows);
            const lines = renderBlock(block, this.env());
            this.writeLines(lines);
            this.last = { id, rows: this.rowsOf(lines) };
            this.previous = kind;
        } else if (!id && this.options.renderLegacy && this.options.isLegacy?.(block)) {
            this.space(kind);
            // A legacy block may be drawn asynchronously (the view): `settled()` waits for it, and the progress line
            // comes back only after it
            // A plain synchronous render is done at once; a drawing that takes time (the view) holds the progress area back
            // and the next legacy block queues behind it, so several `write()` calls without `settled()` keep their order
            const render = this.options.renderLegacy;
            const track = (drawing: Promise<void>): void => {
                this.legacyDrawing++;
                this.legacyPending = drawing
                    .catch((e) => {
                        this.legacyError ??= e;
                    })
                    .finally(() => {
                        this.legacyDrawing--;
                        // Once, when the last one is on the screen
                        this.drawProgress();
                    });
            };
            if (this.legacyDrawing > 0) {
                track((this.legacyPending ?? Promise.resolve()).then(() => render(block)));
            } else {
                try {
                    const drawing = render(block) as Promise<void> | undefined;
                    if (typeof drawing?.then === 'function') track(drawing);
                } catch (e) {
                    this.legacyError ??= e;
                }
            }
            this.last = null;
            this.previous = kind;
            if (this.numbered.length > numberedBefore) this.rowNumbers = true;
            if (this.legacyDrawing === 0) this.drawProgress();
            return;
        } else {
            const lines = renderBlock(block, this.env());
            if (lines.length) {
                this.space(kind);
                this.writeLines(lines);
                this.last = { id, rows: this.rowsOf(lines) };
                this.previous = kind;
            }
        }

        if (this.numbered.length > numberedBefore) {
            if (block.type === 'actions') this.actionNumbers = true;
            else this.rowNumbers = true;
        }

        this.drawProgress();
    }

    /**
     * One blank line where blocks meet: before a heading (not the first
     * output), around boxy blocks (tables, panels, trees, code, ...), never
     * after a heading and never two in a row. Plain text lines stay together.
     */
    private space(kind: BlockKind): void {
        const prev = this.previous;
        if (prev === 'none') return;
        const blank =
            kind === 'heading' ||
            (kind === 'boxy' && prev !== 'heading') ||
            (kind === 'text' && prev === 'boxy');
        if (blank) this.context.writer.writeln('');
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
        if (lines.length) {
            this.space('text');
            this.writeLines(lines);
            this.last = { id: undefined, rows: this.rowsOf(lines) };
            this.previous = 'text';
        }
        this.drawProgress();
        this.updateSpinner();
    }

    /** Hide running progress (before a prompt). */
    pause(): void {
        this.clearProgress();
        this.paused = true;
        this.last = null;
        // The question and answer are text lines
        if (this.previous !== 'none') this.previous = 'text';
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

    /** The hint under numbered commands, saying whether the numbers are rows, actions or both (dimmed). */
    offerHint(): string | null {
        if (!this.options.interactive || !this.numbered.length) return null;
        const t = this.context.translator;
        const text =
            this.rowNumbers && this.actionNumbers
                ? t.t('cli.server.output.offer_both', 'Type a row or action number and Enter to run it')
                : this.rowNumbers
                  ? t.t('cli.server.output.offer_rows', 'Type a row number and Enter to open it')
                  : t.t('cli.server.output.offer', 'Type its number and Enter to run it');
        return dim(text);
    }
}

/** How a block is spaced from its neighbours. */
type BlockKind = 'heading' | 'boxy' | 'text';

const BOXY = new Set(['table', 'panel', 'tree', 'code', 'diff', 'chart', 'callout', 'key-value', 'actions', 'json']);

function blockKind(block: CliServerOutput): BlockKind {
    if (block.type === 'heading') return 'heading';
    return BOXY.has(block.type) ? 'boxy' : 'text';
}

