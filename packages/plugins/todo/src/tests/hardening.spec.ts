import { Call, Setup, STATUSES, installApi, page, projectView, serverMode, setup, taskView } from './helpers';

const EVIL = 'x\u001b]0;pwned\u0007y\u001b[2Jz\rq\bw';
const ok = (text: string) => !/[\u0000-\u001f\u007f-\u009f]/.test(text.replace(/[\n\t]/g, ''));

describe('text from the server is cleaned before it is printed', () => {
    let s: Setup;
    beforeEach(async () => {
        s = setup();
        await serverMode(s);
    });

    const all = (r: { stdout: string[]; stderr: string[] }) => [...r.stdout, ...r.stderr].join('\n');

    it('in the list: title, status, people, labels, ref and due', async () => {
        installApi({
            'GET /tasks': page([taskView('DEMO-1', { ref: `DEMO-1${EVIL}`, title: EVIL, status: { ...STATUSES[1], name: EVIL }, assignees: [{ id: '1', name: EVIL }], labels: [{ id: 'l', name: EVIL }], priority: EVIL })]),
        });
        const r = await s.harness.execute('todo ls');
        expect(ok(all(r))).toBe(true);
        expect(all(r)).toContain('DEMO-1');
    });

    it('in show: every field, the description (line breaks kept) and the comments', async () => {
        installApi({
            'GET /tasks/DEMO-1': taskView('DEMO-1', { title: EVIL, projectKey: EVIL, parentRef: EVIL, reporter: { id: '1', name: EVIL }, description: `a${EVIL}\nb`, createdAt: EVIL, updatedAt: EVIL, status: { ...STATUSES[1], name: EVIL } }),
            'GET /tasks/DEMO-1/comments': page([{ id: 'c', author: { id: '1', name: EVIL }, body: EVIL, createdAt: EVIL }]),
        });
        const r = await s.harness.execute('todo show DEMO-1');
        expect(ok(all(r))).toBe(true);
        expect(r.stdout.join('\n')).toContain('b');
    });

    it('in the board and the projects', async () => {
        installApi({
            'GET /projects/DEMO/board': { project: { id: 'p', key: EVIL, name: EVIL, archived: false }, statuses: STATUSES.map((st) => ({ ...st, name: EVIL, total: 1, items: [taskView('DEMO-1', { ref: EVIL, title: EVIL })] })) },
            'GET /projects': page([projectView(EVIL, { name: EVIL, role: EVIL })]),
        });
        const board = await s.harness.execute('todo board DEMO');
        expect(ok(all(board))).toBe(true);
        const projects = await s.harness.execute('todo projects');
        expect(ok(all(projects))).toBe(true);
    });

    it('in messages: a status that does not exist lists the names cleaned', async () => {
        installApi({ 'GET /projects/DEMO/statuses': page([{ ...STATUSES[0], name: EVIL }]), 'POST /tasks/DEMO-1/move': taskView('DEMO-1') });
        const r = await s.harness.execute('todo move DEMO-1 nowhere');
        expect(r.exitCode).toBe(1);
        expect(ok(all(r))).toBe(true);
    });

    it('in the errors the server sends, and in the answers to writes', async () => {
        installApi({ 'POST /tasks': { status: 400, body: { error: 'invalid_field', message: EVIL, field: EVIL } } });
        const r = await s.harness.execute('todo add x -p DEMO');
        expect(ok(all(r))).toBe(true);
    });

    it('in the answers to add, move, done and assign', async () => {
        const calls = installApi({
            'POST /tasks': taskView('DEMO-1', { ref: EVIL, title: EVIL }),
            'GET /projects/DEMO/statuses': page(STATUSES),
            'POST /tasks/DEMO-1/move': taskView('DEMO-1', { ref: EVIL, status: { ...STATUSES[4], name: EVIL } }),
            'GET /tasks/DEMO-1': taskView('DEMO-1'),
            'PUT /tasks/DEMO-1': taskView('DEMO-1', { ref: EVIL, assignees: [{ id: '1', name: EVIL }] }),
        });
        for (const line of ['todo add x -p DEMO', 'todo done DEMO-1', 'todo move DEMO-1 done', 'todo assign DEMO-1 @a', 'todo edit DEMO-1 t']) {
            const r = await s.harness.execute(line);
            expect(ok(all(r))).toBe(true, line);
        }
        expect(calls.length).toBeGreaterThan(5);
    });
});

