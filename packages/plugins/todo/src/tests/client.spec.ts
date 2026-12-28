import { ICliServerAuthService_TOKEN } from '@qodalis/cli-core';
import { todoModule } from '../public-api';
import { TasksApiError, TasksClient, TasksNetworkError } from '../lib/server/tasks-client';
import { installApi, setup } from './helpers';

describe('tasks client', () => {
    it('builds the URL from the server and the tasks prefix, drops empty query values and encodes refs', async () => {
        const calls = installApi({ 'GET /tasks': { items: [], total: 0 } });
        const client = new TasksClient('main', 'https://main.test/', () => ({ Authorization: 'Bearer x' }));
        await client.listTasks({ project: 'DEMO', q: 'a b&c', page: undefined, size: '' });
        expect(calls[0].url).toBe('https://main.test/api/v1/qcli/tasks/tasks?project=DEMO&q=a+b%26c');
        expect(calls[0].headers['Authorization']).toBe('Bearer x');
    });

    it('reads the headers again for every request, so a refreshed token is used', async () => {
        const calls = installApi({ 'GET /my-work/count': { total: 0, totals: {} } });
        let token = 'one';
        const client = new TasksClient('main', 'https://main.test', () => ({ Authorization: `Bearer ${token}` }));
        await client.myWorkCount();
        token = 'two';
        await client.myWorkCount();
        expect(calls.map((c) => c.headers['Authorization'])).toEqual(['Bearer one', 'Bearer two']);
    });

    it('uses the terminal\'s server auth service for the headers when there is one', async () => {
        const calls = installApi({ 'GET /tasks': { items: [], total: 0 } });
        const s = setup([{ name: 'main', headers: { Authorization: 'Bearer config' } }]);
        s.harness.registerService(ICliServerAuthService_TOKEN, { getHeaders: (name: string) => ({ Authorization: `Bearer session-of-${name}` }) });
        const store = (s.harness as any).stateStoreManager.getProcessorStateStore(s.processor);
        store.updateState({ mode: 'server', server: 'main' });
        await s.harness.execute('todo ls');
        expect(calls[0].headers['Authorization']).toBe('Bearer session-of-main');
    });

    it('turns an error answer into a TasksApiError with its code, field and body', async () => {
        installApi({ 'GET /tasks/X-1': { status: 409, body: { error: 'conflict', message: 'changed', task: { ref: 'X-1' } } }, 'GET /tasks/X-2': { status: 404, body: { error: 'not_found', message: 'not found' } } });
        const client = new TasksClient('main', 'https://main.test', () => ({}));
        const conflict = await client.getTask('X-1').catch((e) => e);
        expect(conflict instanceof TasksApiError).toBe(true);
        expect(conflict.status).toBe(409);
        expect(conflict.currentTask).toEqual({ ref: 'X-1' });
        const missing = await client.getTask('X-2').catch((e) => e);
        expect(missing.isTaskNotFound).toBe(true);
        const absent = await client.getTask('X-3').catch((e) => e);
        expect(absent.status).toBe(404);
        expect(absent.isTaskNotFound).toBe(false);
    });

    it('turns a failed request into a TasksNetworkError', async () => {
        installApi({ 'GET /tasks': { network: 'Failed to fetch' } });
        const client = new TasksClient('main', 'https://main.test', () => ({}));
        const error = await client.listTasks({}).catch((e) => e);
        expect(error instanceof TasksNetworkError).toBe(true);
    });

    it('answers nothing for a 204', async () => {
        installApi({ 'DELETE /tasks/X-1': { status: 204 } });
        const client = new TasksClient('main', 'https://main.test', () => ({}));
        expect(await client.deleteTask('X-1', 4)).toBeUndefined();
    });
});

describe('todo module and help', () => {
    it('registers the local plugin and the server commands as one tree', async () => {
        const { CliTestHarness } = await import('@qodalis/cli-testing');
        const harness = new CliTestHarness();
        harness.registerProcessors(todoModule.processors!);
        const root = harness.registry.processors.find((p) => p.command === 'todo')!;
        expect(root.processors!.map((p) => p.command)).toEqual(['ls', 'add', 'edit', 'done', 'toggle', 'rm', 'use', 'push', 'show', 'delete', 'move', 'assign', 'comment', 'board', 'projects']);
        const lines: string[] = [];
        const writer = { writeln: (t = '') => void lines.push(t), wrapInColor: (t: string) => t };
        (root as any).writeDescription({ writer, translator: { t: (_k: string, d: string) => d } });
        expect(lines.join('\n')).toContain('todo use');
        expect(lines.join('\n')).toContain('Server mode');
    });

    it('registers in either order', async () => {
        const { CliTestHarness } = await import('@qodalis/cli-testing');
        const harness = new CliTestHarness();
        harness.registerProcessors([...todoModule.processors!].reverse());
        const root = harness.registry.processors.find((p) => p.command === 'todo')!;
        expect(root.processors!.length).toBe(15);
    });

    it('has the translations of the new descriptions in the language packs\' keys', () => {
        expect(Object.keys(todoModule.translations!['de'])).toContain('cli.todo.description');
    });
});
