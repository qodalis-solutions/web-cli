import { Call, Setup, installApi, page, projectView, serverMode, setup, taskView } from './helpers';

const ctx = (tokens: string[]) => ({ tokens, tokenIndex: tokens.length - 1, token: tokens[tokens.length - 1] }) as any;

describe('todo completion', () => {
    let s: Setup;
    let now: number;

    beforeEach(() => {
        s = setup();
        now = 1_000_000;
        s.provider.now = () => now;
    });

    it('completes local ids in local mode without a request, as before', async () => {
        const calls = installApi({});
        await s.harness.execute('todo add one');
        await s.harness.execute('todo add two');
        await s.harness.execute('todo done 1');
        expect(await s.provider.getCompletions(ctx(['todo', 'done', '']))).toEqual(['2']);
        expect(await s.provider.getCompletions(ctx(['todo', 'rm', '']))).toEqual(['1', '2']);
        expect(calls.length).toBe(0);
    });

    describe('server mode', () => {
        beforeEach(async () => {
            await serverMode(s);
            await s.harness.execute('todo use'); // initializes the plugin: it follows the stored mode
        });

        it('completes the refs of my open tasks and keeps them for a short time', async () => {
            const calls = installApi({ 'GET /tasks': page([taskView('DEMO-1'), taskView('DEMO-2'), taskView('OPS-7')]) });
            expect(await s.provider.getCompletions(ctx(['todo', 'done', 'D']))).toEqual(['DEMO-1', 'DEMO-2']);
            expect(calls[0].query).toEqual({ assignee: 'me', category: 'open', sort: 'due', size: '100' });
            expect(await s.provider.getCompletions(ctx(['todo', 'show', 'o']))).toEqual(['OPS-7']);
            expect(calls.length).toBe(1);
            now += 31_000;
            await s.provider.getCompletions(ctx(['todo', 'edit', '']));
            expect(calls.length).toBe(2);
        });

        it('completes the refs for every command that takes a task', async () => {
            installApi({ 'GET /tasks': page([taskView('DEMO-1')]) });
            for (const verb of ['rm', 'done', 'toggle', 'edit', 'show', 'move', 'assign', 'comment']) {
                expect(await s.provider.getCompletions(ctx(['todo', verb, '']))).toEqual(['DEMO-1']);
            }
            expect(await s.provider.getCompletions(ctx(['todo', 'add', '']))).toEqual([]);
            expect(await s.provider.getCompletions(ctx(['todo', 'done', 'DEMO-1', '']))).toEqual([]);
        });

        it('completes project keys for board and after --project / -p', async () => {
            const calls = installApi({ 'GET /projects': page([projectView('DEMO'), projectView('OPS')]) });
            expect(await s.provider.getCompletions(ctx(['todo', 'board', '']))).toEqual(['DEMO', 'OPS']);
            expect(await s.provider.getCompletions(ctx(['todo', 'add', 'x', '--project', 'o']))).toEqual(['OPS']);
            expect(await s.provider.getCompletions(ctx(['todo', 'ls', '-p', '']))).toEqual(['DEMO', 'OPS']);
            expect(calls.length).toBe(1);
        });

        it('gives nothing, quickly, when the request fails, and does not ask again for a few seconds', async () => {
            const calls = installApi({ 'GET /tasks': { network: 'Failed to fetch' } });
            expect(await s.provider.getCompletions(ctx(['todo', 'done', '']))).toEqual([]);
            expect(await s.provider.getCompletions(ctx(['todo', 'done', '']))).toEqual([]);
            expect(calls.length).toBe(1);
            now += 6_000;
            await s.provider.getCompletions(ctx(['todo', 'done', '']));
            expect(calls.length).toBe(2);
        });

        it('gives nothing for an error status', async () => {
            installApi({ 'GET /tasks': { status: 403, body: { error: 'forbidden', message: 'x' } } });
            expect(await s.provider.getCompletions(ctx(['todo', 'done', '']))).toEqual([]);
        });

        it('does not hold the prompt for a slow server', async () => {
            jasmine.clock().install();
            try {
                spyOn(window, 'fetch').and.returnValue(new Promise<Response>(() => {}));
                const pending = s.provider.getCompletions(ctx(['todo', 'done', ''])) as Promise<string[]>;
                jasmine.clock().tick(1_600);
                expect(await pending).toEqual([]);
            } finally {
                jasmine.clock().uninstall();
            }
        });

        it('shares one request between two completions at once', async () => {
            const calls = installApi({ 'GET /tasks': page([taskView('DEMO-1')]) });
            const [a, b] = await Promise.all([s.provider.getCompletions(ctx(['todo', 'done', ''])), s.provider.getCompletions(ctx(['todo', 'show', '']))]);
            expect(a).toEqual(['DEMO-1']);
            expect(b).toEqual(['DEMO-1']);
            expect(calls.length).toBe(1);
        });

        it('sends the signed-in session headers', async () => {
            const calls = installApi({ 'GET /tasks': page([]) });
            await s.provider.getCompletions(ctx(['todo', 'done', '']));
            expect((calls[0] as Call).headers['Authorization']).toBe('Bearer t0');
        });
    });

    it('completes the modes and the connected servers for "todo use"', async () => {
        installApi({});
        const two = setup([{ name: 'alpha' }, { name: 'beta' }, { name: 'off', connected: false }]);
        expect(await two.provider.getCompletions(ctx(['todo', 'use', '']))).toEqual(['server', 'local']);
        expect(await two.provider.getCompletions(ctx(['todo', 'use', 's']))).toEqual(['server']);
        expect(await two.provider.getCompletions(ctx(['todo', 'use', 'server', '']))).toEqual(['alpha', 'beta']);
    });

    it('ignores other commands', async () => {
        installApi({});
        expect(await s.provider.getCompletions(ctx(['ls', '']))).toEqual([]);
    });
});