describe('refs and keys are checked before anything is sent', () => {
    let s: Setup;
    beforeEach(async () => {
        s = setup();
        await serverMode(s);
    });

    it('refuses ., .., paths and other words as a task or a project', async () => {
        const calls = installApi({});
        for (const line of ['todo show .', 'todo show ..', 'todo show a/b', 'todo show DEMO', 'todo rm . --yes', 'todo done ../projects', 'todo board ..', 'todo ls -p ..', 'todo add x -p a/b', 'todo move .. x', 'todo comment .. hi', 'todo assign . @a']) {
            const r = await s.harness.execute(line);
            expect(r.exitCode).toBe(1, line);
            expect(r.stderr.join('\n')).toMatch(/not a task ref|not a project key/);
        }
        expect(calls.length).toBe(0);
    });

    it('accepts a ref in any case and an id', async () => {
        const calls = installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1'), 'GET /tasks/DEMO-1/comments': page([]), 'GET /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2': taskView('DEMO-2'), 'GET /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2/comments': page([]) });
        expect((await s.harness.execute('todo show demo-1')).exitCode).toBe(0);
        expect((await s.harness.execute('todo show 0ed2f64b-c743-4999-9f01-61646a8daab2')).exitCode).toBe(0);
        expect(calls.length).toBe(4);
    });
});

describe('answers and errors of the server', () => {
    let s: Setup;
    beforeEach(async () => {
        s = setup();
        await serverMode(s);
    });

    it('a 2xx that is not JSON is a clear error naming "todo use local"', async () => {
        spyOn(window, 'fetch').and.resolveTo(new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
        const r = await s.harness.execute('todo ls');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('did not answer with JSON');
        expect(r.stderr.join('\n')).toContain('todo use local');
        expect(r.stderr.join('\n')).not.toContain('undefined');
    });

    it('a 403 says what it is: tasks:use missing, or no access to the server at all', async () => {
        installApi({ 'GET /tasks': { status: 403, body: { error: 'forbidden', message: 'requires tasks:use', permission: 'tasks:use' } } });
        const a = await s.harness.execute('todo ls');
        expect(a.stderr.join('\n')).toContain('tasks:use');
    });

    it('a server_access 403 is not described as a missing tasks:use', async () => {
        const t = setup();
        await serverMode(t);
        installApi({ 'GET /tasks': { status: 403, body: { error: 'server_access', message: 'no access to this server' } } });
        const b = await t.harness.execute('todo ls');
        expect(b.stderr.join('\n')).toContain('cannot use this server');
        expect(b.stderr.join('\n')).not.toContain('tasks:use');
        expect(b.stderr.join('\n')).toContain('todo use local');
    });

    it('sends --start and --due as typed, and the clear words as null', async () => {
        const calls = installApi({ 'POST /tasks': taskView('DEMO-1'), 'GET /tasks/DEMO-1': taskView('DEMO-1'), 'PUT /tasks/DEMO-1': taskView('DEMO-1') });
        await s.harness.execute('todo add x -p DEMO --start Tomorrow --due +3d');
        await s.harness.execute('todo edit DEMO-1 --start none');
        await s.harness.execute('todo edit DEMO-1 --start fri');
        const bodies = calls.filter((c: Call) => c.method !== 'GET').map((c) => c.body);
        expect(bodies[0].startAt).toBe('Tomorrow');
        expect(bodies[0].dueAt).toBe('+3d');
        expect(bodies[1].startAt).toBeNull();
        expect(bodies[2].startAt).toBe('fri');
    });

    it('sends the status filter of ls as typed', async () => {
        const calls = installApi({ 'GET /tasks': page([]) });
        await s.harness.execute('todo ls --status in-progress');
        expect(calls[0].query['status']).toBe('in-progress');
    });
});
