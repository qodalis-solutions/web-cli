import { Setup, installApi, page, serverMode, sessionAs, setup, STATUSES, taskView } from './helpers';
import { resetIdentity } from '../lib/server/identity';

describe('the account that is signed in on the server', () => {
    let s: Setup;
    beforeEach(() => {
        resetIdentity();
        s = setup();
    });

    it('"todo use server" remembers which account chose the mode', async () => {
        installApi({ 'GET /my-work/count': { total: 0, totals: {} }, 'GET /../sessions/current': sessionAs('u-a', 'alice') });
        await s.harness.execute('todo use server');
        const state = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor).getState();
        expect(state.modeAccount).toBe('u-a');
    });

    it('another account on the same browser is told once, on its first server-mode command', async () => {
        installApi({ 'GET /my-work/count': { total: 0, totals: {} }, 'GET /../sessions/current': sessionAs('u-a', 'alice'), 'GET /tasks': page([]) });
        await s.harness.execute('todo use server');
        resetIdentity();
        installApi({ 'GET /../sessions/current': sessionAs('u-b', 'bob'), 'GET /tasks': page([]) });
        const first = await s.harness.execute('todo ls');
        expect(first.output).toContain('was chosen by another account');
        expect(first.output).toContain('bob');
        const second = await s.harness.execute('todo ls');
        expect(second.output).not.toContain('was chosen by another account');
    });

    it('the same account is not told anything, and a mode chosen without a known account sends no extra request', async () => {
        installApi({ 'GET /my-work/count': { total: 0, totals: {} }, 'GET /../sessions/current': sessionAs('u-a', 'alice'), 'GET /tasks': page([]) });
        await s.harness.execute('todo use server');
        const same = await s.harness.execute('todo ls');
        expect(same.output).not.toContain('another account');
        const plain = setup();
        await serverMode(plain);
        const calls = installApi({ 'GET /tasks': page([taskView('DEMO-1')]) });
        await plain.harness.execute('todo ls');
        expect(calls.map((c) => c.path)).toEqual(['/tasks']);
        expect(STATUSES.length).toBe(6);
    });
});
