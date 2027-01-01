import { ICliExecutionContext } from '../lib/interfaces';
import { writeHint } from '../lib/utils/help-format';

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

function fake(cols: number) {
    const lines: string[] = [];
    const context = {
        terminal: { cols },
        translator: {
            t: (_k: string, fallback: string, params: Record<string, string> = {}) =>
                fallback.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? ''),
        },
        writer: {
            writeln: (t = '') => lines.push(t),
            writeInfo: (t: string) => lines.push(`INFO ${t}`),
            wrapInColor: (t: string, c: string) => `${c}${t}\x1b[0m`,
        },
    } as unknown as ICliExecutionContext;
    return { context, lines };
}

describe('writeHint', () => {
    it('writes one `→` line with a dim arrow and a cyan command, no emoji and no info prefix', () => {
        const { context, lines } = fake(80);
        writeHint(context, 'server status', 'to check them');
        expect(lines.length).toBe(1);
        expect(lines[0]).toBe('\x1b[2m→\x1b[0m Use \x1b[36mserver status\x1b[0m to check them');
        expect(lines[0]).not.toMatch(/💡|ℹ|INFO/);
    });

    it('wraps on a narrow terminal with continuation lines two cells in', () => {
        const { context, lines } = fake(30);
        writeHint(context, 'server status', 'to see why a server is unreachable and more');
        expect(lines.length).toBeGreaterThan(1);
        expect(strip(lines[0]).startsWith('→ Use server status')).toBeTrue();
        for (const rest of lines.slice(1)) expect(strip(rest).startsWith('  ')).toBeTrue();
        for (const l of lines) expect(strip(l).length).toBeLessThanOrEqual(29);
    });
});
