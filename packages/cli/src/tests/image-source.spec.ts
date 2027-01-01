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
});
