import type { Terminal } from '@xterm/xterm';
import type { ImageAddon } from '@xterm/addon-image';
import type { CliImageOptions } from '@qodalis/cli-core';
import { imageCells, CellMetrics } from './image-size';
import { loadImage } from './image-source';
import { inlineImageSequence } from './inline-image';

// What an image that is not drawn shows (a private copy of the eager `imageFallback`: a shared module would be split
// out of the entry chunk and cost eager bytes)
const fallback = (o?: CliImageOptions) =>
    o?.alt ? `[image: ${o.alt}]` : '[image]';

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

/** A disposed (or detached) terminal: nothing is written to it. */
const gone = (terminal: Terminal) => !terminal.element?.isConnected;

const put = (terminal: Terminal, text: string) =>
    new Promise<void>((resolve) => {
        try {
            terminal.write(text, resolve);
        } catch {
            resolve();
        }
    });

/** Draws an image at the cursor; the text `[image: alt]` when it cannot be drawn. Never rejects. */
export async function writeImage(
    terminal: Terminal,
    source: Blob | HTMLCanvasElement | string,
    options?: CliImageOptions,
): Promise<void> {
    try {
        const image = await loadImage(source);
        if (gone(terminal)) {
            return;
        }
        const metrics = metricsOf(terminal);
        await addonFor(terminal);
        if (gone(terminal)) {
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
        if (!gone(terminal)) {
            await put(terminal, `${fallback(options)}\r\n`);
        }
    }
}
