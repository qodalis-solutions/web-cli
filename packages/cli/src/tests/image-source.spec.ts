import { loadImage, MAX_IMAGE_BYTES } from '../lib/images/image-source';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const canvas = (w: number, h: number) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.fillRect(0, 0, w, h);
    return c;
};
const toBlob = (c: HTMLCanvasElement) =>
    new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));

describe('loadImage', () => {
    it('turns a canvas into PNG bytes with its size', async () => {
        const img = await loadImage(canvas(4, 2));
        expect(Array.from(img.bytes.slice(0, 8))).toEqual(PNG);
        expect([img.width, img.height]).toEqual([4, 2]);
    });

    it('keeps the bytes of a PNG blob', async () => {
        const blob = await toBlob(canvas(4, 2));
        const img = await loadImage(blob);
        expect(img.bytes.length).toBe(blob.size);
        expect([img.width, img.height]).toEqual([4, 2]);
    });

    it('rejects a blob that is not an image', async () => {
        await expectAsync(loadImage(new Blob(['x'], { type: 'text/plain' }))).toBeRejected();
    });

    it('loads a data URL', async () => {
        const blob = await toBlob(canvas(3, 3));
        const url = await new Promise<string>((r) => {
            const f = new FileReader();
            f.onload = () => r(f.result as string);
            f.readAsDataURL(blob);
        });
        const img = await loadImage(url);
        expect([img.width, img.height]).toEqual([3, 3]);
    });

    it('rejects other schemes', async () => {
        await expectAsync(loadImage('javascript:alert(1)')).toBeRejected();
        await expectAsync(loadImage('file:///etc/passwd')).toBeRejected();
    });

    it('rejects a failing fetch', async () => {
        spyOn(window, 'fetch').and.rejectWith(new TypeError('network'));
        await expectAsync(loadImage('https://example.invalid/x.png')).toBeRejected();
    });

    it('checks the limit before decoding', async () => {
        const decode = spyOn(window, 'createImageBitmap').and.callThrough();
        const big = new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)], { type: 'image/png' });
        await expectAsync(loadImage(big)).toBeRejected();
        expect(decode).not.toHaveBeenCalled();
    });

    describe('formats and sizes (I1)', () => {
        const blobOf = (c: HTMLCanvasElement, type: string) =>
            new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, 0.5));
        const header = (w: number, h: number) => {
            const b = new Uint8Array(33);
            b.set(PNG, 0);
            const v = new DataView(b.buffer);
            v.setUint32(8, 13);
            b.set([0x49, 0x48, 0x44, 0x52], 12);
            v.setUint32(16, w);
            v.setUint32(20, h);
            return new Blob([b], { type: 'image/png' });
        };

        it('re-encodes a WebP to PNG', async () => {
            const webp = await blobOf(canvas(8, 8), 'image/webp');
            expect(webp.type).toBe('image/webp');
            const img = await loadImage(webp);
            expect(Array.from(img.bytes.slice(0, 8))).toEqual(PNG);
            expect([img.width, img.height]).toEqual([8, 8]);
        });

        it('scales a JPEG with too many pixels under the limit (and keeps it a JPEG)', async () => {
            const jpeg = await blobOf(canvas(4200, 4000), 'image/jpeg');
            const img = await loadImage(jpeg);
            expect([img.bytes[0], img.bytes[1]]).toEqual([0xff, 0xd8]);
            expect(img.width * img.height).toBeLessThan(16_000_000);
            expect(Math.max(img.width, img.height)).toBeLessThanOrEqual(4096);
        });

        it('passes a JPEG under the limit through unchanged', async () => {
            const jpeg = await blobOf(canvas(20, 10), 'image/jpeg');
            const img = await loadImage(jpeg);
            expect(img.bytes.length).toBe(jpeg.size);
            expect(img.bytes[0]).toBe(0xff);
        });

        it('refuses a header that claims over 100 million pixels, before decoding', async () => {
            const decode = spyOn(window, 'createImageBitmap').and.callThrough();
            await expectAsync(loadImage(header(30000, 30000))).toBeRejected();
            expect(decode).not.toHaveBeenCalled();
        });

        it('rejects an unsupported blob type', async () => {
            await expectAsync(
                loadImage(new Blob(['x'], { type: 'application/pdf' })),
            ).toBeRejected();
        });
    });

    describe('downloads (I2)', () => {
        const png = async () => toBlob(canvas(4, 4));
        const streamOf = (chunks: Uint8Array[], onCancel?: () => void) =>
            new ReadableStream<Uint8Array>({
                pull(controller) {
                    const next = chunks.shift();
                    if (next) controller.enqueue(next);
                    else controller.close();
                },
                cancel: onCancel,
            });

        it('sends no credentials and loads the image', async () => {
            const blob = await png();
            const fetchSpy = spyOn(window, 'fetch').and.resolveTo(
                new Response(blob, { headers: { 'content-type': 'image/png' } }),
            );
            const img = await loadImage('https://example.com/a.png');
            expect(img.width).toBe(4);
            expect(fetchSpy.calls.mostRecent().args[1]).toEqual(
                jasmine.objectContaining({ credentials: 'omit' }),
            );
        });

        it('cancels a body that grows past the limit', async () => {
            const cancelled = jasmine.createSpy('cancel');
            const chunk = new Uint8Array(1024 * 1024);
            spyOn(window, 'fetch').and.resolveTo(
                new Response(
                    streamOf(Array.from({ length: 10 }, () => chunk), cancelled),
                    { headers: { 'content-type': 'image/png' } },
                ),
            );
            await expectAsync(loadImage('https://example.com/a.png')).toBeRejected();
            expect(cancelled).toHaveBeenCalled();
        });

        it('does not read a body whose Content-Length is over the limit', async () => {
            const pull = jasmine.createSpy('pull');
            const body = new ReadableStream<Uint8Array>({ pull });
            spyOn(window, 'fetch').and.resolveTo(
                new Response(body, {
                    headers: {
                        'content-type': 'image/png',
                        'content-length': String(MAX_IMAGE_BYTES + 1),
                    },
                }),
            );
            await expectAsync(loadImage('https://example.com/a.png')).toBeRejected();
            expect(pull).not.toHaveBeenCalled();
        });

        it('rejects a 404', async () => {
            spyOn(window, 'fetch').and.resolveTo(
                new Response('nope', { status: 404 }),
            );
            await expectAsync(loadImage('https://example.com/a.png')).toBeRejected();
        });
    });

    describe('fix round 2', () => {
        const noisy = (w: number, h: number) => {
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d')!;
            const data = ctx.createImageData(w, h);
            for (let i = 0; i < data.data.length; i++) data.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
            ctx.putImageData(data, 0, 0);
            return c;
        };

        it('scales a canvas with too many pixels (N1)', async () => {
            const img = await loadImage(canvas(5000, 4000));
            expect(img.width * img.height).toBeLessThan(16_777_216);
            expect(Math.max(img.width, img.height)).toBeLessThanOrEqual(4096);
        });

        it('keeps a noisy photo as a picture: JPEG stays JPEG, and retries smaller (N2)', async () => {
            const jpeg = await new Promise<Blob>((r) => noisy(4200, 4000).toBlob((b) => r(b!), 'image/jpeg', 0.02));
            const img = await loadImage(jpeg);
            expect(img.bytes[0]).toBe(0xff);
            expect(img.bytes[1]).toBe(0xd8);
            expect(img.bytes.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
        });

        it('scales a JPEG with a side over 4096 instead of passing it through (R3)', async () => {
            const jpeg = await new Promise<Blob>((r) => canvas(5000, 100).toBlob((b) => r(b!), 'image/jpeg', 0.5));
            const img = await loadImage(jpeg);
            expect(img.width).toBeLessThanOrEqual(4096);
            expect([img.bytes[0], img.bytes[1]]).toEqual([0xff, 0xd8]);
        });

        it('halves the scale of a noisy canvas that encodes over the limit (N2)', async () => {
            const img = await loadImage(noisy(1600, 1600));
            expect(img.bytes.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
            expect(img.width).toBeLessThan(1600);
        });

        it('still rejects when four retries are not enough (N2)', async () => {
            const toBlob = spyOn(HTMLCanvasElement.prototype, 'toBlob').and.callFake((cb: BlobCallback) =>
                cb(new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)])),
            );
            await expectAsync(loadImage(canvas(10, 10))).toBeRejected();
            expect(toBlob).toHaveBeenCalledTimes(5);
        });

        const jpegWith = (orientation: number | undefined, w: number, h: number, xmpAfter = false) => {
            const exif =
                orientation === undefined
                    ? []
                    : [
                          0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
                          0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
                          0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
                          0x00, 0x00, 0x00, 0x00,
                      ];
            const xmp = xmpAfter ? [0xff, 0xe1, 0x00, 0x0c, 0x68, 0x74, 0x74, 0x70, 0x3a, 0x2f, 0x2f, 0x6e, 0x73, 0x2f] : [];
            const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0x01, 0x11, 0x00];
            return new Blob([new Uint8Array([0xff, 0xd8, ...exif, ...xmp, ...sof, 0xff, 0xd9, 0, 0, 0, 0])], { type: 'image/jpeg' });
        };

        it('swaps the size of a JPEG that is turned by its Exif orientation (N3)', async () => {
            for (const o of [5, 6, 7, 8]) {
                const img = await loadImage(jpegWith(o, 40, 20));
                expect([img.width, img.height]).toEqual([20, 40]);
            }
            for (const o of [undefined, 1, 2, 3, 4]) {
                const img = await loadImage(jpegWith(o, 40, 20));
                expect([img.width, img.height]).toEqual([40, 20]);
            }
        });

        it('keeps the Exif orientation when an XMP block follows it (R1)', async () => {
            const img = await loadImage(jpegWith(6, 40, 20, true));
            expect([img.width, img.height]).toEqual([20, 40]);
        });

        it('ignores an orientation outside 1-8 (R2)', async () => {
            const img = await loadImage(jpegWith(9, 40, 20));
            expect([img.width, img.height]).toEqual([40, 20]);
        });

        const webp = (kind: string, w: number, h: number) => {
            const b = new Uint8Array(40);
            const dv = new DataView(b.buffer);
            b.set([0x52, 0x49, 0x46, 0x46], 0);
            b.set([0x57, 0x45, 0x42, 0x50], 8);
            b.set(Array.from(kind).map((c) => c.charCodeAt(0)), 12);
            if (kind === 'VP8X') {
                b.set([(w - 1) & 255, ((w - 1) >> 8) & 255, (w - 1) >> 16, (h - 1) & 255, ((h - 1) >> 8) & 255, (h - 1) >> 16], 24);
            } else if (kind === 'VP8 ') {
                b.set([0x9d, 0x01, 0x2a], 23);
                dv.setUint16(26, w, true);
                dv.setUint16(28, h, true);
            } else {
                b[20] = 0x2f;
                dv.setUint32(21, ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14), true);
            }
            return new Blob([b], { type: 'image/webp' });
        };

        it('refuses a WebP whose header claims too many pixels before decoding (N4)', async () => {
            const decode = spyOn(window, 'createImageBitmap').and.callThrough();
            for (const kind of ['VP8X', 'VP8L']) {
                await expectAsync(loadImage(webp(kind, 16383, 16383))).toBeRejected();
            }
            expect(decode).not.toHaveBeenCalled();
        });

        it('still decodes a WebP with a small header (N4)', async () => {
            const decode = spyOn(window, 'createImageBitmap').and.callFake(() => Promise.reject(new Error('stub')));
            await expectAsync(loadImage(webp('VP8 ', 100, 100))).toBeRejected();
            expect(decode).toHaveBeenCalled();
        });

        it('treats a header with a side of 0 as no header (N5)', async () => {
            const b = new Uint8Array(33);
            b.set(PNG, 0);
            const dv = new DataView(b.buffer);
            dv.setUint32(16, 0);
            dv.setUint32(20, 10);
            const decode = spyOn(window, 'createImageBitmap').and.callFake(() => Promise.reject(new Error('stub')));
            await expectAsync(loadImage(new Blob([b], { type: 'image/png' }))).toBeRejected();
            expect(decode).toHaveBeenCalled();
        });

        it('accepts a blob without a type when the bytes are an image (N6)', async () => {
            const png = await toBlob(canvas(4, 2));
            for (const type of ['', 'application/octet-stream']) {
                const img = await loadImage(new Blob([await png.arrayBuffer()], { type }));
                expect([img.width, img.height]).toEqual([4, 2]);
            }
            await expectAsync(loadImage(new Blob(['hello'], { type: '' }))).toBeRejected();
        });
    });
});

