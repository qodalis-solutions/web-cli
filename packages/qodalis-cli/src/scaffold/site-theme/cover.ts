import * as zlib from 'zlib';

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buffer: Buffer): number {
    let c = 0xffffffff;
    for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
}

export const COVER_WIDTH = 1600;
export const COVER_HEIGHT = 1000;

const hex = (color: string): [number, number, number] => [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];

/**
 * A placeholder cover of the size the Plugin store wants (1600x1000): a two-colour PNG, the theme's primary colour as a
 * band at the top and its background below. Built by hand (palette, 1 bit per pixel) so it needs no dependency and stays a few hundred bytes.
 */
export function placeholderCover(background: string, primary: string): Buffer {
    const rowBytes = Math.ceil(COVER_WIDTH / 8);
    const raw = Buffer.alloc((rowBytes + 1) * COVER_HEIGHT); // filter byte 0 per row, then the bits
    const band = Math.round(COVER_HEIGHT * 0.35);
    for (let y = 0; y < COVER_HEIGHT; y++) {
        const start = y * (rowBytes + 1) + 1;
        if (y < band) raw.fill(0xff, start, start + rowBytes); // palette index 1: the primary colour
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(COVER_WIDTH, 0);
    header.writeUInt32BE(COVER_HEIGHT, 4);
    header[8] = 1; // bit depth
    header[9] = 3; // indexed colour
    const palette = Buffer.from([...hex(background), ...hex(primary)]);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        chunk('PLTE', palette),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}
