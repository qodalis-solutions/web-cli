import { CliTodoCommandProcessor } from '../lib/processors/cli-todo-command-processor';
import { installApi, serverMode, setup } from './helpers';

/**
 * Local mode as it was before the server mode: the options of the server mode are only read there, so a word that looks like one stays part
 * of the text. These pin the old behaviour.
 */
describe('local mode keeps its old behaviour', () => {
    const texts = (s: ReturnType<typeof setup>) => s.processor.getTodos().map((t) => t.text);

    for (const [line, saved] of [
        ['todo add Call mom -a lot', 'Call mom lot'],
        ['todo add Meet -p friends today', 'Meet friends today'],
        ['todo add Buy -l milk', 'Buy milk'],
        ['todo add Fix the --status page', 'Fix the page'],
        ['todo add Fix --project alpha now', 'Fix alpha now'],
        ['todo add Do --assignee bob it', 'Do bob it'],
        ['todo add Do --label x it', 'Do x it'],
        ['todo add Do --priority high it', 'Do high it'],
        ['todo add Do --description long it', 'Do long it'],
        ['todo add Do --parent X-1 it', 'Do X-1 it'],
    ]) {
        it(`${line} saves "${saved}"`, async () => {
            const calls = installApi({});
            const s = setup();
            const r = await s.harness.execute(line);
            expect(r.exitCode).toBe(0);
            expect(texts(s)).toEqual([saved]);
            expect(calls.length).toBe(0);
        });
    }

    it('edit keeps the words after -l, -a and -p in the new text', async () => {
        const s = setup();
        await s.harness.execute('todo add first');
        const r = await s.harness.execute('todo edit 1 Buy -l milk');
        expect(r.exitCode).toBe(0);
        expect(texts(s)).toEqual(['Buy milk']);
        await s.harness.execute('todo edit 1 Call -a mom');
        expect(texts(s)).toEqual(['Call mom']);
    });

    it('declares only the options it had before', () => {
        const p = new CliTodoCommandProcessor();
        const names = (cmd: string) => p.processors!.find((x) => x.command === cmd)!.parameters!.map((x) => x.name);
        expect(names('ls')).toEqual(['pending', 'completed', 'overdue']);
        expect(names('add')).toEqual(['due']);
        expect(names('edit')).toEqual(['due']);
        expect(names('rm')).toEqual(['all']);
        expect(p.processors!.find((x) => x.command === 'done')!.parameters).toBeUndefined();
        expect(p.processors!.find((x) => x.command === 'toggle')!.parameters).toBeUndefined();
    });

    it('todo ls --project X is refused as before (Command not found, exit -1), not listed', async () => {
        const s = setup();
        await s.harness.execute('todo add one');
        const r = await s.harness.execute('todo ls --project X');
        expect(r.exitCode).toBe(-1);
        expect(r.stderr.join('\n')).toContain('Command not found: todo ls X');
        expect(r.output).not.toContain('one');
        const flag = await s.harness.execute('todo ls --json');
        expect(flag.exitCode).toBe(0);
    });

    it('the local commands print what they printed and exit 0, with no request', async () => {
        const calls = installApi({});
        const s = setup();
        const add = await s.harness.execute('todo add buy milk');
        expect(add.output).toContain('Added: "buy milk"');
        const ls = await s.harness.execute('todo ls');
        expect(ls.output).toContain('Todos (0/1 done)');
        expect(ls.output).toContain('#1 - buy milk');
        const done = await s.harness.execute('todo done 1');
        expect(done.output).toContain('Done: "buy milk"');
        const toggle = await s.harness.execute('todo toggle 1');
        expect(toggle.output).toContain('Task #1 marked as reopened.');
        const edit = await s.harness.execute('todo edit 1 other --due tomorrow');
        expect(edit.output).toContain('Updated task #1.');
        const rm = await s.harness.execute('todo rm 1');
        expect(rm.output).toContain('Removed: "other"');
        for (const r of [add, ls, done, toggle, edit, rm]) expect(r.exitCode).toBe(0);
        expect(calls.length).toBe(0);
    });
});

