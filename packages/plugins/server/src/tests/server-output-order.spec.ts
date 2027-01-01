import { CliServerOutput } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { executeOnServer, CliServerProxyProcessor } from '../lib/cli-server-proxy-processor';

/** A context whose view draws after a short delay, as a real view does while its renderer loads: order is then a property of the sink. */
function fakeContext(signal?: AbortSignal, gate: Promise<void> = Promise.resolve()) {
    const screen: string[] = [];
    const plain = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '');
    const cell = (c: any): string => (c === null || c === undefined ? '' : typeof c === 'object' ? c.text : String(c));
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    const writer: any = {
        write: () => undefined,
        writeln: (text = '') => screen.push(plain(text)),
        writeSuccess: (t: string) => screen.push(t),
        writeError: (t: string) => screen.push(`error ${t}`),
        writeInfo: (t: string) => screen.push(t),
        writeWarning: (t: string) => screen.push(t),
        writeList: () => undefined,
        writeJson: () => undefined,
        wrapInColor: (t: string) => t,
    };
    const view: any = {
        ready: () => gate,
        table: async (columns: any[], rows: any[][]) => {
            await wait();
            screen.push(`TABLE ${columns.map(cell).join(' | ')}`);
            for (const row of rows) screen.push(`ROW ${row.map(cell).join(' | ')}`);
        },
        keyValue: async (entries: [string, string][]) => {
            await wait();
            for (const [k, v] of entries) screen.push(`KV ${k}=${v}`);
        },
    };
    const context: any = {
        writer,
        view,
        signal,
        terminal: { cols: 100, rows: 40 },
        translator: { t: (_k: string, fallback: string) => fallback, getLocale: () => 'en' },
        options: {},
        interactive: false,
        notifier: { info: () => undefined },
        process: { exit: () => undefined },
        services: { get: () => undefined },
        spinner: { show: () => undefined, hide: () => undefined },
    };
    return { context, screen };
}

function connection(outputs: CliServerOutput[], streaming: boolean, between?: () => void): any {
    return {
        connected: true,
        capabilities: { streaming },
        config: {},
        executeStream: async (_cmd: any, onOutput: (o: CliServerOutput) => void) => {
            for (const o of outputs) {
                onOutput(o);
                between?.();
            }
            return { exitCode: 0 };
        },
        execute: async () => ({ exitCode: 0, outputs }),
    };
}

const run = (outputs: CliServerOutput[], context: any, streaming: boolean, between?: () => void) =>
    executeOnServer(connection(outputs, streaming, between), 'node', { command: 'x' }, { command: 'x', args: {} } as any, context);

describe('server response blocks keep the order the server sent them', () => {
    const blocks: CliServerOutput[] = [
        { type: 'table', headers: ['A'], rows: [['1']] },
        { type: 'text', value: 'between' },
        { type: 'key-value', entries: [{ key: 'k', value: 'v' }] },
        { type: 'text', value: 'last' },
    ];

    for (const streaming of [true, false]) {
        it(`table, text, key/value, text print in that order (${streaming ? 'streaming' : 'one response'})`, async () => {
            const { context, screen } = fakeContext();
            await run(blocks, context, streaming);
            expect(screen).toEqual(['TABLE A', 'ROW 1', 'between', 'KV k=v', 'last']);
        });

        it(`legacy and v2 blocks mixed keep their order (${streaming ? 'streaming' : 'one response'})`, async () => {
            const mixed: CliServerOutput[] = [
                { type: 'table', headers: ['A'], rows: [['1']] },
                { type: 'heading', text: 'Middle' } as any,
                { type: 'table', headers: ['B'], rows: [['2']] },
                { type: 'text', value: 'end' },
            ];
            const { context, screen } = fakeContext();
            await run(mixed, context, streaming);
            const at = (text: string) => screen.findIndex((l) => l.includes(text));
            expect(at('TABLE A')).toBeGreaterThanOrEqual(0);
            expect(at('TABLE A')).toBeLessThan(at('Middle'));
            expect(at('Middle')).toBeLessThan(at('TABLE B'));
            expect(at('TABLE B')).toBeLessThan(screen.indexOf('end'));
        });
    }

    it('writes nothing after the command was aborted', async () => {
        const controller = new AbortController();
        const { context, screen } = fakeContext(controller.signal);
        // the first block is on its way when Ctrl+C comes; the blocks after it are never drawn
        await run(blocks, context, true, () => controller.abort());
        const after = screen.length;
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(screen.length).toBe(after);
        expect(screen).not.toContain('last');
        expect(screen).not.toContain('KV k=v');
    });

    it('a legacy block still waiting for the view when Ctrl+C comes draws nothing', async () => {
        const controller = new AbortController();
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        const { context, screen } = fakeContext(controller.signal, gate);
        const running = run([blocks[0]], context, false);
        await new Promise((resolve) => setTimeout(resolve, 10));
        controller.abort();
        await running;
        open();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(screen).toEqual([]);
    });

    it('a table piped to another command arrives as plain text', async () => {
        const harness = new CliTestHarness();
        const table: CliServerOutput = { type: 'table', headers: ['Name', 'Size'], rows: [['a.txt', '10']] };
        const conn: any = {
            connected: true,
            capabilities: { streaming: false },
            config: {},
            commands: [{ command: 'things', description: 'x' }],
            execute: async () => ({ exitCode: 0, outputs: [table] }),
        };
        harness.registerProcessor(new CliServerProxyProcessor(conn, { command: 'things', description: 'x' }, 'node'));
        let received = '';
        harness.registerProcessor({
            command: 'take',
            description: 'records its input',
            processCommand: async (cmd: any) => {
                received = String(cmd.data ?? '');
            },
        } as any);
        await harness.execute('node:things | take');
        expect(received).toContain('a.txt');
        expect(received).not.toMatch(/\x1b/);
    });
});
