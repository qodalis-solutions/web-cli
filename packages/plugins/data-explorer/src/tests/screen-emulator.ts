/**
 * A small terminal screen: enough of xterm to check where the cursor and the text end up. It understands text
 * (wide characters take two cells, a line that fills the row wraps on the next character), CR, LF, and the CSI
 * sequences the console uses: cursor up/down/forward/back, erase below (J), erase to end of line (K), clear (2J), home (H).
 */
export class Screen {
    private grid: string[][] = [[]];
    row = 0;
    col = 0;
    private pending = false;

    constructor(public cols = 80) {}

    private ensure(row: number): void {
        while (this.grid.length <= row) this.grid.push([]);
    }

    private width(ch: string): number {
        const cp = ch.codePointAt(0)!;
        if (cp >= 0x300 && cp <= 0x36f) return 0;
        if (
            (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
            (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
            (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f900 && cp <= 0x1f9ff) ||
            (cp >= 0x20000 && cp <= 0x3fffd)
        ) return 2;
        return 1;
    }

    feed(text: string): void {
        const chars = Array.from(text);
        for (let i = 0; i < chars.length; i++) {
            const ch = chars[i];
            if (ch === '\x1b' && chars[i + 1] === '[') {
                let j = i + 2;
                let params = '';
                while (j < chars.length && /[0-9;?]/.test(chars[j])) params += chars[j++];
                this.csi(params, chars[j]);
                i = j;
            } else if (ch === '\r') {
                this.col = 0;
                this.pending = false;
            } else if (ch === '\n') {
                this.row++;
                this.ensure(this.row);
            } else if (ch >= ' ') {
                const w = this.width(ch);
                if (w === 0) continue;
                if (this.pending || this.col + w > this.cols) {
                    this.row++;
                    this.col = 0;
                    this.pending = false;
                    this.ensure(this.row);
                }
                this.ensure(this.row);
                this.grid[this.row][this.col] = ch;
                if (w === 2) this.grid[this.row][this.col + 1] = '';
                this.col += w;
                if (this.col >= this.cols) {
                    this.col = this.cols - 1;
                    this.pending = true;
                }
            }
        }
    }

    private csi(params: string, final: string): void {
        const n = parseInt(params, 10) || 1;
        this.pending = false;
        switch (final) {
            case 'A': this.row = Math.max(0, this.row - n); break;
            case 'B': this.row += n; this.ensure(this.row); break;
            case 'C': this.col = Math.min(this.cols - 1, this.col + n); break;
            case 'D': this.col = Math.max(0, this.col - n); break;
            case 'J':
                if (params === '2') {
                    this.grid = [[]];
                } else {
                    this.grid[this.row].length = Math.min(this.grid[this.row].length, this.col);
                    this.grid.length = this.row + 1;
                }
                break;
            case 'K': this.grid[this.row].length = Math.min(this.grid[this.row].length, this.col); break;
            case 'H': this.row = 0; this.col = 0; break;
            default: break;
        }
    }

    /** The rows as text (trailing blanks cut), without the empty rows at the end */
    lines(): string[] {
        const rows = this.grid.map((cells) => Array.from({ length: cells.length }, (_, i) => cells[i] ?? ' ').join('').replace(/\s+$/, ''));
        while (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();
        return rows;
    }
}
