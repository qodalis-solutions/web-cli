import { Call, Setup, installApi, localMode, notFound, page, projectView, serverMode, sessionAs, setup, STATUSES, taskView } from './helpers';
import { personalKeyBase, personalKeyCandidates } from '../lib/server/push';
import { pushLocks } from '../lib/server/push-lock';
import { resetIdentity } from '../lib/server/identity';

const sig = (c: Call) => `${c.method} ${c.path}`;
const ME = { id: 'u-nico', name: 'Nicolae Lupei' };

/** The routes every push needs: who am I, and a Personal project that is mine (or not there yet). */
const base = (extra: Record<string, any> = {}) => ({
    'GET /../sessions/current': sessionAs(ME.id, ME.name),
    ...extra,
});

const personal = (key: string, extra: Record<string, any> = {}) => projectView(key, { name: 'Personal', private: true, member: true, role: 'admin', statuses: STATUSES, ...extra });

const personalRoutes = (extra: Record<string, any> = {}) =>
    base({
        'GET /projects/NICOLAEL': notFound(),
        'POST /projects': (c: Call) => personal(c.body.key, { name: c.body.name }),
        'POST /tasks': (c: Call) => taskView(`NICOLAEL-${c.body.title.length}`, { title: c.body.title, reporter: { id: ME.id, name: ME.name } }),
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
        resetIdentity();
        s = setup();
    });

    /** Adds to the local list, then goes to server mode. */
    async function addLocal(...lines: string[]): Promise<void> {
        await localMode(s);
        for (const line of lines) await s.harness.execute(`todo ${line}`);
        await serverMode(s);
    }
    const texts = () => s.processor.getTodos().map((t) => t.text);

    it('creates a private Personal project for the server account and copies the tasks, assigned to that account', async () => {
        await addLocal('add Buy milk --due 2026-12-30', 'add Call Bob', 'add Old thing', 'done 3');
        const calls = installApi(personalRoutes());
        const r = await s.harness.execute('todo push --yes');
        expect(r.exitCode).toBe(0);
        expect(r.output).toContain('Copy 3 local tasks to a new private project "Personal" (key NICOLAEL) on main');
        expect(r.output).toContain('Pushed 3 of 3 to NICOLAEL.');
        expect(calls.find((c) => c.method === 'POST' && c.path === '/projects')!.body).toEqual({ key: 'NICOLAEL', name: 'Personal', private: true, description: jasmine.any(String) });
        const tasks = calls.filter((c) => c.method === 'POST' && c.path === '/tasks').map((c) => c.body);
        expect(tasks).toEqual([
            { project: 'NICOLAEL', title: 'Buy milk', statusId: 's-backlog', dueAt: '2026-12-30', assignees: [ME.id] },
            { project: 'NICOLAEL', title: 'Call Bob', statusId: 's-backlog', assignees: [ME.id] },
            { project: 'NICOLAEL', title: 'Old thing', statusId: 's-done', assignees: [ME.id] },
        ]);
    });

    it('assigns the server account, never the name of the terminal user', async () => {
        s.harness.setUserSession({ user: { id: 'other', name: 'Somebody Else', email: 'x', groups: [], createdAt: 0, updatedAt: 0 }, loginTime: 0, lastActivity: 0 } as any);
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        const post = calls.find((c) => c.method === 'POST' && c.path === '/tasks')!;
        expect(post.body.assignees).toEqual([ME.id]);
        expect(calls.find((c) => c.path === '/projects' && c.method === 'POST')!.body.key).toBe('NICOLAEL');
    });

    it('without a session in the terminal, the key still comes from the server account', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        expect(calls.find((c) => c.path === '/projects' && c.method === 'POST')!.body.key).toBe('NICOLAEL');
    });

    it('refuses to pick a personal project when the server does not say which account this is, and asks for --project', async () => {
        await addLocal('add One');
        const calls = installApi({ 'GET /../sessions/current': notFound(), 'GET /../auth/me': notFound() });
        const r = await s.harness.execute('todo push --yes');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('--project KEY');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('with only a name from /auth/me (no id) it still refuses the personal project', async () => {
        await addLocal('add One');
        const calls = installApi({ 'GET /../sessions/current': notFound(), 'GET /../auth/me': { username: 'root' } });
        const r = await s.harness.execute('todo push --yes');
        expect(r.exitCode).toBe(1);
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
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
        await interactive.harness.execute('todo add One');
        await serverMode(interactive);
        const calls = installApi(personalRoutes());
        interactive.harness.setReaderResponses(false);
        const r = await interactive.harness.execute('todo push');
        expect(r.output).toContain('Cancelled.');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('a second push copies nothing and verifies the remembered project before the next one', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        const before = calls.length;
        const again = await s.harness.execute('todo push --yes');
        expect(again.output).toContain('Nothing to push: every local task is already on main.');
        expect(calls.length).toBe(before);
        expect(texts()).toEqual(['One']);
    });

    it('verifies the remembered project on every push: it is private, not archived, and the account is an admin member', async () => {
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
            if (url.pathname.endsWith('/sessions/current')) return new Response(JSON.stringify(sessionAs(ME.id, ME.name)), { status: 200 });
            if (method === 'GET' && path === '/projects/NICOLAEL') return new Response(JSON.stringify(personal('NICOLAEL')), { status: 200 });
            return new Response(JSON.stringify(taskView('NICOLAEL-2', { reporter: { id: ME.id, name: ME.name } })), { status: 201 });
        });
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL.');
        expect(calls.filter((c) => c.method === 'POST').map(sig)).toEqual(['POST /tasks']);
        expect(calls.some((c) => c.method === 'POST' && c.path === '/projects')).toBe(false);
    });

    for (const [why, project] of [
        ['it is not private', personal('NICOLAEL', { private: false })],
        ['it is archived', personal('NICOLAEL', { archived: true })],
        ['the account is only an administrator of the plugin (member false)', personal('NICOLAEL', { member: false })],
        ['the account is a member but not an admin', personal('NICOLAEL', { role: 'member' })],
    ] as const) {
        it(`forgets the remembered project and creates a new one when ${why}`, async () => {
            await addLocal('add One');
            const routes = personalRoutes();
            const calls = installApi(routes);
            await s.harness.execute('todo push --yes');
            await addLocal('add Two');
            calls.length = 0;
            (window.fetch as jasmine.Spy).and.callFake(async (input: any, init?: any) => {
                const url = new URL(String(input));
                const path = url.pathname.replace('/api/v1/qcli/tasks', '');
                const method = init?.method ?? 'GET';
                const body = init?.body ? JSON.parse(init.body) : undefined;
                calls.push({ method, url: String(input), path, query: {}, body, headers: {} });
                if (url.pathname.endsWith('/sessions/current')) return new Response(JSON.stringify(sessionAs(ME.id, ME.name)), { status: 200 });
                if (method === 'GET' && path === '/projects/NICOLAEL') return new Response(JSON.stringify(project), { status: 200 });
                if (method === 'GET' && path === '/projects/NICOLAEL2') return new Response(JSON.stringify({ error: 'not_found', message: 'not found' }), { status: 404 });
                if (method === 'POST' && path === '/projects') return new Response(JSON.stringify(personal(body.key)), { status: 201 });
                return new Response(JSON.stringify(taskView('NICOLAEL2-1', { reporter: { id: ME.id, name: ME.name } })), { status: 201 });
            });
            const r = await s.harness.execute('todo push --yes');
            expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL2.');
            expect(calls.find((c) => c.method === 'POST' && c.path === '/projects')!.body.key).toBe('NICOLAEL2');
        });
    }

    it('checks the members list when an older server has no member field', async () => {
        await addLocal('add One');
        const first = installApi(personalRoutes({ 'POST /projects': (c: Call) => { const p = personal(c.body.key); delete p.member; return p; } }));
        await s.harness.execute('todo push --yes');
        expect(first.length).toBeGreaterThan(0);
        await addLocal('add Two');
        const old = personal('NICOLAEL');
        delete old.member;
        let admins = [{ kind: 'user', subjectId: ME.id, name: 'x', role: 'admin' }];
        (window.fetch as jasmine.Spy).and.callFake(async (input: any, init?: any) => {
            const url = new URL(String(input));
            const path = url.pathname.replace('/api/v1/qcli/tasks', '');
            const method = init?.method ?? 'GET';
            if (url.pathname.endsWith('/sessions/current')) return new Response(JSON.stringify(sessionAs(ME.id, ME.name)), { status: 200 });
            if (method === 'GET' && path === '/projects/NICOLAEL') return new Response(JSON.stringify(old), { status: 200 });
            if (method === 'GET' && path === '/projects/NICOLAEL/members') return new Response(JSON.stringify({ items: admins, total: 1 }), { status: 200 });
            if (method === 'GET' && path === '/projects/NICOLAEL2') return new Response('{"error":"not_found","message":"not found"}', { status: 404 });
            if (method === 'POST' && path === '/projects') return new Response(JSON.stringify(personal(JSON.parse(init.body).key)), { status: 201 });
            return new Response(JSON.stringify(taskView('NICOLAEL-2', { reporter: { id: ME.id, name: ME.name } })), { status: 201 });
        });
        expect((await s.harness.execute('todo push --yes')).output).toContain('Pushed 1 of 1 to NICOLAEL.');
        await addLocal('add Three');
        admins = [{ kind: 'user', subjectId: 'someone-else', name: 'y', role: 'admin' }];
        expect((await s.harness.execute('todo push --yes')).output).toContain('to NICOLAEL2.');
    });

    it('never adopts another person\'s project by name or key prefix: an admin of the plugin gets a project of their own', async () => {
        await addLocal('add Mine');
        const calls = installApi(
            personalRoutes({
                'GET /projects': page([personal('NICOLAELX', { member: false })]),
                'GET /projects/NICOLAEL': projectView('NICOLAEL', { name: 'Personal', private: true, role: 'admin', member: false }),
                'GET /projects/NICOLAEL2': notFound(),
                'POST /tasks': (c: Call) => taskView('NICOLAEL2-1', { title: c.body.title, reporter: { id: ME.id, name: ME.name } }),
            }),
        );
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL2.');
        expect(calls.filter((c) => c.method === 'POST' && c.path === '/tasks').every((c) => c.body.project === 'NICOLAEL2')).toBe(true);
        expect(calls.some((c) => c.method === 'GET' && c.path === '/projects')).toBe(false);
    });

    it('a remembered project of another account is not used: each account has its own', async () => {
        await addLocal('add One');
        installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        // another account signs in on the same browser: same server name, other account
        await addLocal('add Two');
        resetIdentity();
        const calls = installApi(
            personalRoutes({
                'GET /../sessions/current': sessionAs('u-ann', 'ann'),
                'GET /projects/ANN': notFound(),
                'POST /tasks': (c: Call) => taskView('ANN-1', { title: c.body.title, reporter: { id: 'u-ann', name: 'ann' } }),
            }),
        );
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 2 of 2 to ANN.');
        expect(calls.some((c) => c.path === '/projects/NICOLAEL')).toBe(false);
        expect(calls.filter((c) => c.method === 'POST' && c.path === '/tasks').every((c) => c.body.assignees[0] === 'u-ann')).toBe(true);
    });

    it('--project is used as asked, and missing is said', async () => {
        await addLocal('add One');
        const calls = installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES, member: false }), 'POST /tasks': taskView('DEMO-1'), 'GET /projects/NOPE': notFound() }));
        const ok = await s.harness.execute('todo push -p demo --yes');
        expect(ok.output).toContain('Pushed 1 of 1 to DEMO.');
        expect(calls.find((c) => c.method === 'POST')!.body.project).toBe('DEMO');
        await addLocal('add Two');
        const missing = await s.harness.execute('todo push --project nope --yes');
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr.join('\n')).toContain('Project NOPE was not found');
    });

    it('--project works without knowing the account: the tasks are copied unassigned', async () => {
        await addLocal('add One');
        const calls = installApi({ 'GET /../sessions/current': notFound(), 'GET /../auth/me': notFound(), 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') });
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.output).toContain('Pushed 1 of 1 to DEMO.');
        expect(calls.find((c) => c.method === 'POST')!.body.assignees).toBeUndefined();
    });

    it('copies the task unassigned, and says so, when the server does not accept the account as an assignee', async () => {
        await addLocal('add One', 'add Two');
        const calls = installApi(base({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': (c: Call) => (c.body.assignees ? { status: 400, body: { error: 'invalid_field', message: 'x cannot be named here', field: 'assignees' } } : taskView('DEMO-1')),
        }));
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(0);
        expect(r.output).toContain('Pushed 2 of 2 to DEMO.');
        expect(r.stderr.join('\n')).toContain('2 tasks could not be assigned to you');
        expect(calls.filter((c) => c.method === 'POST').length).toBe(4);
    });

    it('takes a numeric suffix when the key is taken, before and during the creation', async () => {
        await addLocal('add One');
        const calls = installApi(
            personalRoutes({
                'GET /projects/NICOLAEL': projectView('NICOLAEL', { name: 'Someone else', role: 'viewer', member: false }),
                'GET /projects/NICOLAEL2': notFound(),
                'POST /projects': (c: Call) => (c.body.key === 'NICOLAEL2' ? { status: 409, body: { error: 'key_taken', message: 'taken', field: 'key' } } : personal(c.body.key)),
            }),
        );
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('(key NICOLAEL2)');
        expect(calls.filter((c) => c.path === '/projects' && c.method === 'POST').map((c) => c.body.key)).toEqual(['NICOLAEL2', 'NICOLAEL3']);
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL3.');
    });

    it('reports a task that fails, keeps it unpushed and goes on with the others', async () => {
        await addLocal('add Good one', 'add Bad one', 'add Good two');
        const calls = installApi(base({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': (c: Call) => (c.body.title === 'Bad one' ? { status: 400, body: { error: 'invalid_field', message: 'nope', field: 'title' } } : taskView(`DEMO-${calls.length}`, { title: c.body.title, reporter: { id: ME.id, name: ME.name } })),
        }));
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(1);
        expect(r.output).toContain('Pushed 2 of 3 to DEMO.');
        expect(r.stderr.join('\n')).toContain('Not pushed: #2 Bad one: nope (title)');
        const second = await s.harness.execute('todo push -p DEMO --yes');
        expect(second.output).toContain('Copy 1 local task to DEMO');
        expect(calls.filter((c) => c.method === 'POST' && c.body.title === 'Good one').length).toBe(1);
    });

    it('stops at a network failure and says how many were not tried', async () => {
        await addLocal('add One', 'add Two', 'add Three');
        installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': { network: 'Failed to fetch' } }));
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('Cannot reach "main"');
        expect(r.stderr.join('\n')).toContain('2 more not tried');
        expect(texts()).toEqual(['One', 'Two', 'Three']);
    });

    it('puts a long text in the description and cuts the title', async () => {
        const long = 'x'.repeat(350);
        await addLocal(`add ${long}`);
        const calls = installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') }));
        await s.harness.execute('todo push -p DEMO --yes');
        const body = calls.find((c) => c.method === 'POST')!.body;
        expect(body.title.length).toBe(300);
        expect(body.description).toBe(long);
    });

    it('works in local mode when a server is named, and otherwise points to "todo use server"', async () => {
        const local = setup();
        await local.harness.execute('todo add One');
        const calls = installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1') }));
        const refused = await local.harness.execute('todo push -p DEMO --yes');
        expect(refused.exitCode).toBe(1);
        expect(refused.stderr.join('\n')).toContain('todo use server');
        expect(calls.length).toBe(0);
        const named = await local.harness.execute('todo push main -p DEMO --yes');
        expect(named.output).toContain('Pushed 1 of 1 to DEMO.');
        expect((await local.harness.execute('todo use')).output).toContain('Mode: local');
    });

    it('says when the local list is empty', async () => {
        await serverMode(s);
        const calls = installApi({});
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('The local list is empty');
        expect(calls.length).toBe(0);
    });

    it('cleans the project name, the status names and the task texts it prints', async () => {
        await addLocal('add One');
        installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { name: 'x\u001b[2Jy', statuses: STATUSES.map((st) => ({ ...st, name: 'a\u001b]0;t\u0007b' })) }), 'POST /tasks': { status: 400, body: { error: 'invalid_field', message: 'bad\u001b[31m', field: 'title' } } }));
        const r = await s.harness.execute('todo push -p DEMO --yes');
        expect([...r.stdout, ...r.stderr].join('\n')).not.toMatch(/\u001b/);
    });

    describe('one push at a time', () => {
        it('a second push while one runs is refused (Web Locks)', async () => {
            await addLocal('add One', 'add Two');
            let release!: () => void;
            const gate = new Promise<void>((resolve) => (release = resolve));
            const calls = installApi(base({
                'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
                'POST /tasks': async (): Promise<any> => {
                    await gate;
                    return taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } });
                },
            }));
            // the fake answers synchronously, so hold the first push on its first creation
            (window.fetch as jasmine.Spy).and.callFake(async (input: any, init?: any) => {
                const url = new URL(String(input));
                const path = url.pathname.replace('/api/v1/qcli/tasks', '');
                const method = init?.method ?? 'GET';
                calls.push({ method, url: String(input), path, query: {}, body: init?.body ? JSON.parse(init.body) : undefined, headers: {} });
                if (url.pathname.endsWith('/sessions/current')) return new Response(JSON.stringify(sessionAs(ME.id, ME.name)), { status: 200 });
                if (method === 'GET') return new Response(JSON.stringify(projectView('DEMO', { statuses: STATUSES })), { status: 200 });
                await gate;
                return new Response(JSON.stringify(taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } })), { status: 201 });
            });
            const first = s.harness.execute('todo push -p DEMO --yes');
            await new Promise((r) => setTimeout(r, 50));
            const second = await s.harness.execute('todo push -p DEMO --yes');
            expect(second.exitCode).toBe(1);
            expect(second.stderr.join('\n')).toContain('another push is running');
            release();
            const done = await first;
            expect(done.output).toContain('Pushed 2 of 2 to DEMO.');
            expect(calls.filter((c) => c.method === 'POST').length).toBe(2);
        });

        it('without Web Locks the mark in the state does the same, and a mark older than 2 minutes is stale', async () => {
            const original = pushLocks.api;
            pushLocks.api = () => undefined;
            try {
                await addLocal('add One');
                const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
                installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } }) }));
                store.updateState({ pushing: { 'main|u-nico': new Date(Date.now() - 30_000).toISOString() } });
                const busy = await s.harness.execute('todo push -p DEMO --yes');
                expect(busy.exitCode).toBe(1);
                expect(busy.stderr.join('\n')).toContain('another push is running');
                store.updateState({ pushing: { 'main|u-nico': new Date(Date.now() - 3 * 60_000).toISOString() } });
                const stale = await s.harness.execute('todo push -p DEMO --yes');
                expect(stale.output).toContain('Pushed 1 of 1 to DEMO.');
                expect(((store.getState() as any).pushing ?? {})['main|u-nico']).toBeUndefined();
            } finally {
                pushLocks.api = original;
            }
        });
    });

    describe('a lost answer', () => {
        it('a task still marked "sent" is looked up in the project and adopted, not created again', async () => {
            await addLocal('add Lost one', 'add Fresh');
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            const at = new Date().toISOString();
            store.updateState({ todos: s.processor.getTodos().map((t) => (t.id === 1 ? { ...t, sent: { server: 'main', account: ME.id, at } } : t)) });
            const calls = installApi(base({
                'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
                'GET /tasks': page([
                    taskView('DEMO-7', { title: 'Lost one', reporter: { id: ME.id, name: ME.name }, createdAt: new Date(Date.now() + 1000).toISOString() }),
                    taskView('DEMO-8', { title: 'Lost one', reporter: { id: 'someone', name: 'x' }, createdAt: new Date(Date.now() + 1000).toISOString() }),
                    taskView('DEMO-3', { title: 'Lost one', reporter: { id: ME.id, name: ME.name }, createdAt: '2020-01-01T00:00:00.000Z' }),
                ]),
                'POST /tasks': taskView('DEMO-9', { title: 'Fresh', reporter: { id: ME.id, name: ME.name } }),
            }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.output).toContain('Pushed 2 of 2 to DEMO.');
            const posted = calls.filter((c) => c.method === 'POST' && c.path === '/tasks').map((c) => c.body.title);
            expect(posted).toEqual(['Fresh']);
            expect(s.processor.getTodos().find((t) => t.id === 1)!.pushed!.ref).toBe('DEMO-7');
        });

        it('marks a task "sent" before the request, and a failed answer from the server clears it', async () => {
            await addLocal('add One');
            let during: any;
            installApi(base({
                'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
                'POST /tasks': () => {
                    during = (s.processor.getTodos()[0] as any).sent;
                    return { status: 400, body: { error: 'invalid_field', message: 'no', field: 'title' } };
                },
            }));
            await s.harness.execute('todo push -p DEMO --yes');
            expect(during.server).toBe('main');
            expect((s.processor.getTodos()[0] as any).sent).toBeUndefined();
        });

        it('a network failure keeps the "sent" mark: the request may have arrived', async () => {
            await addLocal('add One');
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': { network: 'down' } }));
            await s.harness.execute('todo push -p DEMO --yes');
            expect((s.processor.getTodos()[0] as any).sent).toBeDefined();
        });
    });

    describe('--remove-local', () => {
        let n = 0;
        beforeEach(() => (n = 0));
        const withProject = (extra: Record<string, any> = {}) =>
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': (c: Call) => taskView(`DEMO-${++n}`, { title: c.body.title, reporter: { id: ME.id, name: ME.name } }), ...extra }));

        it('removes only the tasks that are unchanged since the push and still exist on the server, and lists the others', async () => {
            await addLocal('add Keep', 'add Edited', 'add Gone', 'add Plain');
            withProject({
                'GET /tasks/DEMO-1': taskView('DEMO-1'),
                'GET /tasks/DEMO-2': taskView('DEMO-2'),
                'GET /tasks/DEMO-3': notFound(),
                'GET /tasks/DEMO-4': taskView('DEMO-4'),
            });
            await s.harness.execute('todo push -p DEMO --yes');
            // after the push: edit one locally
            await localMode(s);
            await s.harness.execute('todo edit 2 Edited with notes added later');
            await s.harness.execute('todo done 4');
            await serverMode(s);
            const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
            const out = [...r.stdout, ...r.stderr].join('\n');
            expect(out).toContain('Remove 1 task from the local list');
            expect(out).toContain('Kept');
            expect(out).toContain('changed since the push');
            expect(out).toContain('no longer on the server');
            expect(texts()).toEqual(['Edited with notes added later', 'Gone', 'Plain']);
        });

        it('always shows what will be removed; --yes answers the question, without --yes a person is asked', async () => {
            const interactive = setup(undefined, { interactive: true });
            await interactive.harness.execute('todo add Keep me');
            await serverMode(interactive);
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } }), 'GET /tasks/DEMO-1': taskView('DEMO-1') }));
            interactive.harness.setReaderResponses(true, false);
            const no = await interactive.harness.execute('todo push -p DEMO --remove-local');
            expect(no.output).toContain('Pushed 1 of 1 to DEMO.');
            expect(no.output).toContain('The local list is unchanged.');
            expect(no.tables.some((t) => t.rows.some((row) => row.includes('Keep me')))).toBe(true);
            expect(interactive.processor.getTodos().length).toBe(1);
            interactive.harness.setReaderResponses(true);
            const yes = await interactive.harness.execute('todo push -p DEMO --remove-local');
            expect(yes.output).toContain('Removed 1 task from the local list.');
            expect(interactive.processor.getTodos()).toEqual([]);
        });

        it('keeps the tasks when the server cannot be asked', async () => {
            await addLocal('add One');
            withProject({ 'GET /tasks/DEMO-1': { network: 'down' } });
            const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
            expect(texts()).toEqual(['One']);
            expect([...r.stdout, ...r.stderr].join('\n')).toContain('could not be checked');
        });

        it('never deletes local tasks without --remove-local', async () => {
            await addLocal('add One');
            withProject();
            await s.harness.execute('todo push -p DEMO --yes');
            expect(texts()).toEqual(['One']);
        });

        it('does not remove tasks that another account pushed', async () => {
            await addLocal('add One');
            withProject({ 'GET /tasks/DEMO-1': taskView('DEMO-1') });
            await s.harness.execute('todo push -p DEMO --yes');
            resetIdentity();
            // the other account's push fails, so the marks stay the first account's
            installApi(base({ 'GET /../sessions/current': sessionAs('u-ann', 'ann'), 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': { status: 400, body: { error: 'invalid_field', message: 'no' } }, 'GET /tasks/DEMO-1': taskView('DEMO-1') }));
            const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
            expect(texts()).toEqual(['One']);
            expect(r.output).toContain('No pushed task to remove');
        });
    });
});
