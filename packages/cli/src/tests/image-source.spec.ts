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

        it('scales a JPEG with too many pixels under the limit', async () => {
            const jpeg = await blobOf(canvas(4200, 4000), 'image/jpeg');
            const img = await loadImage(jpeg);
            expect(Array.from(img.bytes.slice(0, 8))).toEqual(PNG);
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
});
