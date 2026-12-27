import { Call, Setup, installApi, page, projectView, serverMode, setup, STATUSES, taskView } from './helpers';
import { parseLine } from '../lib/server/line';

describe('commands called from code (the object form of run)', () => {
    let s: Setup;

    beforeEach(() => {
        s = setup();
    });

    const routes = () => ({
        'GET /projects/ANN/labels': page([{ id: 'l-bug', name: 'Bug' }, { id: 'l-ui', name: 'UI' }]),
        'GET /projects/ANN/statuses': page(STATUSES),
        'GET /projects/ANN': projectView('ANN'),
        'POST /tasks': (c: Call) => taskView('ANN-9', { title: c.body.title }),
        'GET /tasks/ANN-23': taskView('ANN-23', { version: 3 }),
        'DELETE /tasks/ANN-23': { status: 204 },
    });

    describe('server mode', () => {
        beforeEach(async () => serverMode(s));

        it('rm honours the option yes', async () => {
            const calls = installApi(routes());
            const r = await s.harness.run({ command: ['todo', 'rm'], args: ['ANN-23'], options: { yes: true } });
            expect(r.exitCode).toBe(0);
            expect(calls.map((c) => `${c.method} ${c.path}`)).toContain('DELETE /tasks/ANN-23');
        });

        it('add honours project, priority, due, repeated label and assignee', async () => {
            const calls = installApi(routes());
            const r = await s.harness.run({
                command: ['todo', 'add'],
                args: ['x'],
                options: { project: 'ANN', priority: 'high', due: '+3d', label: ['bug', 'ui'], assignee: ['ann', 'bob'] },
            });
            expect(r.exitCode).toBe(0);
            const post = calls.find((c) => c.method === 'POST')!;
            expect(post.body).toEqual(jasmine.objectContaining({ project: 'ANN', title: 'x', priority: 'high', dueAt: '+3d', labels: ['l-bug', 'l-ui'], assignees: ['ann', 'bob'] }));
        });

        it('a single value for a list option is a list of one, and aliases work', async () => {
            const calls = installApi(routes());
            await s.harness.run({ command: ['todo', 'add'], args: ['x'], options: { p: 'ANN', l: 'bug', a: 'ann' } });
            const post = calls.find((c) => c.method === 'POST')!;
            expect(post.body).toEqual(jasmine.objectContaining({ project: 'ANN', labels: ['l-bug'], assignees: ['ann'] }));
        });

        it('keeps a positional that looks like an option and a value that looks like one', async () => {
            const calls = installApi(routes());
            await s.harness.run({ command: ['todo', 'add'], args: ['--fix', 'the', '--thing'], options: { project: 'ANN', due: '-2d' } });
            const post = calls.find((c) => c.method === 'POST')!;
            expect(post.body).toEqual(jasmine.objectContaining({ project: 'ANN', title: '--fix the --thing', dueAt: '-2d' }));
        });

        it('json prints JSON', async () => {
            installApi({ 'GET /tasks/ANN-23': taskView('ANN-23'), 'GET /tasks/ANN-23/comments': page([]) });
            const r = await s.harness.run({ command: ['todo', 'show'], args: ['ANN-23'], options: { json: true } });
            expect(r.exitCode).toBe(0);
            expect(() => JSON.parse((r.output ?? "").trim())).not.toThrow();
        });

        it('an unknown option is an error with exit 1', async () => {
            const calls = installApi(routes());
            const r = await s.harness.run({ command: ['todo', 'add'], args: ['x'], options: { project: 'ANN', bogus: 'y' } });
            expect(r.exitCode).toBe(1);
            expect(r.error?.message ?? '').toContain('unknown option --bogus');
            expect(calls.some((c) => c.method === 'POST')).toBe(false);
        });
    });

    describe('local mode', () => {
        it('add keeps the due option', async () => {
            const r = await s.harness.run({ command: ['todo', 'add'], args: ['x'], options: { due: 'tomorrow' } });
            expect(r.exitCode).toBe(0);
            expect(s.processor.getTodos()[0].dueDate).toBeTruthy();
        });

        it('ls keeps the pending option', async () => {
            await s.harness.execute('todo add alpha');
            await s.harness.execute('todo add beta');
            await s.harness.execute('todo done 1');
            const r = await s.harness.run({ command: ['todo', 'ls'], options: { pending: true } });
            expect(r.output ?? "").toContain("beta");
            expect(r.output ?? "").not.toContain("alpha");
        });
    });
});

describe('short options with a value after an equals sign', () => {
    const spec = { values: ['project'], lists: ['label', 'assignee'], bools: ['yes'], short: { p: 'project', l: 'label', a: 'assignee' } };
    it('reads -p=DEMO, -a=ann and -l=bug like the long forms', () => {
        const parsed = parseLine(['title', '-p=DEMO', '-a=ann', '-l=bug'], spec);
        expect(parsed.positionals).toEqual(['title']);
        expect(parsed.values['project']).toBe('DEMO');
        expect(parsed.lists['assignee']).toEqual(['ann']);
        expect(parsed.lists['label']).toEqual(['bug']);
    });

    it('leaves -x=1 (not a flag of the command) a word', () => {
        expect(parseLine(['-x=1'], spec).positionals).toEqual(['-x=1']);
    });
});

describe('options listed for help and completion', () => {
    const optionNames = async (s: Setup, path: string[]): Promise<string[]> => {
        await s.harness.execute('todo ls'); // initialises the processors (the mode is read from the state)
        const found = s.harness.registry.describe({ command: path.join(' ') });
        return (found[0] as any).parameters.map((p: any) => p.name);
    };

    it('push lists --resend', async () => {
        const s = setup();
        expect(await optionNames(s, ['todo', 'push'])).toContain('resend');
    });

    it('ls, add and edit list the server options only while server mode is on', async () => {
        const s = setup();
        expect(await optionNames(s, ['todo', 'add'])).toEqual(['due']);
        await serverMode(s);
        expect(await optionNames(s, ['todo', 'add'])).toEqual(jasmine.arrayContaining(['project', 'label', 'assignee', 'priority', 'due']));
        expect(await optionNames(s, ['todo', 'ls'])).toEqual(jasmine.arrayContaining(['project', 'q', 'sort', 'pending']));
    });

    it('a typed line with -p=DEMO reads the project', async () => {
        const s = setup();
        await serverMode(s);
        const calls = installApi({
            'GET /projects/DEMO/statuses': page(STATUSES),
            'POST /tasks': (c: Call) => taskView('DEMO-9', { title: c.body.title }),
        });
        const r = await s.harness.execute('todo add Write docs -p=DEMO');
        expect(r.exitCode).toBe(0);
        expect(calls.find((c) => c.method === 'POST')!.body).toEqual(jasmine.objectContaining({ project: 'DEMO', title: 'Write docs' }));
    });
});
