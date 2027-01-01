import { ICliExecutionContext, ICliTerminalWriter } from '@qodalis/cli-core';
import { Subject } from 'rxjs';
import { CliCommandExecutionContext } from '../lib/context/cli-command-execution-context';
import { createRunScope } from '../lib/executor/cli-run-scope';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { viewChunks, viewFor } from '../lib/view/cli-output-view';

const realRenderer = viewChunks.renderer;

/** A writer that records what reaches it, in order. */
function recordingWriter() {
    const lines: string[] = [];
    const tables: { headers: string[]; rows: string[][] }[] = [];
    const writer = {
        writeln: (t = '') => lines.push(t),
        write: (t: string) => lines.push(t),
        writeError: (t: string) => lines.push(t),
        writeTable: (headers: string[], rows: string[][]) => tables.push({ headers, rows }),
        writeKeyValue: () => {},
        writeList: () => {},
    } as unknown as ICliTerminalWriter;
    return { writer, lines, tables };
}

/** Stands in for the engine's root context: the getter is the one of the real classes. */
class FakeRoot {
    terminal = { cols: 40 };
    translator = { t: (_k: string, f: string) => f };
    onAbort = new Subject<void>();
    process: any;
    executor: any = {};
    constructor(public writer: ICliTerminalWriter) {}
    get view() {
        return viewFor(this as unknown as ICliExecutionContext);
    }
}

describe('context.view wiring', () => {
    afterEach(() => {
        viewChunks.renderer = realRenderer;
    });

    it('writes the lines before its promise resolves, in order with the command\'s own lines', async () => {
        const { writer, lines } = recordingWriter();
        const context = new FakeRoot(writer);
        writer.writeln('before');
        await context.view.table(['A'], [['1']]);
        writer.writeln('after');
        expect(lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''))).toEqual(['before', 'A', '─', '1', 'after']);
    });

    it('falls back to the writer\'s own methods when the chunk cannot load, and tries again later', async () => {
        const { writer, tables, lines } = recordingWriter();
        const context = new FakeRoot(writer);
        viewChunks.renderer = () => Promise.reject(new Error('offline'));
        await context.view.table(['A'], [['1']]);
        expect(tables).toEqual([{ headers: ['A'], rows: [['1']] }]);
        expect(context.view.badge('success', 'ok')).toBe('ok');
        expect(context.view.badge('error')).toBe('error');

        viewChunks.renderer = realRenderer;
        await context.view.table(['A'], [['1']]);
        expect(tables.length).toBe(1);
        expect(lines.length).toBe(3);
    });

    it('a replaced renderer gets a fresh load, not the cached one', async () => {
        const { writer, lines } = recordingWriter();
        const context = new FakeRoot(writer);
        await context.view.ready();
        let calls = 0;
        viewChunks.renderer = () => {
            calls++;
            return realRenderer();
        };
        await context.view.table(['A'], [['1']]);
        expect(calls).toBe(1);
        expect(lines.length).toBe(3);
    });

    it('draws no colour, no truncation and no folding in a captured run', async () => {
        const { writer, lines } = recordingWriter();
        const parent = new FakeRoot(writer) as unknown as ICliExecutionContext;
        const scope = createRunScope(parent, { capture: true });
        const long = 'word '.repeat(30).trim();
        await scope.context.view.table(['A', { header: 'B', truncate: 'end' }], [['1', long]]);
        const captured = scope.capture!.getCapturedText();
        scope.dispose();
        expect(captured).toContain('A');
        expect(captured).toContain('1');
        expect(captured).toContain(long);
        expect(captured).not.toContain('\x1b');
        expect(captured).not.toContain('…');
        expect(lines).toEqual([]);
    });

    it('is one object per context, and a run scope has its own reading its own writer', async () => {
        const { writer, lines } = recordingWriter();
        const root = new FakeRoot(writer) as unknown as ICliExecutionContext;
        expect(root.view).toBe(root.view);
        const scope = createRunScope(root, { capture: true });
        expect(scope.context.view).not.toBe(root.view);
        await root.view.section('root');
        await scope.context.view.section('scope');
        expect(lines.join('\n')).toContain('root');
        expect(lines.join('\n')).not.toContain('scope');
        expect(scope.capture!.getCapturedText()).toContain('scope');
        scope.dispose();
    });

    it('CliCommandExecutionContext has a view of its own, reading its own writer', () => {
        const { writer } = recordingWriter();
        const root = new FakeRoot(writer) as any;
        root.services = { getRequired: (t: unknown) => (t === CliStateStoreManager_TOKEN ? { getProcessorStateStore: () => ({}) } : undefined) };
        const command = new CliCommandExecutionContext(root, { command: 'x', description: 'x', processCommand: async () => {} });
        expect(command.view).toBe(command.view);
        expect(command.view).not.toBe(root.view);
    });

    it('every method writes before it resolves', async () => {
        const { writer, lines } = recordingWriter();
        const context = new FakeRoot(writer);
        const calls: [string, () => Promise<void>][] = [
            ['keyValue', () => context.view.keyValue([['K', 'v']])],
            ['tree', () => context.view.tree([{ label: 'n' }])],
            ['list', () => context.view.list(['i'])],
            ['section', () => context.view.section('S')],
            ['error', () => context.view.error('E', { hint: 'H' })],
            ['hint', () => context.view.hint('h')],
        ];
        for (const [name, call] of calls) {
            const before = lines.length;
            await call();
            expect(lines.length).withContext(name).toBeGreaterThan(before);
        }
    });

    it('keyValue and error fall back to the writer when the chunk fails', async () => {
        const calls: string[][] = [];
        const { writer, lines } = recordingWriter();
        const errors: string[] = [];
        (writer as any).writeError = (t: string) => errors.push(t);
        (writer as any).writeKeyValue = (pairs: string[][]) => calls.push(...pairs);
        const context = new FakeRoot(writer);
        viewChunks.renderer = () => Promise.reject(new Error('offline'));
        await context.view.keyValue({ A: 'b' });
        expect(calls).toEqual([['A', 'b']]);
        await context.view.error('bad', { detail: 'why', hint: 'try' });
        expect(lines).toEqual([]);
        expect(errors).toEqual(['bad\nwhy\ntry']);
    });

    it('ready() loads the renderer, after which badge() draws', async () => {
        const { writer } = recordingWriter();
        const context = new FakeRoot(writer);
        await context.view.ready();
        expect(context.view.badge('running')).toContain('◐');
        expect(context.view.badge('running', 'busy').replace(/\x1b\[[0-9;]*m/g, '')).toBe('◐ busy');
    });
});
