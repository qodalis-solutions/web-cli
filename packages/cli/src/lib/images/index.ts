import type { Terminal } from '@xterm/xterm';
import type { ImageAddon } from '@xterm/addon-image';
import type { CliImageOptions } from '@qodalis/cli-core';
import { imageCells, CellMetrics } from './image-size';
import { loadImage } from './image-source';
import { inlineImageSequence } from './inline-image';

// What an image that is not drawn shows (a private copy of the eager `imageFallback`: a shared module would be split
// out of the entry chunk and cost eager bytes)
const fallback = (o?: CliImageOptions) =>
    `[image${o?.alt ? ': ' + o.alt.replace(/\p{Cc}/gu, '') : ''}]`;

const addons = new WeakMap<Terminal, Promise<ImageAddon>>();
const loaded = new WeakMap<Terminal, ImageAddon>();

/** The image addon of a terminal, once an image was drawn in it. */
export function addonOf(terminal: Terminal): ImageAddon | undefined {
    return loaded.get(terminal);
}

function addonFor(terminal: Terminal): Promise<ImageAddon> {
    let p = addons.get(terminal);
    if (!p) {
        p = import('@xterm/addon-image').then(({ ImageAddon }) => {
            const addon = new ImageAddon({
                enableSizeReports: false,
                sixelSupport: false,
                kittySupport: false,
                iipSupport: true,
                storageLimit: 32,
                iipSizeLimit: 8388608,
            // `enableSizeReports` is missing from the 0.9.0 typings
            } as ConstructorParameters<typeof ImageAddon>[0]);
            terminal.loadAddon(addon);
            loaded.set(terminal, addon);
            return addon;
        });
        // A failed load is tried again on the next image
        p.catch(() => addons.delete(terminal));
        addons.set(terminal, p);
    }
    return p;
}

/** Pixel size of a cell, from the screen element and the grid; throws when the terminal has no size yet. */
function metricsOf(terminal: Terminal): CellMetrics {
    const screen = terminal.element?.querySelector('.xterm-screen');
    const { cols, rows } = terminal;
    const box = screen?.getBoundingClientRect();
    if (!box?.width || !box.height || !cols || !rows) {
        throw new Error('terminal has no pixel size');
    }
    return {
        cols,
        rows,
        cellWidth: box.width / cols,
        cellHeight: box.height / rows,
    };
}

/** Disposal of a terminal: its addons are disposed with it, so a sentinel addon tells. */
interface Life {
    disposed: boolean;
    onDispose: Set<() => void>;
}
const lives = new WeakMap<Terminal, Life>();

/**
 * Disposed: the sentinel addon saw it, or (disposed before the sentinel was loaded, which xterm's public API cannot
 * tell from a detached terminal) xterm's own flag says so.
 */
const gone = (terminal: Terminal, life: Life) =>
    life.disposed ||
    (life.disposed =
        (
            terminal as unknown as {
                _core?: { _store?: { _isDisposed?: boolean } };
            }
        )._core?._store?._isDisposed === true);

function lifeOf(terminal: Terminal): Life {
    let life = lives.get(terminal);
    if (!life) {
        const l: Life = (life = { disposed: false, onDispose: new Set() });
        lives.set(terminal, l);
        try {
            terminal.loadAddon({
                activate: () => undefined,
                dispose: () => {
                    l.disposed = true;
                    l.onDispose.forEach((f) => f());
                },
            });
        } catch {
            // xterm warns about an addon loaded into a disposed terminal and does not throw: the flag is a last resort
            l.disposed = true;
        }
    }
    return life;
}

/** Writes and resolves when it is written, or when the terminal is disposed first (its callback may never come). */
const put = (terminal: Terminal, text: string) =>
    new Promise<void>((resolve) => {
        const life = lifeOf(terminal);
        if (gone(terminal, life)) {
            return resolve();
        }
        life.onDispose.add(resolve);
        try {
            terminal.write(text, () => {
                life.onDispose.delete(resolve);
                resolve();
            });
        } catch {
            life.onDispose.delete(resolve);
            resolve();
        }
    });

/** The command that asked for the image has ended: nothing is drawn, not even the fallback text. */
const dropped = (options?: CliImageOptions) => !!(options as { drop?: () => boolean } | undefined)?.drop?.();

/** Draws an image at the cursor; the text `[image: alt]` when it cannot be drawn. Never rejects. */
export async function writeImage(
    terminal: Terminal,
    source: Blob | HTMLCanvasElement | string,
    options?: CliImageOptions,
): Promise<void> {
    const life = lifeOf(terminal);
    try {
        const image = await loadImage(source);
        if (gone(terminal, life) || dropped(options)) {
            return;
        }
        const metrics = metricsOf(terminal);
        await addonFor(terminal);
        if (gone(terminal, life) || dropped(options)) {
            return;
        }
        await put(
            terminal,
            inlineImageSequence(
                image.bytes,
                imageCells(image, metrics, options),
            ),
        );
    } catch {
        if (!gone(terminal, life) && !dropped(options)) {
            await put(terminal, `${fallback(options)}\r\n`);
        }
    }
}
