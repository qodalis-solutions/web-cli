/** iTerm's inline image sequence for PNG (or other image) bytes, `cells` wide and tall, and a line break after it. */
export function inlineImageSequence(
    png: Uint8Array,
    cells: { cols: number; rows: number },
): string {
    let binary = '';
    // Pieces: one `fromCharCode` call with millions of arguments overflows the stack
    for (let i = 0; i < png.length; i += 0x8000) {
        binary += String.fromCharCode(...png.subarray(i, i + 0x8000));
    }
    return (
        `\u001B]1337;File=inline=1;size=${png.length};width=${cells.cols};` +
        `height=${cells.rows};preserveAspectRatio=0:${btoa(binary)}\u0007\r\n`
    );
}
