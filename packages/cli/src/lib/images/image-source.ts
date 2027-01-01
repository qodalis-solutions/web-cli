/** The most image data a call accepts, and the most a re-encoded image may have. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** The addon drops an image of 16,777,216 pixels or more: stay under it. */
const MAX_PIXELS = 16_000_000;
/** A header that claims more than this is refused before anything is decoded. */
const REFUSE_PIXELS = 100_000_000;
const MAX_SIDE = 4096;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const SCHEMES = /^(?:data|blob|https?):/i;

export interface LoadedImage {
    bytes: Uint8Array;
    width: number;
    height: number;
}

interface Header {
    width: number;
    height: number;
}

/** Width and height from the header of a PNG, GIF or JPEG (the formats the addon draws); undefined for anything else. */
function readHeader(b: Uint8Array): Header | undefined {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const at = (i: number) => (i < b.length ? b[i] : -1);
    if (b.length > 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
        return { width: v.getUint32(16), height: v.getUint32(20) };
    }
    if (b.length > 10 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) {
        return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    }
    if (at(0) === 0xff && at(1) === 0xd8) {
        // Walk the segments to the first start-of-frame marker
        for (let i = 2; i + 9 < b.length; ) {
            if (at(i) !== 0xff) {
                i++;
                continue;
            }
            const marker = at(i + 1);
            if (marker === 0xff) {
                i++;
            } else if (
                marker >= 0xc0 &&
                marker <= 0xcf &&
                marker !== 0xc4 &&
                marker !== 0xc8 &&
                marker !== 0xcc
            ) {
                return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
            } else {
                i += 2 + v.getUint16(i + 2);
            }
        }
    }
    return undefined;
}

async function fromBlob(blob: Blob): Promise<LoadedImage> {
    if (!blob.type.startsWith('image/')) {
        throw new Error('not an image');
    }
    if (blob.size > MAX_IMAGE_BYTES) {
        throw new Error('image too large');
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const header = readHeader(bytes);
    if (header && header.width * header.height > REFUSE_PIXELS) {
        throw new Error('image has too many pixels');
    }
    if (header && header.width * header.height < MAX_PIXELS) {
        return { bytes, ...header };
    }
    // Another format, or too many pixels: draw it (scaled) and encode it as PNG
    const bitmap = await createImageBitmap(blob);
    try {
        const { width, height } = bitmap;
        if (width * height > REFUSE_PIXELS) {
            throw new Error('image has too many pixels');
        }
        const scale = Math.min(
            1,
            Math.sqrt((MAX_PIXELS - 1) / (width * height)),
            MAX_SIDE / Math.max(width, height),
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(width * scale));
        canvas.height = Math.max(1, Math.floor(height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return fromCanvas(canvas);
    } finally {
        bitmap.close();
    }
}

async function fromCanvas(canvas: HTMLCanvasElement): Promise<LoadedImage> {
    const png = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
    );
    if (!png) {
        // A tainted or empty canvas
        throw new Error('canvas has no image');
    }
    if (png.size > MAX_IMAGE_BYTES) {
        throw new Error('image too large');
    }
    return {
        bytes: new Uint8Array(await png.arrayBuffer()),
        width: canvas.width,
        height: canvas.height,
    };
}

/** The body of a URL, refused past the byte limit (its declared length, or what has arrived); times out. */
async function download(url: string): Promise<Blob> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            credentials: 'omit',
            signal: abort.signal,
        });
        if (!response.ok) {
            void response.body?.cancel();
            throw new Error(`image request failed (${response.status})`);
        }
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim();
        if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
            void response.body?.cancel();
            throw new Error('image too large');
        }
        const reader = response.body?.getReader();
        if (!reader) {
            return new Blob([await response.arrayBuffer()], { type });
        }
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            total += value.length;
            if (total > MAX_IMAGE_BYTES) {
                await reader.cancel();
                throw new Error('image too large');
            }
            chunks.push(value);
        }
        return new Blob(chunks as BlobPart[], { type });
    } finally {
        clearTimeout(timer);
    }
}

/** The bytes (PNG, JPEG or GIF) and natural size of a source, ready for the addon; rejects for anything else. */
export async function loadImage(
    source: Blob | HTMLCanvasElement | string,
): Promise<LoadedImage> {
    if (typeof source === 'string') {
        const url = source.trim();
        if (!SCHEMES.test(url)) {
            throw new Error('unsupported image address');
        }
        return fromBlob(await download(url));
    }
    if (source instanceof Blob) {
        return fromBlob(source);
    }
    return fromCanvas(source);
}