describe('a host that registers only CliTodoCommandProcessor', () => {
    it('gets the local plugin only: a stored server mode is ignored and no request is sent', async () => {
        const calls = installApi({});
        const { CliTestHarness } = await import('@qodalis/cli-testing');
        localStorage.clear();
        const harness = new CliTestHarness();
        const processor = new CliTodoCommandProcessor();
        harness.registerProcessors([processor]);
        (harness as any).stateStoreManager.getProcessorStateStore(processor).updateState({ mode: 'server', server: 'main' });
        harness.registerService('cli-server-manager', { connections: new Map([['main', { connected: true, config: { name: 'main', url: 'https://main.test' } }]]) });
        const add = await harness.execute('todo add hello');
        expect(add.output).toContain('Added: "hello"');
        const ls = await harness.execute('todo ls');
        expect(ls.output).toContain('hello');
        expect(calls.length).toBe(0);
        const lines: string[] = [];
        processor.writeDescription({ writer: { writeln: (t = '') => void lines.push(t), wrapInColor: (t: string) => t }, translator: { t: (_k: string, d: string) => d }, state: { getState: () => ({ mode: 'server' }) } } as any);
        expect(lines.join('\n')).not.toContain('todo use');
        expect(lines.join('\n')).not.toContain('todo push');
    });

    it('with the extension, the same stored mode routes to the server', async () => {
        const calls = installApi({ 'GET /tasks': { items: [], total: 0 } });
        const s = setup();
        await serverMode(s);
        await s.harness.execute('todo ls');
        expect(calls.length).toBe(1);
    });
});

describe('the aliases of the server commands', () => {
    it('delete and get work in server mode only', async () => {
        const calls = installApi({
            'GET /tasks/DEMO-1': { ref: 'DEMO-1', projectKey: 'DEMO', title: 't', status: { id: 's', name: 'To do', category: 'todo' }, priority: 'none', assignees: [], labels: [], version: 2, subtaskCount: 0, createdAt: '', updatedAt: '' },
            'GET /tasks/DEMO-1/comments': { items: [], total: 0 },
            'DELETE /tasks/DEMO-1': { status: 204 },
        });
        const s = setup();
        const local = await s.harness.execute('todo delete DEMO-1 --yes');
        expect(local.exitCode).toBe(1);
        expect(local.stderr.join('\n')).toContain('todo use server');
        expect((await s.harness.execute('todo get DEMO-1')).exitCode).toBe(1);
        expect(calls.length).toBe(0);
        expect((s.processor.processors!.find((p) => p.command === 'rm')!.aliases)).toEqual(['remove']);
        await serverMode(s);
        const got = await s.harness.execute('todo get DEMO-1');
        expect(got.exitCode).toBe(0);
        const deleted = await s.harness.execute('todo delete DEMO-1 --yes');
        expect(deleted.output).toContain('DEMO-1 is deleted.');
    });
});

describe('help per mode', () => {
    const lines = (processor: CliTodoCommandProcessor, state: any): string => {
        const out: string[] = [];
        processor.writeDescription({ writer: { writeln: (t = '') => void out.push(t), wrapInColor: (t: string) => t }, translator: { t: (_k: string, d: string) => d }, state: { getState: () => state } } as any);
        return out.join('\n');
    };

    it('local help lists the local due words and the way to server mode; server help lists the server options and due words', () => {
        const s = setup();
        const local = lines(s.processor, { mode: 'local' });
        expect(local).toContain('next week, next month');
        expect(local).toContain('todo use');
        const server = lines(s.processor, { mode: 'server', server: 'main' });
        expect(server).toContain('--project KEY');
        expect(server).toContain('+3d');
        expect(server).not.toContain('next week');
        expect(server).not.toContain('next month');
    });
});
