import { CliTestHarness } from '@qodalis/cli-testing';
import { CliServerManager } from '../lib/cli-server-manager';

// ---------------------------------------------------------------------------
// Server commands with sub-commands, through the executor
// ---------------------------------------------------------------------------
describe('CliCommandExecutor with server sub-commands', () => {
    async function run(line: string, commands: any[]) {
        const harness = new CliTestHarness();
        const registry = harness.registry;
        const sent: any[] = [];
        const connection: any = {
            connected: true,
            capabilities: { streaming: false },
            commands,
            connect: async () => undefined,
            stopHealthCheck: () => undefined,
            startHealthCheck: () => undefined,
            execute: async (cmd: any) => {
                sent.push(cmd);
                return { exitCode: 0, outputs: [] };
            },
        };
        const manager = new CliServerManager(registry);
        manager.connections.set('rb', connection);
        await manager.reconnect('rb');
        await harness.execute(line);
        return { sent };
    }

    const accounts = [
        {
            command: 'accounts',
            description: 'Accounts',
            processors: [
                { command: 'list', description: 'List' },
                { command: 'show', description: 'Show', parameters: [{ name: 'json', type: 'boolean', description: 'json' }] },
            ],
        },
    ];

    const cases: [string, string[], string[], Record<string, unknown>][] = [
        ['rb:accounts list', ['list'], [], {}],
        ['accounts list', ['list'], [], {}],
        ['accounts show a@b.c', ['show'], ['a@b.c'], {}],
        ['rb:accounts show a@b.c --json', ['show'], ['a@b.c'], { json: true }],
        ['accounts', [], [], {}],
    ];
    for (const [line, chain, positionals, args] of cases) {
        it(`sends "${line}" with its sub-command path`, async () => {
            const { sent } = await run(line, accounts);
            expect(sent.length).toBe(1);
            expect(sent[0].command).toBe('accounts');
            expect(sent[0].chainCommands).toEqual(chain);
            expect(sent[0].positionals).toEqual(positionals);
            expect(sent[0].args).toEqual(args);
        });
    }
});
