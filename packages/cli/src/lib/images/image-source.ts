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
    /** The addon draws this format as it is (PNG, GIF, JPEG); a WebP header only tells its size. */
    drawn: boolean;
}

const sized = (width: number, height: number, drawn: boolean): Header | undefined =>
    width > 0 && height > 0 ? { width, height, drawn } : undefined;

/**
 * The orientation (1-8) of a JPEG's Exif block (0 for a segment that is not one, or has none): `start` is the first byte after the segment's length, `end` its end.
 * Browsers turn the picture by it when they decode it, and so does the addon.
 */
function exifOrientation(b: Uint8Array, start: number, end: number): number {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    end = Math.min(end, b.length);
    // "Exif\0\0", then a TIFF header
    if (end - start < 22 || v.getUint32(start) !== 0x45786966 || v.getUint16(start + 4) !== 0) {
        return 0;
    }
    const tiff = start + 6;
    const little = v.getUint16(tiff) === 0x4949;
    const ifd = tiff + v.getUint32(tiff + 4, little);
    if (ifd + 2 > end) {
        return 1;
    }
    const count = v.getUint16(ifd, little);
    for (let n = 0; n < count && ifd + 2 + n * 12 + 12 <= end; n++) {
        const entry = ifd + 2 + n * 12;
        if (v.getUint16(entry, little) === 0x0112) {
            return v.getUint16(entry + 8, little);
        }
    }
    return 1;
}

/**
 * Width and height from the header of a PNG, GIF, JPEG or WebP (a JPEG's are the ones it is drawn with: turned by its
 * Exif orientation); undefined for anything else, and for a header with a side of 0. Other formats (AVIF, BMP, ...) are
 * decoded and then checked: the 4 MiB byte limit and the browser's own limits apply to them.
 */
function readHeader(b: Uint8Array): Header | undefined {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const at = (i: number) => (i < b.length ? b[i] : -1);
    if (b.length > 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
        return sized(v.getUint32(16), v.getUint32(20), true);
    }
    if (b.length > 10 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) {
        return sized(v.getUint16(6, true), v.getUint16(8, true), true);
    }
    if (b.length > 30 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
        const kind = v.getUint32(12);
        if (kind === 0x56503820 && at(23) === 0x9d && at(24) === 0x01 && at(25) === 0x2a) {
            // VP8 (lossy): 14 bits each
            return sized(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff, false);
        }
        if (kind === 0x5650384c && at(20) === 0x2f) {
            // VP8L (lossless): 14 bits each, minus one
            const bits = v.getUint32(21, true);
            return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, false);
        }
        if (kind === 0x56503858) {
            // VP8X (extended): 24 bits each, minus one
            return sized(
                (at(24) | (at(25) << 8) | (at(26) << 16)) + 1,
                (at(27) | (at(28) << 8) | (at(29) << 16)) + 1,
                false,
            );
        }
        return undefined;
    }
    if (at(0) === 0xff && at(1) === 0xd8) {
        let orientation = 0;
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
                const w = v.getUint16(i + 7);
                const h = v.getUint16(i + 5);
                return orientation >= 5 && orientation <= 8 ? sized(h, w, true) : sized(w, h, true);
            } else {
                const length = v.getUint16(i + 2);
                if (marker === 0xe1) {
                    // The first Exif block counts; an XMP block after it is not one
                    orientation = orientation || exifOrientation(b, i + 4, i + 2 + length);
                }
                i += 2 + length;
            }
        }
    }
    return undefined;
}

const isJpeg = (b: Uint8Array) => b.length > 1 && b[0] === 0xff && b[1] === 0xd8;

async function fromBlob(blob: Blob): Promise<LoadedImage> {
    const type = blob.type;
    // A type that says it is not an image is refused before anything is read
    if (type && type !== 'application/octet-stream' && !type.startsWith('image/')) {
        throw new Error('not an image');
    }
    if (blob.size > MAX_IMAGE_BYTES) {
        throw new Error('image too large');
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const header = readHeader(bytes);
    // No type at all: the bytes have to say it is an image
    if (!type.startsWith('image/') && !header) {
        throw new Error('not an image');
    }
    if (header && header.width * header.height > REFUSE_PIXELS) {
        throw new Error('image has too many pixels');
    }
    if (
        header?.drawn &&
        header.width * header.height < MAX_PIXELS &&
        Math.max(header.width, header.height) <= MAX_SIDE
    ) {
        return { bytes, width: header.width, height: header.height };
    }
    // Another format, or too many pixels: draw it (scaled) and encode it again (JPEG stays JPEG)
    const bitmap = await createImageBitmap(blob);
    try {
        const { width, height } = bitmap;
        if (width * height > REFUSE_PIXELS) {
            throw new Error('image has too many pixels');
        }
        return await encode(bitmap, width, height, isJpeg(bytes) || type === 'image/jpeg');
    } finally {
        bitmap.close();
    }
}

/**
 * Draws `source` scaled under the addon's pixel and side limits and encodes it. An encoding over the byte limit is
 * tried again at half the scale, up to four times.
 */
async function encode(
    source: CanvasImageSource,
    width: number,
    height: number,
    jpeg: boolean,
): Promise<LoadedImage> {
    let scale = Math.min(
        1,
        Math.sqrt((MAX_PIXELS - 1) / (width * height)),
        MAX_SIDE / Math.max(width, height),
    );
    for (let attempt = 0; ; attempt++) {
        const canvas =
            scale === 1 && source instanceof HTMLCanvasElement
                ? source
                : document.createElement('canvas');
        if (canvas !== source) {
            canvas.width = Math.max(1, Math.floor(width * scale));
            canvas.height = Math.max(1, Math.floor(height * scale));
            canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
        }
        const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, jpeg ? 'image/jpeg' : 'image/png', 0.9),
        );
        if (!blob) {
            // A tainted or empty canvas
            throw new Error('canvas has no image');
        }
        if (blob.size <= MAX_IMAGE_BYTES) {
            return {
                bytes: new Uint8Array(await blob.arrayBuffer()),
                width: canvas.width,
                height: canvas.height,
            };
        }
        if (attempt >= 4) {
            throw new Error('image too large');
        }
        scale /= 2;
    }
}

const fromCanvas = (canvas: HTMLCanvasElement) => encode(canvas, canvas.width, canvas.height, false);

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
