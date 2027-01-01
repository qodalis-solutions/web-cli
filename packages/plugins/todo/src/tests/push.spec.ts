import { Call, Setup, installApi, localMode, notFound, page, projectView, serverMode, sessionAs, setup, STATUSES, taskView, tablesOf } from './helpers';
import { personalKeyBase, personalKeyCandidates } from '../lib/server/push';
import { pushLocks } from '../lib/server/push-lock';
import { resetIdentity } from '../lib/server/identity';

const sig = (c: Call) => `${c.method} ${c.path}`;
const ME = { id: 'u-nico', name: 'Nicolae Lupei' };

/** The routes every push needs: who am I, and a Personal project that is mine (or not there yet). */
const ownMembers = { items: [{ kind: 'user', subjectId: ME.id, name: 'x', role: 'admin' }], total: 1 };
const base = (extra: Record<string, any> = {}) => ({
    'GET /../sessions/current': sessionAs(ME.id, ME.name),
    'GET /projects/:key/members': ownMembers,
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
        expect(personalKeyBase('Ștefan')).toBe('STEFAN');
        expect(personalKeyBase('José Núñez')).toBe('JOSENUNE');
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
        // the project does not exist, so only the missing account id can stop the push
        const calls = installApi({ 'GET /../sessions/current': notFound(), 'GET /../auth/me': { username: 'root' }, 'GET /projects/ROOT': notFound(), 'POST /projects': personal('ROOT'), 'POST /tasks': taskView('ROOT-1') });
        const r = await s.harness.execute('todo push --yes');
        expect(r.exitCode).toBe(1);
        expect(r.stderr.join('\n')).toContain('--project KEY');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
        expect(calls.some((c) => c.path === '/projects/ROOT')).toBe(false);
    });

    it('shows what will be copied and does nothing without a confirmation when nobody can be asked', async () => {
        await addLocal('add One');
        const calls = installApi(personalRoutes());
        const r = await s.harness.execute('todo push');
        expect(r.exitCode).toBe(1);
        expect(tablesOf(s.harness)[0].rows[0].slice(0, 2)).toEqual(['1', 'One']);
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

    /** Pushes once (so the personal project is remembered), then adds a task for the next push. */
    async function rememberPersonal(): Promise<void> {
        await addLocal('add One');
        installApi(personalRoutes());
        await s.harness.execute('todo push --yes');
        await addLocal('add Two');
    }

    it('verifies the remembered project on every push by reading its members list, and reuses it when it is the account\'s own', async () => {
        await rememberPersonal();
        const calls = installApi(base({ 'GET /projects/NICOLAEL': personal('NICOLAEL'), 'POST /tasks': taskView('NICOLAEL-2', { reporter: { id: ME.id, name: ME.name } }) }));
        const r = await s.harness.execute('todo push --yes');
        expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL.');
        expect(calls.map(sig).filter((x) => x.startsWith('GET /projects/NICOLAEL'))).toContain('GET /projects/NICOLAEL/members');
        expect(calls.some((c) => c.method === 'POST' && c.path === '/projects')).toBe(false);
    });

    for (const [why, project, members] of [
        ['it is not private', personal('NICOLAEL', { private: false }), ownMembers],
        ['it is archived', personal('NICOLAEL', { archived: true }), ownMembers],
        ['the account is in it only through a group (member true, a group entry as admin)', personal('NICOLAEL', { member: true }), { items: [{ kind: 'group', subjectId: 'g-it', name: 'it', role: 'admin' }], total: 1 }],
        ['the account is a tasks:admin who sees it through a group as viewer (member true, role admin)', personal('NICOLAEL', { member: true, role: 'admin' }), { items: [{ kind: 'group', subjectId: 'g-it', name: 'it', role: 'viewer' }, { kind: 'user', subjectId: 'anna', name: 'anna', role: 'admin' }], total: 2 }],
        ['the account is a member but not an admin', personal('NICOLAEL', { role: 'member' }), { items: [{ kind: 'user', subjectId: ME.id, name: 'x', role: 'member' }], total: 1 }],
        ['the account is not in the members list (member false, an administrator of the plugin)', personal('NICOLAEL', { member: false }), { items: [{ kind: 'user', subjectId: 'anna', name: 'anna', role: 'admin' }], total: 1 }],
    ] as const) {
        it(`forgets the remembered project and creates a new one when ${why}`, async () => {
            await rememberPersonal();
            const calls = installApi(
                base({
                    'GET /projects/NICOLAEL': project,
                    'GET /projects/NICOLAEL/members': members,
                    'GET /projects/NICOLAEL2': notFound(),
                    'POST /projects': (c: Call) => personal(c.body.key),
                    'POST /tasks': taskView('NICOLAEL2-1', { reporter: { id: ME.id, name: ME.name } }),
                }),
            );
            const r = await s.harness.execute('todo push --yes');
            expect(r.output).toContain('Pushed 1 of 1 to NICOLAEL2.');
            expect(calls.find((c) => c.method === 'POST' && c.path === '/projects')!.body.key).toBe('NICOLAEL2');
        });
    }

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

    /** A Web Locks manager that grants a name to one holder at a time, and answers null to `ifAvailable` requests for a held name. */
    function fakeLocks() {
        const held = new Set<string>();
        const requests: Array<{ name: string; options: any }> = [];
        return {
            requests,
            request: async (name: string, options: any, cb: (lock: unknown) => Promise<any>) => {
                requests.push({ name, options });
                if (held.has(name)) return cb(null);
                held.add(name);
                try {
                    return await cb({ name });
                } finally {
                    held.delete(name);
                }
            },
        };
    }

    /** A project that holds every creation until `release()` is called. */
    function gatedProject() {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const routes = base({
            'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }),
            'POST /tasks': async (): Promise<any> => {
                await gate;
                return taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } });
            },
        });
        return { release, routes };
    }

    describe('one push at a time', () => {
        let original: () => any;
        beforeEach(() => (original = pushLocks.api));
        afterEach(() => (pushLocks.api = original));

        it('with Web Locks a second push is refused by the lock alone (no state mark is involved)', async () => {
            const locks = fakeLocks();
            pushLocks.api = () => locks;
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
            const first = s.harness.execute('todo push -p DEMO --yes');
            await new Promise((r) => setTimeout(r, 50));
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            expect((store.getState() as any).pushing).toBeUndefined();
            const second = await s.harness.execute('todo push -p DEMO --yes');
            expect(second.exitCode).toBe(1);
            expect(second.stderr.join('\n')).toContain('another push is running');
            release();
            expect((await first).output).toContain('Pushed 2 of 2 to DEMO.');
            expect(calls.filter((c) => c.method === 'POST').length).toBe(2);
            expect(locks.requests.length).toBe(2);
            expect(locks.requests.every((r) => r.options.ifAvailable === true && r.name === 'qodalis-todo-push:main|u-nico')).toBe(true);
        });

        it('with Web Locks a mark left in the state by a closed tab does not block the push', async () => {
            pushLocks.api = () => fakeLocks();
            await addLocal('add One');
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            store.updateState({ pushing: { 'main|u-nico': new Date().toISOString() } });
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } }) }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.output).toContain('Pushed 1 of 1 to DEMO.');
        });

        it('the lock is taken before anything is asked: a push waiting at the prompt holds the others off, and creates one project only', async () => {
            const locks = fakeLocks();
            pushLocks.api = () => locks;
            const interactive = setup(undefined, { interactive: true });
            await interactive.harness.execute('todo add One');
            await serverMode(interactive);
            let answer!: (yes: boolean) => void;
            const prompt = new Promise<boolean>((resolve) => (answer = resolve));
            const calls = installApi(personalRoutes());
            interactive.harness.setReaderResponses(prompt);
            const first = interactive.harness.execute('todo push');
            await new Promise((r) => setTimeout(r, 50));
            const second = await interactive.harness.execute('todo push --yes');
            expect(second.exitCode).toBe(1);
            expect(second.stderr.join('\n')).toContain('another push is running');
            answer(true);
            expect((await first).output).toContain('Pushed 1 of 1 to NICOLAEL.');
            expect(calls.filter((c) => c.method === 'POST' && c.path === '/projects').length).toBe(1);
        });

        it('the state is read again after the prompt: tasks another tab pushed meanwhile are not copied, and nothing is created', async () => {
            pushLocks.api = () => undefined;
            const interactive = setup(undefined, { interactive: true });
            await interactive.harness.execute('todo add One');
            await serverMode(interactive);
            let answer!: (yes: boolean) => void;
            const prompt = new Promise<boolean>((resolve) => (answer = resolve));
            const calls = installApi(personalRoutes());
            interactive.harness.setReaderResponses(prompt);
            const first = interactive.harness.execute('todo push');
            await new Promise((r) => setTimeout(r, 50));
            const store = (interactive.harness as any).stateStoreManager.getProcessorStateStore(interactive.processor);
            store.updateState({ todos: interactive.processor.getTodos().map((t) => ({ ...t, pushed: { server: 'main', account: ME.id, ref: 'NICOLAEL-1', at: new Date().toISOString(), fp: 'x' } })) });
            answer(true);
            const r = await first;
            expect(r.output).toContain('Nothing left to push');
            expect(calls.some((c) => c.method === 'POST')).toBe(false);
        });

        it('without Web Locks the mark in the state does the same, a mark older than 2 minutes is stale, and so is one dated in the future', async () => {
            pushLocks.api = () => undefined;
            await addLocal('add One');
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } }) }));
            store.updateState({ pushing: { 'main|u-nico': new Date(Date.now() - 30_000).toISOString() } });
            const busy = await s.harness.execute('todo push -p DEMO --yes');
            expect(busy.exitCode).toBe(1);
            expect(busy.stderr.join('\n')).toContain('another push is running');
            store.updateState({ pushing: { 'main|u-nico': new Date(Date.now() + 10 * 60_000).toISOString() } });
            const future = await s.harness.execute('todo push -p DEMO --yes');
            expect(future.output).toContain('Pushed 1 of 1 to DEMO.');
            await addLocal('add Two');
            store.updateState({ pushing: { 'main|u-nico': new Date(Date.now() - 3 * 60_000).toISOString() } });
            const stale = await s.harness.execute('todo push -p DEMO --yes');
            expect(stale.output).toContain('Pushed 1 of 1 to DEMO.');
            expect(((store.getState() as any).pushing ?? {})['main|u-nico']).toBeUndefined();
        });
    });

    describe('a lost answer', () => {
        const mark = (id: number, extra: Record<string, any> = {}) => {
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            store.updateState({ todos: s.processor.getTodos().map((t) => (t.id === id ? { ...t, ...extra } : t)) });
        };
        const sent = (at = new Date(), server = 'main', account = ME.id) => ({ sent: { server, account, at: at.toISOString() } });
        const mine = (ref: string, title: string, createdAt = new Date(Date.now() + 1000), reporter = ME.id) =>
            taskView(ref, { title, reporter: { id: reporter, name: 'x' }, createdAt: createdAt.toISOString() });
        const project = (extra: Record<string, any> = {}) =>
            base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': (c: Call) => taskView('DEMO-99', { title: c.body.title, reporter: { id: ME.id, name: ME.name } }), ...extra });
        const posted = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path === '/tasks').map((c) => c.body.title);

        it('adopts the one task that matches (same title, made by the account, after the mark), skipping those that do not', async () => {
            await addLocal('add Lost one', 'add Fresh');
            mark(1, sent());
            const calls = installApi(project({
                'GET /tasks': page([
                    mine('DEMO-1', 'Lost one', new Date(Date.now() + 1000), 'someone'),
                    mine('DEMO-2', 'Lost one', new Date('2020-01-01')),
                    mine('DEMO-3', 'Other title'),
                    mine('DEMO-7', 'Lost one'),
                ]),
            }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.output).toContain('Pushed 2 of 2 to DEMO.');
            expect(posted(calls)).toEqual(['Fresh']);
            expect(s.processor.getTodos().find((t) => t.id === 1)!.pushed!.ref).toBe('DEMO-7');
        });

        it('does not adopt a task another local task already claims: two local tasks with the same title', async () => {
            await addLocal('add Standup', 'add Standup');
            mark(1, { pushed: { server: 'main', account: ME.id, ref: 'DEMO-1', at: new Date().toISOString(), fp: JSON.stringify(['Standup', false, '']) } });
            mark(2, sent());
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-1', 'Standup')]), 'GET /tasks/DEMO-1': taskView('DEMO-1') }));
            const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
            expect(r.exitCode).toBe(1);
            expect(posted(calls)).toEqual([]);
            expect(r.stderr.join('\n')).toContain('may already exist on the server');
            expect(r.stderr.join('\n')).toContain('--resend');
            expect(s.processor.getTodos().find((t) => t.id === 2)!.pushed).toBeUndefined();
            // the one that is on the server is the only one removed
            expect(texts().length).toBe(1);
            expect(s.processor.getTodos()[0].id).toBe(2);
        });

        it('ignores a mark older than 10 minutes: no lookup, the task is created', async () => {
            await addLocal('add Old one');
            mark(1, sent(new Date(Date.now() - 11 * 60_000)));
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-5', 'Old one', new Date(Date.now() - 10 * 60_000))]) }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.exitCode).toBe(0);
            expect(posted(calls)).toEqual(['Old one']);
            expect(calls.some((c) => c.method === 'GET' && c.path === '/tasks')).toBe(false);
        });

        it('ignores a mark made for another server or account, and creates the task', async () => {
            await addLocal('add Elsewhere');
            mark(1, sent(new Date(), 'other'));
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-3', 'Elsewhere')]) }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.exitCode).toBe(0);
            expect(posted(calls)).toEqual(['Elsewhere']);
            expect(calls.some((c) => c.method === 'GET' && c.path === '/tasks')).toBe(false);
            await addLocal('add Someone else\'s');
            mark(2, sent(new Date(), 'main', 'u-other'));
            const again = installApi(project({ 'GET /tasks': page([mine('DEMO-4', 'Someone else\'s')]) }));
            await s.harness.execute('todo push -p DEMO --yes');
            expect(posted(again)).toEqual(['Someone else\'s']);
        });

        it('with more than one candidate it adopts none and creates none', async () => {
            await addLocal('add Twice');
            mark(1, sent());
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-5', 'Twice'), mine('DEMO-6', 'Twice')]) }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.exitCode).toBe(1);
            expect(posted(calls)).toEqual([]);
            expect(r.stderr.join('\n')).toContain('may already exist on the server');
        });

        it('with a fresh mark and no matching task on the server (the list was read) the task is created again', async () => {
            await addLocal('add Never arrived');
            mark(1, sent());
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-5', 'Other title')]) }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.exitCode).toBe(0);
            expect(posted(calls)).toEqual(['Never arrived']);
            expect(r.stderr.join('\n')).not.toContain('may already exist');
        });

        it('holds the task back when the project\'s list cannot be read', async () => {
            await addLocal('add Unsure');
            mark(1, sent());
            const calls = installApi(project({ 'GET /tasks': { status: 400, body: { error: 'invalid_field', message: 'bad query', field: 'q' } } }));
            const r = await s.harness.execute('todo push -p DEMO --yes');
            expect(r.exitCode).toBe(1);
            expect(posted(calls)).toEqual([]);
            expect(r.stderr.join('\n')).toContain('may already exist on the server');
            expect(s.processor.getTodos()[0].pushed).toBeUndefined();
        });

        it('--resend creates the tasks that were held back', async () => {
            await addLocal('add Held');
            mark(1, sent());
            const calls = installApi(project({ 'GET /tasks': page([mine('DEMO-5', 'Held'), mine('DEMO-6', 'Held')]) }));
            const held = await s.harness.execute('todo push -p DEMO --yes');
            expect(held.exitCode).toBe(1);
            expect(posted(calls)).toEqual([]);
            const r = await s.harness.execute('todo push -p DEMO --yes --resend');
            expect(r.exitCode).toBe(0);
            expect(posted(calls)).toEqual(['Held']);
            expect(s.processor.getTodos()[0].pushed!.ref).toBe('DEMO-99');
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
            expect(tablesOf(interactive.harness).some((t) => t.rows.some((row) => row.includes('Keep me')))).toBe(true);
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

        it('never removes tasks whose server ref is claimed by more than one local task', async () => {
            await addLocal('add Same', 'add Same');
            const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
            const fp = JSON.stringify(['Same', false, '']);
            store.updateState({ todos: s.processor.getTodos().map((t) => ({ ...t, pushed: { server: 'main', account: ME.id, ref: 'DEMO-1', at: new Date().toISOString(), fp } })) });
            installApi(base({ 'GET /tasks/DEMO-1': taskView('DEMO-1') }));
            const r = await s.harness.execute('todo push -p DEMO --yes --remove-local');
            expect(texts()).toEqual(['Same', 'Same']);
            expect([...r.stdout, ...r.stderr].join('\n')).toContain('claimed by more than one local task');
        });

        it('removes by id, ref and fingerprint: a task re-added under the same id during the prompt is kept', async () => {
            const interactive = setup(undefined, { interactive: true });
            await interactive.harness.execute('todo add Keep me');
            await serverMode(interactive);
            installApi(base({ 'GET /projects/DEMO': projectView('DEMO', { statuses: STATUSES }), 'POST /tasks': taskView('DEMO-1', { reporter: { id: ME.id, name: ME.name } }), 'GET /tasks/DEMO-1': taskView('DEMO-1') }));
            let answer!: (yes: boolean) => void;
            const second = new Promise<boolean>((resolve) => (answer = resolve));
            interactive.harness.setReaderResponses(true, second);
            const run = interactive.harness.execute('todo push -p DEMO --remove-local');
            await new Promise((r) => setTimeout(r, 80));
            const store = (interactive.harness as any).stateStoreManager.getProcessorStateStore(interactive.processor);
            // another tab removed task 1 and added a new one that got the same id
            store.updateState({ todos: [{ id: 1, text: 'A different task', completed: false, createdAt: new Date().toISOString() }] });
            answer(true);
            await run;
            expect(interactive.processor.getTodos().map((t) => t.text)).toEqual(['A different task']);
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
