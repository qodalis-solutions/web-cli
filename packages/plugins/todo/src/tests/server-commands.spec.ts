import { Call, Setup, installApi, notFound, page, projectView, resetNow, serverMode, setNow, setup, STATUSES, taskView, tablesOf } from './helpers';

const sig = (c: Call) => `${c.method} ${c.path}`;

describe('server mode commands', () => {
    let s: Setup;

    beforeEach(async () => {
        s = setup();
    });

    afterEach(() => resetNow());

    describe('local mode', () => {
        it('sends no request at all for the local commands', async () => {
            const calls = installApi({});
            for (const line of ['todo add buy milk', 'todo ls', 'todo done 1', 'todo toggle 1', 'todo edit 1 other', 'todo rm 1', 'todo ls --pending']) {
                await s.harness.execute(line);
            }
            expect(calls.length).toBe(0);
        });

        it('refuses a server-only command and names "todo use server"', async () => {
            const calls = installApi({});
            for (const verb of ['show', 'move', 'assign', 'comment', 'board', 'projects']) {
                const r = await s.harness.execute(`todo ${verb} DEMO-1`);
                expect(r.exitCode).toBe(1);
                expect(r.stderr.join('\n')).toContain('todo use server');
            }
            expect(calls.length).toBe(0);
        });

        it('keeps the engine\'s refusal of free words after "todo ls" in local mode', async () => {
            await s.harness.execute('todo add one');
            const r = await s.harness.execute('todo ls foo');
            expect(r.exitCode).toBe(-1);
            expect(r.stderr.join('\n')).toContain('Command not found: todo ls foo');
            expect(r.output).not.toContain('one');
            const ok = await s.harness.execute('todo ls --pending');
            expect(ok.output).toContain('one');
        });

        it('keeps the local list working after a trip through server mode', async () => {
            installApi({ 'GET /my-work/count': { total: 0, totals: {} } });
            await s.harness.execute('todo add first');
            await s.harness.execute('todo use server');
            await s.harness.execute('todo use local');
            const r = await s.harness.execute('todo ls');
            expect(r.output).toContain('first');
        });
    });

    describe('ls', () => {
        beforeEach(async () => serverMode(s));

        it('lists my open tasks by due date and says how many', async () => {
            setNow(2026, 12, 28);
            const calls = installApi({
                'GET /tasks': page([
                    taskView('DEMO-1', { title: 'Late one', dueAt: '2026-12-27T00:00:00.000Z', priority: 'high' }),
                    taskView('DEMO-2', { title: 'Soon', dueAt: '2026-12-29T00:00:00.000Z', assignees: [{ id: 'u1', name: 'ann' }] }),
                    taskView('DEMO-3', { title: 'Finished late', dueAt: '2026-12-20T00:00:00.000Z', status: STATUSES[4] }),
                ]),
            });
            const r = await s.harness.execute('todo ls');
            expect(r.exitCode).toBe(0);
            expect(calls.map(sig)).toEqual(['GET /tasks', 'GET /my-work/count']);
            expect(calls[0].query).toEqual({ assignee: 'me', category: 'open', sort: 'due' });
            expect(tablesOf(s.harness)[0].headers).toEqual(['Ref', 'Title', 'Status', 'Priority', 'Assignees', 'Labels', 'Due']);
            expect(tablesOf(s.harness)[0].rows[0]).toEqual(['DEMO-1', 'Late one', 'To do', 'high', '', '', 'yesterday (overdue)']);
            expect(tablesOf(s.harness)[0].rows[1][6]).toBe('tomorrow');
            const t = tablesOf(s.harness)[0];
            expect(t.columns.find((c) => c.header === 'Title')).toEqual({ header: 'Title', truncate: 'end' });
            expect(t.columns.find((c) => c.header === 'Labels').optional).toBeTrue();
            expect(t.columns.find((c) => c.header === 'Ref').optional).toBeFalsy();
            expect(t.raw[0][2]).toEqual({ text: 'To do', status: 'pending' });
            expect(t.raw[0][6]).toEqual({ text: 'yesterday (overdue)', status: 'error' });
            // a done task is never overdue
            expect(tablesOf(s.harness)[0].rows[2][6]).toBe('8 days ago');
            expect(r.output).toContain('3 of 3 tasks');
        });

        it('takes free words as the text to search for', async () => {
            const calls = installApi({ 'GET /tasks': page([]) });
            await s.harness.execute('todo ls login page');
            expect(calls[0].query['q']).toBe('login page');
        });

        it('labels the days from the server\'s today and keeps it for a short time', async () => {
            setNow(2026, 12, 28);
            const calls = installApi({
                'GET /tasks': page([taskView('DEMO-1', { dueAt: '2026-12-28T00:00:00.000Z' }), taskView('DEMO-2', { dueAt: '2026-12-30T00:00:00.000Z' })]),
                'GET /my-work/count': { total: 0, totals: {}, timeZone: 'Pacific/Kiritimati', today: '2026-12-29' },
            });
            const r = await s.harness.execute('todo ls');
            expect(tablesOf(s.harness)[0].rows.map((x) => x[6])).toEqual(['yesterday (overdue)', 'tomorrow']);
            await s.harness.execute('todo ls');
            expect(calls.filter((c) => c.path === '/my-work/count').length).toBe(1);
        });

        it('falls back to the terminal\'s day when the server does not say its day (older server)', async () => {
            setNow(2026, 12, 28);
            installApi({
                'GET /tasks': page([taskView('DEMO-1', { dueAt: '2026-12-29T00:00:00.000Z' })]),
                'GET /my-work/count': { total: 0, totals: {} },
            });
            const r = await s.harness.execute('todo ls');
            expect(tablesOf(s.harness)[0].rows[0][6]).toBe('tomorrow');
        });

        it('still lists when the count cannot be read', async () => {
            setNow(2026, 12, 28);
            installApi({
                'GET /tasks': page([taskView('DEMO-1', { dueAt: '2026-12-29T00:00:00.000Z' })]),
                'GET /my-work/count': { network: 'down' },
            });
            const r = await s.harness.execute('todo ls');
            expect(r.exitCode).toBe(0);
            expect(tablesOf(s.harness)[0].rows[0][6]).toBe('tomorrow');
        });

        it('passes every filter as the server command does', async () => {
            const calls = installApi({ 'GET /tasks': page([]) });
            await s.harness.execute('todo ls --project demo --status "in progress" -l bug --assignee @ann --priority high --pending --overdue --page 2 --size 10 --sort -priority --q login');
            expect(calls[0].query).toEqual({
                project: 'DEMO',
                status: 'in progress',
                label: 'bug',
                assignee: 'ann',
                priority: 'high',
                category: 'open',
                due: 'overdue',
                sort: '-priority',
                page: '2',
                size: '10',
                q: 'login',
            });
        });

        it('--all drops "mine" and "open"; --completed asks for done tasks; --due passes a day filter', async () => {
            const calls = installApi({ 'GET /tasks': page([]) });
            await s.harness.execute('todo ls --all');
            await s.harness.execute('todo ls --completed');
            await s.harness.execute('todo ls --all --due week');
            await s.harness.execute('todo ls --status review');
            expect(calls.map((c) => c.query)).toEqual([
                { sort: 'due' },
                { assignee: 'me', category: 'done', sort: 'due' },
                { due: 'week', sort: 'due' },
                { status: 'review', assignee: 'me', sort: 'due' },
            ]);
        });

        it('refuses --pending with --completed without a request', async () => {
            const calls = installApi({});
            const r = await s.harness.execute('todo ls --pending --completed');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('exclude each other');
            expect(calls.length).toBe(0);
        });

        it('an unknown option is an error with exit code 1 and no request', async () => {
            const calls = installApi({});
            const r = await s.harness.execute('todo ls --asignee');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('unknown option --asignee');
            // with a value too: the engine passes the words on to the plugin
            const withValue = await s.harness.execute('todo ls --asignee ann');
            expect(withValue.exitCode).toBe(1);
            expect(withValue.stderr.join('\n')).toContain('unknown option --asignee');
            expect(calls.length).toBe(0);
        });

        it('shows the page and how to get the next one', async () => {
            installApi({ 'GET /tasks': page([taskView('DEMO-1'), taskView('DEMO-2')], 45) });
            const r = await s.harness.execute('todo ls --size 2');
            expect(r.output).toContain('2 of 45 tasks (page 1; next: --page 2');
            const second = await s.harness.execute('todo ls --size 2 --page 3');
            expect(second.output).toContain('(page 3; next: --page 4');
        });

        it('prints the answer as JSON with --json', async () => {
            const body = page([taskView('DEMO-1')]);
            installApi({ 'GET /tasks': body });
            const r = await s.harness.execute('todo ls --json');
            expect(JSON.parse(r.stdout[0])).toEqual(body);
            expect(tablesOf(s.harness).length).toBe(0);
        });

        it('says so when there is nothing', async () => {
            installApi({ 'GET /tasks': page([]) });
            const r = await s.harness.execute('todo ls');
            expect(r.output).toContain('No tasks.');
        });

        it('fails with exit code 1 and names "todo use local" when the server cannot be reached', async () => {
            installApi({ 'GET /tasks': { network: 'Failed to fetch' } });
            const r = await s.harness.execute('todo ls');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Cannot reach "main"');
            expect(r.stderr.join('\n')).toContain('todo use local');
            expect(r.output).not.toContain('No tasks');
        });

        it('never falls back to the local list when the server fails', async () => {
            installApi({ 'GET /tasks': { status: 503, body: { error: 'unavailable', message: 'down' } } });
            await s.harness.execute('todo use local');
            await s.harness.execute('todo add secret local task');
            await serverMode(s);
            const r = await s.harness.execute('todo ls');
            expect(r.exitCode).toBe(1);
            expect(r.output).not.toContain('secret local task');
            expect(r.stderr.join('\n')).toContain('todo use local');
        });

        it('names "todo use local" for 401, 403 and a missing plugin', async () => {
            let reply: any;
            installApi({ 'GET /tasks': () => reply });
            const replies: Array<[any, string]> = [
                [{ status: 401, body: { error: 'unauthorized', message: 'x' } }, 'Not signed in'],
                [{ status: 403, body: { error: 'forbidden', message: 'x' } }, 'tasks:use'],
                [{ status: 404, body: { error: 'Not found' } }, 'has no tasks plugin'],
            ];
            for (const [r, text] of replies) {
                reply = r;
                const out = await s.harness.execute('todo ls');
                expect(out.exitCode).toBe(1);
                expect(out.stderr.join('\n')).toContain(text);
                expect(out.stderr.join('\n')).toContain('todo use local');
            }
        });

        it('fails with a message naming "todo use local" when the stored server is no longer connected', async () => {
            const calls = installApi({});
            const gone = setup([{ name: 'other' }]);
            await serverMode(gone, 'main');
            const r = await gone.harness.execute('todo ls');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Server "main" is not connected');
            expect(r.stderr.join('\n')).toContain('todo use local');
            expect(calls.length).toBe(0);
        });
    });

    describe('add', () => {
        beforeEach(async () => serverMode(s));

        const routes = () => ({
            'GET /projects/DEMO/labels': page([{ id: 'l-bug', name: 'Bug' }, { id: 'l-ui', name: 'UI' }]),
            'GET /projects/DEMO/statuses': page(STATUSES),
            'POST /tasks': (c: Call) => taskView('DEMO-9', { title: c.body.title, dueAt: c.body.dueAt ? `${c.body.dueAt.slice(0, 10)}T00:00:00.000Z` : null }),
        });

        it('creates a task with every option as the server command does', async () => {
            const calls = installApi(routes());
            const r = await s.harness.execute('todo add "Fix the login" -p demo -a @ann -a bob -l bug,ui --due 2026-12-30 --priority p2 --status review --description "More text" --parent demo-2');
            expect(r.exitCode).toBe(0);
            const post = calls.find((c) => c.method === 'POST')!;
            expect(post.path).toBe('/tasks');
            expect(post.body).toEqual({
                project: 'DEMO',
                title: 'Fix the login',
                description: 'More text',
                priority: 'high',
                assignees: ['ann', 'bob'],
                labels: ['l-bug', 'l-ui'],
                statusId: 's-review',
                dueAt: '2026-12-30',
                parentId: 'DEMO-2',
            });
            expect(r.output).toContain('Created DEMO-9: Fix the login (due 2026-12-30)');
        });

        it('sends the due text exactly as typed and shows the day the server answered', async () => {
            setNow(2026, 12, 28, 23, 50);
            const calls = installApi({
                ...routes(),
                'POST /tasks': (c: Call) => taskView('DEMO-9', { title: c.body.title, dueAt: '2027-01-05T00:00:00.000Z' }),
            });
            const r = await s.harness.execute('todo add one -p DEMO --due Tomorrow');
            await s.harness.execute('todo add two -p DEMO --due +3d');
            await s.harness.execute('todo add three -p DEMO --due fri');
            await s.harness.execute('todo add four -p DEMO --due 2026-12-30T23:15-08:00');
            expect(calls.filter((c) => c.method === 'POST').map((c) => c.body.dueAt)).toEqual(['Tomorrow', '+3d', 'fri', '2026-12-30T23:15-08:00']);
            expect(r.output).toContain('(due 2027-01-05)');
        });

        it('shows the server\'s message for a due text it refuses', async () => {
            const calls = installApi({
                'POST /tasks': { status: 400, body: { error: 'invalid_field', message: 'dueAt must be a date (2026-12-30), a word (today, tomorrow, fri, +3d) or null', field: 'dueAt' } },
            });
            const r = await s.harness.execute('todo add x -p DEMO --due nonsense');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('dueAt must be a date (2026-12-30), a word (today, tomorrow, fri, +3d) or null (dueAt)');
            expect(calls.length).toBe(1);
        });

        it('refuses a bad priority without sending anything', async () => {
            const calls = installApi(routes());
            const b = await s.harness.execute('todo add x -p DEMO --priority huge');
            expect(b.exitCode).toBe(1);
            expect(b.stderr.join('\n')).toContain('priority must be one of');
            expect(calls.filter((c) => c.method === 'POST').length).toBe(0);
        });

        it('uses the only project that can be written to when -p is missing', async () => {
            const calls = installApi({
                ...routes(),
                'GET /projects': page([projectView('DEMO'), projectView('OLD', { archived: true }), projectView('RO', { role: 'viewer' })]),
            });
            const r = await s.harness.execute('todo add Something');
            expect(r.exitCode).toBe(0);
            expect(calls.find((c) => c.method === 'POST')!.body.project).toBe('DEMO');
        });

        it('asks for -p when there are several projects', async () => {
            installApi({ 'GET /projects': page([projectView('DEMO'), projectView('OPS')]) });
            const r = await s.harness.execute('todo add Something');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('name the project with -p KEY (DEMO, OPS)');
        });

        it('says a project is missing when the server answers 404, without the hint to go local', async () => {
            installApi({ 'POST /tasks': notFound() });
            const r = await s.harness.execute('todo add x -p NOPE');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Project NOPE was not found');
        });

        it('shows what the server refused', async () => {
            installApi({ 'POST /tasks': { status: 400, body: { error: 'invalid_field', message: 'title is too long', field: 'title' } } });
            const r = await s.harness.execute('todo add x -p DEMO');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('title is too long (title)');
        });

        it('needs a title', async () => {
            installApi({});
            const r = await s.harness.execute('todo add -p DEMO --due today');
            expect(r.exitCode).not.toBe(0);
        });
    });

    describe('edit', () => {
        beforeEach(async () => serverMode(s));

        it('reads the task, then writes the changes on its version', async () => {
            const calls = installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1', { version: 7 }),
                'GET /projects/DEMO/labels': page([{ id: 'l-bug', name: 'Bug' }, { id: 'l-ui', name: 'UI' }]),
                'PUT /tasks/DEMO-1': (c: Call) => taskView('DEMO-1', { title: c.body.title, version: 8 }),
            });
            const r = await s.harness.execute('todo edit demo-1 "Better title" --due +2d --priority urgent -l +ui -bug -a +@ann -@bob');
            expect(r.exitCode).toBe(0);
            const put = calls.find((c) => c.method === 'PUT')!;
            expect(put.body).toEqual({
                title: 'Better title',
                priority: 'urgent',
                dueAt: '+2d',
                addAssignees: ['ann'],
                removeAssignees: ['bob'],
                addLabels: ['l-ui'],
                removeLabels: ['l-bug'],
                expectedVersion: 7,
            });
            expect(r.output).toContain('Updated DEMO-1: Better title');
        });

        it('clears the due date with --due none', async () => {
            const calls = installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1'), 'PUT /tasks/DEMO-1': taskView('DEMO-1') });
            for (const word of ['none', 'clear', '-']) {
                calls.length = 0;
                await s.harness.execute(`todo edit DEMO-1 --due ${word}`);
                expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ dueAt: null, expectedVersion: 3 });
            }
            calls.length = 0;
            await s.harness.execute('todo edit DEMO-1 --due fri');
            expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ dueAt: 'fri', expectedVersion: 3 });
        });

        it('says there is nothing to change', async () => {
            const calls = installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1') });
            const r = await s.harness.execute('todo edit DEMO-1');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('nothing to change');
            expect(calls.some((c) => c.method === 'PUT')).toBe(false);
        });

        it('tries again on the newer version after a conflict', async () => {
            let n = 0;
            const calls = installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1', { version: 3 }),
                'PUT /tasks/DEMO-1': (c: Call) => {
                    n++;
                    return n === 1 ? { status: 409, body: { error: 'conflict', message: 'it was changed by someone else', task: taskView('DEMO-1', { version: 4 }) } } : taskView('DEMO-1', { version: 5, title: 'T' });
                },
            });
            const r = await s.harness.execute('todo edit DEMO-1 T');
            expect(r.exitCode).toBe(0);
            expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body.expectedVersion)).toEqual([3, 4]);
        });

        it('gives a readable message when the conflicts do not stop', async () => {
            installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1'),
                'PUT /tasks/DEMO-1': { status: 409, body: { error: 'conflict', message: 'it was changed by someone else', task: taskView('DEMO-1', { version: 9 }) } },
            });
            const r = await s.harness.execute('todo edit DEMO-1 T');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Task DEMO-1 was changed by someone else meanwhile');
        });

        it('says a task is missing for a 404', async () => {
            installApi({ 'GET /tasks/DEMO-1': notFound() });
            const r = await s.harness.execute('todo edit DEMO-1 T');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Task DEMO-1 was not found');
            expect(r.stderr.join('\n')).not.toContain('todo use local');
        });
    });

    describe('done, toggle, move, assign, comment', () => {
        beforeEach(async () => serverMode(s));

        it('done moves the task to the first done status', async () => {
            const calls = installApi({
                'GET /projects/DEMO/statuses': page(STATUSES),
                'POST /tasks/DEMO-1/move': taskView('DEMO-1', { status: STATUSES[4] }),
            });
            const r = await s.harness.execute('todo done demo-1');
            expect(calls.map(sig)).toEqual(['GET /projects/DEMO/statuses', 'POST /tasks/DEMO-1/move']);
            expect(calls[1].body).toEqual({ statusId: 's-done' });
            expect(r.output).toContain('DEMO-1 is done (Done)');
        });

        it('done reads the project of a task given by id', async () => {
            const calls = installApi({
                'GET /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2': taskView('DEMO-1'),
                'GET /projects/DEMO/statuses': page(STATUSES),
                'POST /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2/move': taskView('DEMO-1', { status: STATUSES[4] }),
            });
            await s.harness.execute('todo done 0ed2f64b-c743-4999-9f01-61646a8daab2');
            expect(calls.map(sig)).toEqual(['GET /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2', 'GET /projects/DEMO/statuses', 'POST /tasks/0ed2f64b-c743-4999-9f01-61646a8daab2/move']);
        });

        it('toggle sends a done task back to the first todo status and any other to done', async () => {
            let status: any = STATUSES[4];
            const calls = installApi({
                'GET /tasks/DEMO-1': () => taskView('DEMO-1', { status }),
                'GET /projects/DEMO/statuses': page(STATUSES),
                'POST /tasks/DEMO-1/move': (c: Call) => taskView('DEMO-1', { status: STATUSES.find((x) => x.id === c.body.statusId) }),
            });
            const a = await s.harness.execute('todo toggle DEMO-1');
            expect(a.output).toContain('DEMO-1 is now Backlog');
            status = STATUSES[2];
            const b = await s.harness.execute('todo toggle DEMO-1');
            expect(b.output).toContain('DEMO-1 is now Done');
            expect(calls.filter((c) => c.method === 'POST').map((c) => c.body.statusId)).toEqual(['s-backlog', 's-done']);
        });

        it('move matches the status name ignoring case, spaces, dashes and underscores', async () => {
            const calls = installApi({
                'GET /projects/DEMO/statuses': page(STATUSES),
                'POST /tasks/DEMO-1/move': taskView('DEMO-1', { status: STATUSES[2] }),
            });
            const r = await s.harness.execute('todo move DEMO-1 in-progress');
            expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ statusId: 's-progress' });
            expect(r.output).toContain('DEMO-1 moved to In progress');
            const bad = await s.harness.execute('todo move DEMO-1 nowhere');
            expect(bad.exitCode).toBe(1);
            expect(bad.stderr.join('\n')).toContain('nowhere is not a status of DEMO (Backlog, To do');
        });

        it('assign adds people, or replaces them with --only', async () => {
            const calls = installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1'),
                'PUT /tasks/DEMO-1': taskView('DEMO-1', { assignees: [{ id: '2', name: 'bob' }, { id: '1', name: 'ann' }] }),
            });
            const r = await s.harness.execute('todo assign DEMO-1 @ann,@bob');
            expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ addAssignees: ['ann', 'bob'], expectedVersion: 3 });
            expect(r.output).toContain('DEMO-1 is assigned to ann, bob');
            await s.harness.execute('todo assign DEMO-1 @ann --only');
            expect(calls.filter((c) => c.method === 'PUT')[1].body).toEqual({ assignees: ['ann'], expectedVersion: 3 });
            const none = await s.harness.execute('todo assign DEMO-1');
            expect(none.exitCode).toBe(1);
        });

        it('comment posts the text', async () => {
            const calls = installApi({ 'POST /tasks/DEMO-1/comments': { id: 'c1', author: { id: '1', name: 'root' }, body: 'hi @ann', createdAt: 'x' } });
            const r = await s.harness.execute('todo comment DEMO-1 "hi @ann"');
            expect(calls[0].body).toEqual({ body: 'hi @ann' });
            expect(r.output).toContain('Commented on DEMO-1');
        });

        it('a 404 on move is a missing task', async () => {
            installApi({ 'GET /projects/DEMO/statuses': page(STATUSES), 'POST /tasks/DEMO-1/move': notFound() });
            const r = await s.harness.execute('todo move DEMO-1 done');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('Task DEMO-1 was not found');
        });
    });

    describe('rm', () => {
        beforeEach(async () => serverMode(s));

        it('refuses without --yes when nobody can be asked', async () => {
            const calls = installApi({});
            const r = await s.harness.execute('todo rm DEMO-1');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('add --yes to confirm');
            expect(calls.length).toBe(0);
        });

        it('deletes on the version it reads with --yes', async () => {
            const calls = installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1', { version: 6 }), 'DELETE /tasks/DEMO-1': { status: 204 } });
            const r = await s.harness.execute('todo rm DEMO-1 --yes');
            expect(calls.map(sig)).toEqual(['GET /tasks/DEMO-1', 'DELETE /tasks/DEMO-1']);
            expect(calls[1].query).toEqual({ expectedVersion: '6' });
            expect(r.output).toContain('DEMO-1 is deleted.');
        });

        it('asks first when a person is there, and does nothing on no', async () => {
            const interactive = setup(undefined, { interactive: true });
            await serverMode(interactive);
            const calls = installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1'), 'DELETE /tasks/DEMO-1': { status: 204 } });
            interactive.harness.setReaderResponses(false);
            const no = await interactive.harness.execute('todo rm DEMO-1');
            expect(no.output).toContain('Cancelled.');
            expect(calls.length).toBe(0);
            interactive.harness.setReaderResponses(true);
            const yes = await interactive.harness.execute('todo rm DEMO-1');
            expect(yes.output).toContain('DEMO-1 is deleted.');
            expect(calls.map(sig)).toEqual(['GET /tasks/DEMO-1', 'DELETE /tasks/DEMO-1']);
        });

        it('does not know --all in server mode', async () => {
            const r = await s.harness.execute('todo rm --all');
            installApi({});
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('unknown option --all');
        });

        it('reports a conflict readably', async () => {
            installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1'),
                'DELETE /tasks/DEMO-1': { status: 409, body: { error: 'conflict', message: 'x', task: taskView('DEMO-1') } },
            });
            const r = await s.harness.execute('todo rm DEMO-1 --yes');
            expect(r.exitCode).toBe(1);
            expect(r.stderr.join('\n')).toContain('was changed by someone else');
        });
    });

    describe('show, board, projects', () => {
        beforeEach(async () => serverMode(s));

        it('show prints the fields, the description and the comments', async () => {
            setNow(2026, 12, 28);
            const calls = installApi({
                'GET /tasks/DEMO-1': taskView('DEMO-1', { description: 'Long text', dueAt: '2026-12-31T00:00:00.000Z', priority: 'high', labels: [{ id: 'l', name: 'bug' }], assignees: [{ id: '1', name: 'ann' }] }),
                'GET /tasks/DEMO-1/comments': page([{ id: 'c1', author: { id: '1', name: 'ann' }, body: 'First\nline', createdAt: '2026-12-22T09:30:00.000Z' }], 1),
            });
            const r = await s.harness.execute('todo show demo-1');
            expect(calls.map(sig)).toEqual(['GET /tasks/DEMO-1', 'GET /tasks/DEMO-1/comments', 'GET /my-work/count']);
            expect(r.output).toContain('DEMO-1  Task DEMO-1');
            // the status badge carries its symbol in the plain text
            expect(r.output).toMatch(/Status: \S+ To do/);
            expect(r.output).toContain('Due: 2026-12-31 (in 3 days)');
            expect(r.output).toContain('Long text');
            expect(s.harness.views.find((v) => v.kind === 'keyValue')).toBeDefined();
            expect(tablesOf(s.harness)[0].rows[0]).toEqual(['ann', '2026-12-22 09:30', 'First line']);
        });

        it('show prints JSON with the comments', async () => {
            installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1'), 'GET /tasks/DEMO-1/comments': page([]) });
            const r = await s.harness.execute('todo show DEMO-1 --json');
            const body = JSON.parse(r.stdout[0]);
            expect(body.ref).toBe('DEMO-1');
            expect(body.comments).toEqual({ items: [], total: 0 });
        });

        it('show cleans control characters out of text from the server', async () => {
            installApi({ 'GET /tasks/DEMO-1': taskView('DEMO-1', { title: 'Evil\u001b[2Jtitle' }), 'GET /tasks/DEMO-1/comments': page([]) });
            const r = await s.harness.execute('todo show DEMO-1');
            expect(r.output).not.toContain('\u001b');
        });

        it('board stacks the columns with their counts on a narrow terminal', async () => {
            const calls = installApi({
                'GET /projects/DEMO/board': {
                    project: { id: 'p', key: 'DEMO', name: 'Demo', archived: false },
                    statuses: STATUSES.map((st, i) => ({ ...st, total: i === 0 ? 120 : 1, items: i === 2 ? [] : [taskView(`DEMO-${i + 1}`, { priority: 'high' })] })),
                },
            });
            const r = await s.harness.execute('todo board demo');
            expect(calls.map(sig)).toEqual(['GET /projects/DEMO/board']);
            expect(r.stdout).toContain('Backlog (120)');
            expect(r.stdout).toContain('In progress (1)');
            expect(r.stdout.join('\n')).toContain('+119 more');
            expect(r.stdout.join('\n')).toContain('DEMO-2 Task DEMO-2');
        });

        it('board uses the only project when none is named, and -p works', async () => {
            const calls = installApi({
                'GET /projects': page([projectView('DEMO')]),
                'GET /projects/DEMO/board': { project: { id: 'p', key: 'DEMO', name: 'Demo', archived: false }, statuses: [] },
            });
            await s.harness.execute('todo board');
            await s.harness.execute('todo board -p demo');
            expect(calls.map(sig)).toEqual(['GET /projects', 'GET /projects/DEMO/board', 'GET /projects/DEMO/board']);
        });

        it('projects lists them, with archived ones on request', async () => {
            const calls = installApi({ 'GET /projects': page([projectView('DEMO'), projectView('OLD', { archived: true, private: true })]) });
            const r = await s.harness.execute('todo projects --archived --page 2 --size 5');
            expect(calls[0].query).toEqual({ size: '5', archived: 'all', page: '2' });
            expect(tablesOf(s.harness)[0].rows[0]).toEqual(['DEMO', 'Project DEMO', 'admin', '3', '5', 'public', 'active']);
            expect(tablesOf(s.harness)[0].rows[1][5]).toBe('private');
            expect(tablesOf(s.harness)[0].raw[0][6]).toEqual({ text: 'active', status: 'success' });
            expect(tablesOf(s.harness)[0].raw[1][6]).toEqual({ text: 'archived', status: 'off' });
            expect(tablesOf(s.harness)[0].options.footer).toBe('2 of 2 projects');
            expect(r.output).toContain('2 of 2 projects');
            await s.harness.execute('todo projects');
            expect(calls[1].query).toEqual({ size: '100' });
        });

        it('every server command refuses an unknown option', async () => {
            const calls = installApi({});
            for (const line of ['todo show DEMO-1 --nope', 'todo board --nope', 'todo projects --nope', 'todo add x --nope', 'todo edit DEMO-1 --nope', 'todo done DEMO-1 --nope', 'todo move DEMO-1 x --nope', 'todo assign DEMO-1 @a --nope', 'todo comment DEMO-1 x --nope']) {
                const r = await s.harness.execute(line);
                expect(r.exitCode).toBe(1, line);
                expect(r.stderr.join('\n')).toContain('unknown option --nope');
            }
            expect(calls.length).toBe(0);
        });
    });
});
