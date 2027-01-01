import { CliServerOutput, ICliExecutionContext } from '@qodalis/cli-core';
import type { ServerOutputRenderer } from './live';
import type { TableBlock } from './table';
import { codeHighlighter } from './highlight';
import { lazyChunks, reportChunkFailure } from '../lazy-load';

export interface ServerOutputSinkOptions {
    rawCommand?: string;
    live: boolean;
    interactive: boolean;
    absolute?: boolean;
    /** Whether a block is plain v1 (written with the writer's own methods, no renderer chunk) */
    isLegacy: (block: CliServerOutput) => boolean;
    /** Writes a plain v1 block */
    renderLegacy: (block: CliServerOutput) => void | Promise<void>;
}

/**
 * The blocks of one server response, written as they arrive. Plain text
 * (v1) blocks are written at once, with no renderer; the first block that
 * needs the v2 renderer loads it, and every block from then on goes through
 * it, in order. If the renderer cannot be loaded the command ends with an
 * error (see {@link failed}) and the terminal stays usable.
 */
export class ServerOutputSink {
    private renderer?: ServerOutputRenderer;
    private loading?: Promise<void>;
    private chain: Promise<void> = Promise.resolve();
    /** The renderer's own failure on a block (a bug, not a load): reported once by `finish`, as any error of the command */
    private chainError?: unknown;
    /** The command was aborted: what is still queued is not drawn */
    private abandoned = false;
    /** The error that kept the renderer from loading, if any */
    failed?: Error;

    constructor(
        private readonly context: ICliExecutionContext,
        private readonly options: ServerOutputSinkOptions,
    ) {}

    /** Write one block (synchronously when it is plain text and nothing needed the renderer yet). */
    write(block: CliServerOutput): void {
        if (this.failed) return;
        // After Ctrl+C nothing more is drawn
        if (this.context.signal?.aborted) this.abandoned = true;
        if (!this.loading && this.options.isLegacy(block)) {
            // A plain block is drawn through the view (asynchronous): queued, so the blocks keep the order they came in
            this.chain = this.chain.then(async () => {
                if (this.abandoned) return;
                try {
                    await this.options.renderLegacy(block);
                } catch (e) {
                    this.chainError ??= e;
                }
            });
            return;
        }
        const loading = (this.loading ??= this.load());
        this.chain = this.chain.then(async () => {
            await loading;
            if (this.abandoned || !this.renderer || this.failed) return;
            try {
                this.renderer.write(block);
                // A legacy block inside the renderer is drawn asynchronously: the next block waits for it
                await this.renderer.settled();
            } catch (e) {
                this.chainError ??= e;
            }
        });
    }

    private async load(): Promise<void> {
        try {
            const { ServerOutputRenderer } = await lazyChunks.live();
            if (this.context.signal?.aborted) {
                // Ctrl+C meanwhile: nothing is drawn after the prompt came back
                this.abandoned = true;
                return;
            }
            this.renderer = new ServerOutputRenderer(this.context, {
                rawCommand: this.options.rawCommand,
                live: this.options.live,
                interactive: this.options.interactive,
                absolute: this.options.absolute,
                isLegacy: this.options.isLegacy,
                renderLegacy: this.options.renderLegacy,
                highlight: codeHighlighter(this.context),
            });
        } catch (e) {
            this.failed = e instanceof Error ? e : new Error(String(e));
        }
    }

    /**
     * Wait for `pending`, but not past an abort (Ctrl+C): then the command
     * returns to the prompt at once, without waiting for a chunk, and what is
     * still queued is dropped.
     */
    private async untilAborted(pending: Promise<void>): Promise<void> {
        const signal = this.context.signal;
        if (!signal) return pending;
        if (signal.aborted) {
            this.abandoned = true;
            return;
        }
        let onAbort: () => void = () => undefined;
        const aborted = new Promise<void>((resolve) => {
            onAbort = () => {
                this.abandoned = true;
                resolve();
            };
            signal.addEventListener('abort', onAbort, { once: true });
        });
        try {
            await Promise.race([pending, aborted]);
        } finally {
            signal.removeEventListener('abort', onAbort);
        }
    }

    /** Wait until every block written so far is on the screen. */
    async drain(): Promise<void> {
        await this.untilAborted(this.chain);
    }

    /**
     * The response ended: draw what is pending, stop spinners. A renderer
     * that could not load prints its error and ends the command with 1; an
     * error of the renderer itself is thrown (once), for the caller to report.
     */
    async finish(): Promise<void> {
        await this.drain();
        this.renderer?.finish();
        if (this.abandoned) return;
        if (this.failed) {
            const error = this.failed;
            this.failed = undefined;
            this.renderer = undefined;
            reportChunkFailure(this.context, 'output renderer', error);
            this.failedReported = true;
            return;
        }
        if (this.chainError !== undefined) {
            const error = this.chainError;
            this.chainError = undefined;
            throw error;
        }
    }

    /** Whether `finish` reported a chunk that could not load (the command already ended with exit code 1). */
    failedReported = false;

    async pause(): Promise<void> {
        await this.drain();
        this.renderer?.pause();
    }

    async resume(): Promise<void> {
        await this.drain();
        this.renderer?.resume();
    }

    get pagerTables(): readonly TableBlock[] {
        return this.renderer?.pagerTables ?? [];
    }

    get numbered(): string[] {
        return this.renderer?.numbered ?? [];
    }

    get session(): Extract<CliServerOutput, { type: 'session' }> | null {
        return this.renderer?.session ?? null;
    }

    offerHint(): string | null {
        return this.renderer?.offerHint() ?? null;
    }
}
