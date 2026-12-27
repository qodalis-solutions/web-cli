import { Call, Setup, installApi, localMode, notFound, page, projectView, serverMode, setup, STATUSES, taskView } from './helpers';
import { personalKeyBase, personalKeyCandidates } from '../lib/server/push';

const sig = (c: Call) => `${c.method} ${c.path}`;

function signIn(s: Setup, name: string): void {
    s.harness.setUserSession({
        user: { id: 'u1', name, email: `${name}@x.test`, groups: [], createdAt: 0, updatedAt: 0 },
        loginTime: 0,
        lastActivity: 0,
    } as any);
}

const personalRoutes = (extra: Record<string, any> = {}) => ({
    'GET /projects/NICOLAEL': notFound(),
    'GET /projects': page([]),
    'POST /projects': (c: Call) => projectView(c.body.key, { name: c.body.name, private: c.body.private, statuses: STATUSES }),
    'POST /tasks': (c: Call) => taskView(`NICOLAEL-${c.body.title.length}`, { title: c.body.title }),
    ...extra,
});

describe('personal project keys', () => {
    it('are upper-case letters and digits, start with a letter, at most 8 long', () => {
        expect(personalKeyBase('Nicolae Lupei')).toBe('NICOLAEL');
        expect(personalKeyBase('ann')).toBe('ANN');
        expect(personalKeyBase('9lives')).toBe('LIVES');
        expect(personalKeyBase('a')).toBe('ATASKS');
        expect(personalKeyBase('')).toBe('PERSONAL');
        expect(personalKeyBase(undefined)).toBe('PERSONAL');
        expect(personalKeyBase('!!!')).toBe('PERSONAL');
    });

    it('try numeric suffixes after the base', () => {
        const keys = [...personalKeyCandidates('ANN')];
        expect(keys.slice(0, 3)).toEqual(['ANN', 'ANN2', 'ANN3']);
        expect(keys.every((k) => /^[A-Z][A-Z0-9]{1,9}$/.test(k))).toBe(true);
        expect([...personalKeyCandidates('NICOLAEL')].every((k) => k.length <= 10)).toBe(true);
    });
});

