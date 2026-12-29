import { CliServerManager } from '@qodalis/cli-server/internals';
import { CliTestHarness } from '@qodalis/cli-testing';

/** A connection whose `data saved update` declares (or not) the option `version`, as the engine's proxy sees it. */
class Connection {
    connected = true;
    capabilities: any = {};
    readonly config = { name: 'srv', url: 'http://srv' };
    readonly sent: any[] = [];
    readonly commands: any[];
    constructor(parameters: any[]) {
        this.commands = [{ command: 'data', description: 'd', processors: [{ command: 'saved', description: 's', processors: [{ command: 'update', description: 'u', parameters }] }] }];
    }
    async connect(): Promise<void> {}
    stopHealthCheck(): void {}
    startHealthCheck(): void {}
    async execute(command: any): Promise<any> {
        this.sent.push(command);
        return { exitCode: 0, outputs: [{ type: 'text', value: 'ran' }] };
    }
}

const VERSION = { name: 'version', description: 'The version you read', required: false, type: 'number' };
const EXPECTED = { name: 'expected-version', description: 'The version you read', required: false, type: 'number' };

async function run(parameters: any[], line: string): Promise<{ output: string; sent: any[] }> {
    const harness = new CliTestHarness();
    const connection = new Connection(parameters);
    const manager = new CliServerManager(harness.registry);
    manager.connections.set('srv', connection as any);
    harness.registerService('cli-server-manager' as any, manager as any);
    await manager.reconnect('srv');
    const result = await harness.execute(line);
    return { output: result.output, sent: connection.sent };
}

describe('the engine and --version on a server command (data saved update --version <n>)', () => {
    it('WITHOUT a declared version option the engine answers --version itself (the command has no version) and never sends the request', async () => {
        const r = await run([], 'srv:data saved update s1 --version 3');
        expect(r.sent.length).toBe(0);
        expect(r.output).toBe('This command has no version.');
    });

    it('with the option declared (as the live server does, type number) the request goes out, version as a number', async () => {
        const r = await run([VERSION], 'srv:data saved update s1 --version 3');
        expect(r.sent.length).toBe(1);
        expect(r.sent[0].args.version).toBe(3);
        const eq = await run([VERSION], 'srv:data saved update s1 --version=3');
        expect(eq.sent.length).toBe(1);
        expect(eq.sent[0].args.version).toBe(3);
    });

    it('-v is the engine\'s alias of --version: swallowed too when nothing is declared', async () => {
        const r = await run([], 'srv:data saved update s1 -v 3');
        expect(r.sent.length).toBe(0);
    });

    it('an option named expected-version always goes through', async () => {
        const r = await run([EXPECTED], 'srv:data saved update s1 --expected-version 3');
        expect(r.sent.length).toBe(1);
        expect(r.sent[0].args['expected-version']).toBe(3);
    });
});

import { CommandRig } from './server-command-rig';
import { Rig, json } from './automation-rig';

const SAVED = { id: 's1', name: 'nightly', description: 'd', source: 'main', language: 'sql', query: 'SELECT 1', shared: false, ownerId: 'u', ownerName: 'root', createdAt: 'x', updatedAt: 'y', version: 3 };

describe('data saved update: --expected-version (and --version, kept)', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    for (const flag of ['--expected-version 5', '--version 5']) {
        for (const [declared, sent] of [[['version'], 'version'], [['expected-version', 'version'], 'expected-version']] as const) {
            it(`${flag} reaches the server command as --${sent} when it lists ${declared.join(' and ')}`, async () => {
                const command = new CommandRig({ declare: { 'saved update': [...declared] } });
                rig = command;
                command.answer('saved show', { body: SAVED }).answer('saved update', { body: { ...SAVED, version: 6 } });
                const result = await command.run(`data saved update nightly --description new ${flag} --json`);
                expect(result.exitCode).toBe(0);
                const call = command.callsOf('saved update')[0];
                expect(call.rawArgs[sent]).toBe('5');
                expect(call.rawArgs[sent === 'version' ? 'expected-version' : 'version']).toBeUndefined();
            });
        }

        it(`${flag} is the version of the PUT on the REST fallback`, async () => {
            rig = new Rig();
            rig.on('GET', '/saved-queries/s1', json(SAVED));
            rig.on('PUT', '/saved-queries/s1', json({ ...SAVED, version: 6 }));
            const result = await rig.run(`data saved update s1 --description new ${flag} --json`);
            expect(result.exitCode).toBe(0);
            expect(rig.callsTo('/saved-queries/s1', 'PUT')[0].body.version).toBe(5);
        });
    }
});

describe('saved queries found by name through the server command', () => {
    for (const body of [{ error: 'Unknown saved query.', errorCode: 'not_found' }, { error: 'Unknown saved query.' }]) {
    it(`\`saved show <name>\` answering ${JSON.stringify(body)} is a 404 (by its code; by its text only without a code): the plugin then finds it in the list`, async () => {
        const command = new CommandRig();
        command
            .answer('saved show', (call) => (call.positionals[0] === 's1' ? { body: SAVED } : { body, exit: 1 }))
            .answer('saved list', { body: { items: [SAVED], total: 1 } })
            .answer('saved update', { body: { ...SAVED, version: 4 } });
        const result = await command.run('data saved update nightly --description new --json');
        expect(result.exitCode).toBe(0);
        expect(command.callsOf('saved update')[0].positionals).toEqual(['s1']);
        command.dispose();
    });
    }

    it('a failure with query_failed keeps its code and exits 1; a message with no code that merely mentions unknown is not a 404 when a code is present', async () => {
        const command = new CommandRig();
        command.answer('query', { body: { error: 'Unknown column x', errorCode: 'query_failed' }, exit: 1 });
        const result = await command.run('data query main "select x" --json');
        expect(result.exitCode).toBe(1);
        expect(command.json(result).errorCode).toBe('query_failed');
        command.dispose();
    });
});
