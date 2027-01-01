/** The most image data a call accepts. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const SCHEMES = /^(?:data|blob|https?):/i;

export interface LoadedImage {
    bytes: Uint8Array;
    width: number;
    height: number;
}

async function fromBlob(blob: Blob): Promise<LoadedImage> {
    if (!TYPES.includes(blob.type)) {
        throw new Error('not an image');
    }
    if (blob.size > MAX_IMAGE_BYTES) {
        throw new Error('image too large');
    }
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    bitmap.close();
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** The PNG (or JPEG, GIF, WebP) bytes and natural size of a source; rejects for anything else. */
export async function loadImage(
    source: Blob | HTMLCanvasElement | string,
): Promise<LoadedImage> {
    if (typeof source === 'string') {
        const url = source.trim();
        if (!SCHEMES.test(url)) {
            throw new Error('unsupported image address');
        }
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`image request failed (${response.status})`);
        }
        return fromBlob(await response.blob());
    }
    if (source instanceof Blob) {
        return fromBlob(source);
    }
    const blob = await new Promise<Blob | null>((resolve) =>
        source.toBlob(resolve, 'image/png'),
    );
    if (!blob) {
        // A tainted or empty canvas
        throw new Error('canvas has no image');
    }
    return fromBlob(blob);
}