describe('todo push', () => {
    let s: Setup;

    beforeEach(async () => {
        s = setup();
        signIn(s, 'Nicolae Lupei');
    });

    /** Adds to the local list, then goes to server mode. */
    async function addLocal(...lines: string[]): Promise<void> {
        await localMode(s);
        for (const line of lines) await s.harness.execute(`todo ${line}`);
        await serverMode(s);
    }

    it('creates the private Personal project and copies the tasks, keeping the due day and the done state', async () => {
        await addLocal('add Buy milk --due 2026-12-30', 'add Call Bob', 'add Old thing', 'done 3');
        const calls = installApi(personalRoutes());
        const r = await s.harness.execute('todo push --yes');
        expect(r.exitCode).toBe(0);
        expect(r.output).toContain('Copy 3 local tasks to a new private project "Personal" (key NICOLAEL) on main');
        expect(r.output).toContain('Created the private project "Personal" (NICOLAEL).');
        expect(r.output).toContain('Pushed 3 of 3 to NICOLAEL.');
        const project = calls.find((c) => c.method === 'POST' && c.path === '/projects')!;
        expect(project.body).toEqual({ key: 'NICOLAEL', name: 'Personal', private: true, description: jasmine.any(String) });
        const tasks = calls.filter((c) => c.method === 'POST' && c.path === '/tasks').map((c) => c.body);
        expect(tasks).toEqual([
            { project: 'NICOLAEL', title: 'Buy milk', statusId: 's-backlog', dueAt: '2026-12-30', assignees: ['Nicolae Lupei'] },
            { project: 'NICOLAEL', title: 'Call Bob', statusId: 's-backlog', assignees: ['Nicolae Lupei'] },
            { project: 'NICOLAEL', title: 'Old thing', statusId: 's-done', assignees: ['Nicolae Lupei'] },
        ]);
    });

    it('shows what will be copied and does nothing without a confirmation when nobody can be asked', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        const r = await s.harness.execute('todo push');
        expect(r.exitCode).toBe(1);
        expect(r.tables[0].rows[0].slice(0, 2)).toEqual(['1', 'One']);
        expect(r.stderr.join('\n')).toContain('add --yes to confirm');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('asks, and a no copies nothing and creates nothing', async () => {
        const interactive = setup(undefined, { interactive: true });
        signIn(interactive, 'Nicolae Lupei');
        await interactive.harness.execute('todo add One');
        await serverMode(interactive);
        const calls = installApi(personalRoutes());
        interactive.harness.setReaderResponses(false);
        const r = await interactive.harness.execute('todo push');
        expect(r.output).toContain('Cancelled.');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('a second push copies nothing and remembers the personal project', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        const before = calls.length;
        const again = await s.harness.execute('todo push --yes');
        expect(again.output).toContain('Nothing to push: every local task is already on main.');
        expect(calls.length).toBe(before);
        expect(s.processor.getTodos().map((t) => t.text)).toEqual(['One']);
    });

    it('adds the tasks added since to the same personal project', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        await addLocal('add Two');
        calls.length = 0;
        (window.fetch as jasmine.Spy).and.callFake(async (input: any, init?: any) => {
            const url = new URL(String(input));
            const path = url.pathname.replace('/api/v1/qcli/tasks', '');
            const method = init?.method ?? 'GET';
            calls.push({ method, url: String(input), path, query: {}, body: init?.body ? JSON.parse(init.body) : undefined, headers: {} });
            if (method === 'GET' && path === '/projects/NICOLAEL') return new Response(JSON.stringify(projectView('NICOLAEL', { name: 'Personal', private: true, statuses: STATUSES })), { status: 200 });
            return new Response(JSON.stringify(taskView('NICOLAEL-2')), { status: 201 });
        });
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL.');
        expect(calls.map(sig)).toEqual(['GET /projects/NICOLAEL', 'POST /tasks']);
    });

    it('takes a numeric suffix when the key is taken, before and during the creation', async () => {
        await addLocal('add One');
        let created = 0;
        const calls = installApi(
            personalRoutes({
                'GET /projects/NICOLAEL': projectView('NICOLAEL', { name: 'Someone else', role: 'viewer' }),
                'GET /projects/NICOLAEL2': notFound(),
                'POST /projects': (c: Call) => {
                    created++;
                    // a key someone took in between
                    if (c.body.key === 'NICOLAEL2') return { status: 409, body: { error: 'key_taken', message: 'taken', field: 'key' } };
                    return projectView(c.body.key, { name: 'Personal', private: true, statuses: STATUSES });
                },
            }),
        );
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('(key NICOLAEL2)');
        expect(calls.filter((c) => c.path === '/projects' && c.method === 'POST').map((c) => c.body.key)).toEqual(['NICOLAEL2', 'NICOLAEL3']);
        expect(created).toBe(2);
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL3.');
    });

    it('finds the personal project by its name when the key was not remembered', async () => {
        await addLocal('add One');
        const calls = installApi(
            personalRoutes({
                'GET /projects': page([projectView('OTHER'), projectView('NICOLAEL', { name: 'Personal', private: true })]),
                'GET /projects/NICOLAEL': projectView('NICOLAEL', { name: 'Personal', private: true, statuses: STATUSES }),
            }),
        );
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL.');
        expect(calls.some((c) => c.method === 'POST' && c.path === '/projects')).toBe(false);
    });

    it('pushes to the project named with --project, and says when it is missing', async () => {
        await addLocal('add One');
        const calls = installApi({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': taskView('DEMO-1'),
            'GET /projects/NOPE': notFound(),
        });
        const ok = await s.harness.execute('todo push -p demo --yes');
        expect(ok.output).toContain('Pushed 1 of 1 to DEMO.');
        expect(calls.find((c) => c.method === 'POST')!.body.project).toBe('DEMO');
        await addLocal('add Two');
        const missing = await s.harness.execute('todo push --project nope --yes');
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr.join('\n')).toContain('Project NOPE was not found');
    });

    it('reports a task that fails, keeps it unpushed and goes on with the others', async () => {
        await addLocal('add Good one', 'add Bad one', 'add Good two');
        const calls = installApi({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': (c: Call) => (c.body.title === 'Bad one' ? { status: 400, body: { error: 'invalid_field', message: 'nope', field: 'title' } } : taskView(`DEMO-${calls.length}`, { title: c.body.title })),
        });
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(1);
        expect(r.output).toContain('Pushed 2 of 3 to DEMO.');
        expect(r.stderr.join('\n')).toContain('Not pushed: #2 Bad one: nope (title)');
        // the failed one is tried again by the next push, the others are not copied twice
        const second = await s.harness.execute('todo push -p DEMO --yes');
        expect(second.output).toContain('Copy 1 local task to DEMO');
        expect(calls.filter((c) => c.method === 'POST' && c.body.title === 'Good one').length).toBe(1);
    });

    it('stops at a network failure and says how many were not tried', async () => {
        await addLocal('add One', 'add Two', 'add Three');
        installApi({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': { network: 'Failed to fetch' },
        });
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('Cannot reach "main"');
        expect(r.stderr.join('\n')).toContain('2 more not tried');
        expect(s.processor.getTodos().map((t) => t.text)).toEqual(['One', 'Two', 'Three']);
    });

    it('--remove-local removes only the tasks that were pushed, after its own confirmation', async () => {
        await addLocal('add Good', 'add Bad');
        installApi({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': (c: Call) => (c.body.title === 'Bad' ? { status: 400, body: { error: 'invalid_field', message: 'nope' } } : taskView('DEMO-1')),
        });
        const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
        expect(r.output).toContain('Removed 1 task from the local list.');
        expect(s.processor.getTodos().map((t) => t.text)).toEqual(['Bad']);
    });

    it('asks a second time before removing the local tasks, and keeps them on a no', async () => {
        const interactive = setup(undefined, { interactive: true });
        await interactive.harness.execute('todo add Keep me');
        await serverMode(interactive);
        const calls = installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        interactive.harness.setReaderResponses(true, false);
        const r = await interactive.harness.execute('todo push -p DEMO --remove-local');
        expect(r.output).toContain('Pushed 1 of 1 to DEMO.');
        expect(r.output).toContain('The local list is unchanged.');
        expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
        interactive.harness.setReaderResponses(true);
        const again = await interactive.harness.execute('todo push -p DEMO --remove-local');
        expect(again.output).toContain('Nothing to push');
        expect(again.output).toContain('Removed 1 task from the local list.');
        expect(interactive.processor.getTodos()).toEqual([]);
    });

    it('never deletes local tasks without --remove-local', async () => {
        await addLocal('add One');
        installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        await s.harness.execute('todo push -p DEMO --yes');
        expect(s.processor.getTodos().map((t) => t.text)).toEqual(['One']);
    });

    it('puts a long text in the description and cuts the title', async () => {
        const long = 'x'.repeat(350);
        await addLocal(`add ${long}`);
        const calls = installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        await s.harness.execute('todo push -p DEMO --yes');
        const body = calls.find((c) => c.method === 'POST')!.body;
        expect(body.title.length).toBe(300);
        expect(body.description).toBe(long);
    });

    it('works in local mode when a server is named, and otherwise points to "todo use server"', async () => {
        const local = setup();
        await local.harness.execute('todo add One');
        const calls = installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        const refused = await local.harness.execute('todo push -p DEMO --yes');
        expect(refused.exitCode).toBe(1);
        expect(refused.stderr.join('\n')).toContain('todo use server');
        expect(calls.length).toBe(0);
        const named = await local.harness.execute('todo push main -p DEMO --yes');
        expect(named.output).toContain('Pushed 1 of 1 to DEMO.');
        expect((await local.harness.execute('todo use')).output).toContain('Mode: local');
    });

    it('assigns each pushed task to the caller and does not print the "ls --all" hint', async () => {
        await addLocal('add One');
        const calls = installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(calls.find((c) => c.method === 'POST')!.body.assignees).toEqual(['Nicolae Lupei']);
        expect(r.output).not.toContain('See them with');
    });

    it('sends no assignee without a signed-in user', async () => {
        const anon = setup();
        await anon.harness.execute('todo add One');
        await serverMode(anon);
        const calls = installApi({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        await anon.harness.execute('todo push -p DEMO --yes');
        expect(calls.find((c) => c.method === 'POST')!.body.assignees).toBeUndefined();
    });

    it('copies the task unassigned, and says so, when the server does not know the caller as an assignee', async () => {
        await addLocal('add One', 'add Two');
        const calls = installApi({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': (c: Call) => (c.body.assignees ? { status: 400, body: { error: 'invalid_field', message: 'x cannot be named here', field: 'assignees' } } : taskView('DEMO-1')),
        });
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(0);
        expect(r.output).toContain('Pushed 2 of 2 to DEMO.');
        expect(r.stderr.join('\n')).toContain('2 tasks could not be assigned to you');
        expect(calls.filter((c) => c.method === 'POST').length).toBe(4);
    });

    it('says when the local list is empty', async () => {
        await serverMode(s);
        const calls = installApi({});
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('The local list is empty');
        expect(calls.length).toBe(0);
    });
});
