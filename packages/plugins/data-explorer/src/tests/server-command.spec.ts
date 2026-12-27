import { CommandRig, ServerAnswer, ServerCall, SERVER_TREE, registerServerWithoutData } from './server-command-rig';
import { CliServerManager, CliTestHarness } from '@qodalis/cli';
import { CliDataExplorerCommandProcessor } from '../lib/processors/cli-data-explorer-command-processor';
import { Rig, json, makeSource } from './automation-rig';

/** The REST-shaped bodies the server's `data ... --json` prints, small but valid for what the plugin reads. */
const RESULT = { success: true, source: 'main', language: 'sql', defaultOutputFormat: 'table', executionTime: 2, columns: ['id', 'name'], columnTypes: ['integer', 'text'], rows: [[1, 'Ada']], rowCount: 1, truncated: false, error: null };
const SAVED = { id: 's1', name: 'nightly', description: 'd', source: 'main', language: 'sql', query: 'SELECT 1', parameters: { n: 5 }, shared: false, ownerId: 'u', ownerName: 'root', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', version: 3 };
const TOKEN = 'tok-1';
const CONFIRMATION = {
    ...RESULT,
    success: false,
    columns: null,
    rows: [],
    rowCount: 0,
    error: 'This request changes data and needs confirmation',
    errorCode: 'confirmation_required',
    confirmation: { token: TOKEN, statements: [{ statement: 'DELETE FROM users WHERE id = 5', kind: 'delete', object: 'users', estimatedRows: 1 }] },
};

interface Case {
    /** What a person or program types. */
    line: string;
    /** The sub-command of the server's `data` command it must run. */
    path: string;
    answer: ServerAnswer['body'];
    /** The words after the sub-command, as the server command reads them. */
    positionals: string[];
    /** The options the server command must have received (value of each, `true` for a bare flag). */
    flags?: Record<string, string | string[] | true>;
    /** Option names the server command must NOT have received (the plugin's own). */
    without?: string[];
    /** The plugin prints its own wrapper instead of the server's body (export to the terminal): what it must hold. */
    own?: (printed: any) => void;
}

const CASES: Case[] = [
    { line: 'data sources', path: 'sources', answer: [makeSource()], positionals: [] },
    { line: 'data schema --source main', path: 'schema', answer: { source: 'main', tables: [] }, positionals: ['main'], without: ['source', 'server'] },
    { line: 'data objects --source main --q user --namespace public --page 2 --size 10', path: 'objects', answer: { source: 'main', items: [], total: 0 }, positionals: ['main'], flags: { search: 'user', namespace: 'public', page: '2', size: '10' }, without: ['source', 'q', 'output'] },
    { line: 'data describe "order items" --source main', path: 'describe', answer: { source: 'main', object: { name: 'order items', type: 'table' }, fields: [], indexes: [], references: [], properties: {} }, positionals: ['main', 'order items'] },
    { line: 'data count orders --source main', path: 'count', answer: { source: 'main', object: 'orders', count: 4, estimated: false }, positionals: ['main', 'orders'] },
    { line: 'data browse orders --source main --sort created:desc --size 20 --page 3', path: 'browse', answer: { ...RESULT, size: 20, page: 3, total: 1 }, positionals: ['main', 'orders'], flags: { sort: 'created', desc: true, size: '20', page: '3' }, without: ['fields'] },
    { line: 'data query "SELECT id, name FROM t WHERE id > @n" --source main --param n:number=10 --param who=Ada', path: 'query', answer: RESULT, positionals: ['main', 'SELECT id, name FROM t WHERE id > @n'], flags: { param: ['n:number=10', 'who=Ada'] }, without: ['source', 'params'] },
    { line: 'data explain "SELECT 1" --source main', path: 'explain', answer: { source: 'main', format: 'text', text: 'Seq Scan', raw: 'Seq Scan' }, positionals: ['main', 'SELECT 1'] },
    { line: 'data cancel run-1', path: 'cancel', answer: { success: true, requestId: 'run-1', cancelled: true }, positionals: ['run-1'] },
    { line: 'data relations --source main --namespace sales --q ord --limit 50', path: 'relations', answer: { source: 'main', truncated: false, total: 0, objects: [], relations: [] }, positionals: ['main'], flags: { namespace: 'sales', search: 'ord', limit: '50' }, without: ['format'] },
    { line: 'data access --source main --refresh --size 20', path: 'access', answer: { source: 'main', account: { name: 'app' }, server: 'x', readOnlySource: false, summary: { read: 'all', write: 'none', ddl: 'none', admin: 'no' }, objects: { items: [], total: 0 }, notes: [] }, positionals: ['main'], flags: { refresh: true, size: '20' } },
    { line: 'data saved list --source main --scope mine --q night', path: 'saved list', answer: { items: [SAVED], total: 1 }, positionals: [], flags: { scope: 'mine', source: 'main', search: 'night' } },
    { line: 'data saved show s1', path: 'saved show', answer: SAVED, positionals: ['s1'] },
    { line: 'data saved save report "SELECT 2" --source main --description d --shared', path: 'saved create', answer: SAVED, positionals: ['report', 'SELECT 2'], flags: { source: 'main', description: 'd', shared: true } },
    { line: 'data export "SELECT 1" --format csv --stdout --source main', path: 'export', answer: { source: 'main', format: 'csv', rows: 1, truncated: false, maxRows: 10000, content: 'a\n1\n' }, positionals: ['main', 'SELECT 1'], flags: { format: 'csv', 'max-rows': '10000' }, without: ['stdout', 'out'], own: (j) => expect(j).toEqual(jasmine.objectContaining({ success: true, format: 'csv', rows: 1, limitReached: false, content: 'a\n1\n' })) },
];

describe('data through the server data command: every sub-command is passed to it', () => {
    let rig: CommandRig;
    afterEach(() => rig?.dispose());

    for (const c of CASES) {
        it(`${c.line} runs data ${c.path} --json on the server, not a REST route, and prints its answer`, async () => {
            rig = new CommandRig();
            rig.answer(c.path, { body: c.answer });
            const result = await rig.run(`${c.line} --json`);
            const calls: ServerCall[] = rig.callsOf(c.path);
            expect(calls.length).withContext('server calls').toBeGreaterThan(0);
            const call = calls[calls.length - 1];
            expect(call.positionals).toEqual(c.positionals);
            expect(call.rawCommand).toMatch(/^srv:data /);
            expect(call.rawCommand).toMatch(/ --json$/);
            for (const [name, value] of Object.entries(c.flags ?? {})) {
                if (value === true) expect(call.rawCommand).withContext(name).toMatch(new RegExp(`--${name}( |$)`));
                else expect(call.rawArgs[name]).withContext(name).toEqual(value);
            }
            for (const name of c.without ?? []) {
                expect(call.rawArgs[name]).withContext(`${name} must stay in the plugin`).toBeUndefined();
                expect(call.rawCommand).not.toMatch(new RegExp(`--${name}( |$)`));
            }
            expect(rig.calls.length).withContext('REST calls').toBe(0);
            expect(result.exitCode).toBe(0);
            // `--json` of the plugin is the server command's `--json`: one line, the same value
            if (c.own) c.own(rig.json(result));
            else expect(rig.json(result)).toEqual(JSON.parse(JSON.stringify(c.answer)));
        });
    }

    it('the tree of the server command is covered (every sub-command of the document has a case or a named reason)', () => {
        const covered = new Set(CASES.map((c) => c.path));
        // update and delete are in the saved-query specs below; saved run is `saved show` + `query` (below)
        const elsewhere = new Set(['saved update', 'saved delete', 'saved run']);
        for (const path of SERVER_TREE.map((p) => p.join(' '))) {
            expect(covered.has(path) || elsewhere.has(path)).withContext(path).toBeTrue();
        }
    });

    it('saved update, delete and run go through saved show, saved update, saved delete and query', async () => {
        rig = new CommandRig();
        rig.answer('saved show', { body: SAVED }).answer('saved update', { body: { ...SAVED, description: 'new', version: 4 } }).answer('saved delete', { body: { success: true, id: 's1' } }).answer('query', { body: RESULT });
        const update = await rig.run('data saved update nightly --description new --json');
        expect(update.exitCode).toBe(0);
        const call = rig.callsOf('saved update')[0];
        expect(call.positionals).toEqual(['s1']);
        expect(call.rawArgs['version']).toBe('3');
        expect(call.rawArgs['description']).toBe('new');
        expect(rig.json(update).version).toBe(4);

        rig.serverCalls.length = 0;
        const deleted = await rig.run('data saved delete nightly --yes --json');
        expect(deleted.exitCode).toBe(0);
        expect(rig.callsOf('saved delete')[0].positionals).toEqual(['s1']);

        rig.serverCalls.length = 0;
        const run = await rig.run('data saved run nightly --json');
        expect(run.exitCode).toBe(0);
        expect(rig.callsOf('query')[0].positionals).toEqual(['main', 'SELECT 1']);
        expect(rig.callsOf('query')[0].rawArgs['param']).toBe('n:number=5');
        expect(rig.calls.length).toBe(0);
    });

    it('typed --param values reach the server command as name:type=value, exact numbers untouched', async () => {
        rig = new CommandRig();
        rig.answer('query', { body: RESULT });
        await rig.run('data query "SELECT @a, @b, @c, @d, @e" --source main --param a:integer=9007199254740993 --param b:decimal=12345678901234567890.25 --param c:bool=true --param d:null --param e:json=[1,2] --json');
        const params = rig.callsOf('query')[0].rawArgs['param'] as string[];
        expect(params).toEqual(['a:integer=9007199254740993', 'b:decimal=12345678901234567890.25', 'c:boolean=true', 'd:null', 'e:json=[1,2]']);
    });

    it('the human view is the plugin\'s own table (not the server\'s text), and --raw, --fields and the masking tag stay in the plugin', async () => {
        rig = new CommandRig({ sources: [makeSource({ masking: 'strict' } as any)] });
        rig.answer('browse', { body: { ...RESULT, columns: ['id', 'name'], size: 50, page: 1, total: 1 } });
        const result = await rig.run('data browse orders --source main --fields name');
        expect(result.exitCode).toBe(0);
        expect(result.tables[0].headers).toEqual(['name']);
        expect(rig.callsOf('browse')[0].rawCommand).not.toContain('--fields');
        const sources = await rig.run('data sources');
        expect(sources.output).toContain('masked (strict)');
    });

    it('relations --format mermaid and dot are rendered by the plugin from the server answer; --format is never forwarded', async () => {
        rig = new CommandRig();
        rig.answer('relations', {
            body: {
                source: 'main',
                truncated: false,
                total: 2,
                objects: [
                    { name: 'orders', label: 'orders', type: 'table', fields: [{ name: 'id', type: 'int', key: 'PK' }, { name: 'customer_id', type: 'int' }] },
                    { name: 'customers', label: 'customers', type: 'table', fields: [{ name: 'id', type: 'int', key: 'PK' }] },
                ],
                relations: [{ name: 'fk', from: { object: 'orders', fields: ['customer_id'] }, to: { object: 'customers', fields: ['id'] } }],
            },
        });
        const mermaid = await rig.run('data relations --source main --format mermaid');
        expect(mermaid.stdout.join('\n')).toContain('erDiagram');
        expect(mermaid.stdout.join('\n')).toContain('orders');
        const dot = await rig.run('data relations --source main --format dot');
        expect(dot.stdout.join('\n')).toContain('digraph');
        for (const call of rig.callsOf('relations')) expect(call.rawCommand).not.toContain('--format');
    });
});

describe('data through the server data command: the confirmation flow', () => {
    let rig: CommandRig;
    afterEach(() => rig?.dispose());

    const confirmingServer = (r: CommandRig): void => {
        r.answer('query', (call) => (call.rawArgs['confirm'] === TOKEN ? { body: { ...RESULT, columns: null, rows: [], rowCount: 0, affectedRows: 1 } } : { body: CONFIRMATION, exit: 2 }));
    };

    it('exit code 2 with a confirmation: a script without --yes stops with exit 2 and the details, nothing re-run', async () => {
        rig = new CommandRig();
        confirmingServer(rig);
        const result = await rig.run('data query "DELETE FROM users WHERE id = 5" --source main --json');
        expect(result.exitCode).toBe(2);
        expect(rig.json(result).errorCode).toBe('confirmation_required');
        expect(rig.json(result).confirmation.token).toBe(TOKEN);
        expect(rig.callsOf('query').length).toBe(1);
        const human = await rig.run('data query "DELETE FROM users WHERE id = 5" --source main');
        expect(human.exitCode).toBe(2);
        expect(rig.prompts).toEqual([]);
        expect(human.output + human.stderr.join('\n')).toContain('DELETE');
    });

    it('--yes does the two calls without asking: the second carries --confirm <token> and the same text', async () => {
        rig = new CommandRig();
        confirmingServer(rig);
        const result = await rig.run('data query "DELETE FROM users WHERE id = 5" --source main --yes --json');
        expect(result.exitCode).toBe(0);
        const calls = rig.callsOf('query');
        expect(calls.length).toBe(2);
        expect(calls[0].rawArgs['confirm']).toBeUndefined();
        expect(calls[1].rawArgs['confirm']).toBe(TOKEN);
        expect(calls[1].positionals).toEqual(calls[0].positionals);
        expect(calls[1].rawCommand).not.toContain('--yes');
        expect(rig.prompts).toEqual([]);
        expect(rig.calls.length).toBe(0);
    });

    it('at the prompt a person sees the details and is asked: yes re-runs with --confirm, no runs nothing', async () => {
        rig = new CommandRig();
        confirmingServer(rig);
        rig.interactive = true;
        rig.harness.setReaderResponses(true);
        const yes = await rig.run('data query "DELETE FROM users WHERE id = 5" --source main');
        expect(rig.prompts).toEqual(['readConfirm']);
        expect(yes.output).toContain('This will change data:');
        expect(yes.exitCode).toBe(0);
        expect(rig.callsOf('query')[1].rawArgs['confirm']).toBe(TOKEN);

        rig.serverCalls.length = 0;
        rig.harness.setReaderResponses(false);
        const no = await rig.run('data query "DELETE FROM users WHERE id = 5" --source main');
        expect(rig.callsOf('query').length).toBe(1);
        expect(no.exitCode).toBe(1);
        expect(no.stderr.join('\n')).toContain('Not run.');
    });

    it('the plugin never forwards --yes: the server command refuses it', async () => {
        rig = new CommandRig();
        confirmingServer(rig);
        await rig.run('data query "DELETE FROM users" --source main --yes --json');
        for (const call of rig.callsOf('query')) {
            expect(call.rawArgs['yes']).toBeUndefined();
            expect(call.rawCommand).not.toMatch(/--yes|-y\b/);
        }
    });

    it('a token the server no longer accepts is reported with exit 2, not retried in a loop', async () => {
        rig = new CommandRig();
        rig.answer('query', { body: CONFIRMATION, exit: 2 });
        const result = await rig.run('data query "DELETE FROM users" --source main --yes --json');
        expect(result.exitCode).toBe(2);
        expect(rig.callsOf('query').length).toBe(2);
    });
});

describe('data through the server data command: failures, exit codes and the automation contract', () => {
    let rig: CommandRig;
    afterEach(() => rig?.dispose());

    it('a refusal of the server command (exit 1) is one JSON line of the server\'s own body, exit 1', async () => {
        rig = new CommandRig();
        const refusal = { ...RESULT, success: false, columns: null, rows: [], rowCount: 0, error: 'read-only', errorCode: 'read_only' };
        rig.answer('query', { body: refusal, exit: 1 });
        const result = await rig.run('data query "DELETE FROM t" --source main --json');
        expect(result.exitCode).toBe(1);
        expect(rig.json(result)).toEqual(refusal);
    });

    it('an {error, errorCode} failure keeps its code (unknown_source -> exit 1)', async () => {
        rig = new CommandRig();
        rig.answer('objects', { body: { error: "Unknown data source 'x'", errorCode: 'unknown_source' }, exit: 1 });
        const result = await rig.run('data objects --source main --json');
        expect(result.exitCode).toBe(1);
        expect(rig.json(result).errorCode).toBe('unknown_source');
    });

    it('the gate\'s plain text 403 (no data:query) is a forbidden failure with exit 1', async () => {
        rig = new CommandRig();
        rig.answer('sources', { text: 'forbidden: missing permission data:query', exit: 1 });
        const result = await rig.run('data sources --json');
        expect(result.exitCode).toBe(1);
        expect(rig.json(result).errorCode).toBe('forbidden');
    });

    it('context.run and process.data work on a call into the plugin, as for any other command', async () => {
        rig = new CommandRig();
        rig.answer('query', { body: RESULT });
        const result = await rig.run('data query "SELECT 1" --source main --json');
        expect(result.data.rowCount).toBe(1);
    });

    it('a masked or restricted source keeps the plugin\'s restriction hint', async () => {
        rig = new CommandRig();
        rig.answer('query', { body: { ...RESULT, success: false, rows: [], rowCount: 0, error: 'Column ssn is masked', errorCode: 'masked_column' }, exit: 1 });
        const result = await rig.run('data query "SELECT ssn FROM t" --source main');
        expect(result.exitCode).toBe(1);
        expect(result.stderr.join('\n')).toContain('Column ssn is masked');
        expect(result.output + result.stdout.join('\n')).toContain('simpler');
    });
});

describe('data through the server data command: the alias, several servers and servers without the command', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('data-explorer is the same tree: it runs the server command too', async () => {
        const commandRig = new CommandRig();
        rig = commandRig;
        commandRig.answer('query', { body: RESULT });
        const viaAlias = await commandRig.run('data-explorer query "SELECT 1" --source main --json');
        const viaData = await commandRig.run('data query "SELECT 1" --source main --json');
        expect(viaAlias.exitCode).toBe(0);
        expect(commandRig.json(viaAlias)).toEqual(commandRig.json(viaData));
        expect(commandRig.callsOf('query').length).toBe(2);
        expect(commandRig.calls.length).toBe(0);
        expect(commandRig.harness.registry.findProcessor('data-explorer', [])).toBe(commandRig.harness.registry.findProcessor('data', []));
    });

    it('the description names data as the command to use and data-explorer as the old name', async () => {
        rig = new CommandRig();
        const root = rig.harness.registry.describe({ locale: 'en' }).find((c) => c.name === 'data')!;
        expect(root.aliases).toEqual(['data-explorer']);
        expect(root.description).toContain('old name');
        const hint = await rig.run('data-explorer query --json');
        expect(hint.exitCode).toBe(1);
    });

    it('--server names the server: its data command is the one that runs (srv2:data), the other is not called', async () => {
        const commandRig = new CommandRig({ serverName: 'srv' });
        rig = commandRig;
        // a second server with its own data command
        const second: ServerCall[] = [];
        commandRig.harness.registerProcessor({
            command: 'srv2:data',
            processors: [
                {
                    command: 'sources',
                    acceptsRawInput: true,
                    processCommand: async (command: any, context: any) => {
                        second.push({ path: ['sources'], positionals: [], rawArgs: {}, rawCommand: command.rawCommand, aborted: () => false });
                        context.writer.writeln(JSON.stringify([makeSource({ name: 'other' })]));
                    },
                },
            ],
            processCommand: async () => undefined,
        } as any);
        commandRig.harness.registerService('cli-server-manager' as any, {
            connections: new Map<string, any>([
                ['srv', { connected: true, commands: [commandRig.descriptor] }],
                ['srv2', { connected: true, commands: [{ command: 'data', processors: [{ command: 'sources' }] }] }],
            ]),
        });
        commandRig.servers.push({ name: 'srv2', url: 'http://srv2' });
        const result = await commandRig.run('data sources --server srv2 --json');
        expect(commandRig.json(result)[0].name).toBe('other');
        expect(second.length).toBe(1);
        expect(second[0].rawCommand).toMatch(/^srv2:data sources/);
        expect(commandRig.callsOf('sources').length).toBe(0);
        expect(commandRig.calls.length).toBe(0);
        // without --server: the CLI's preferred server (the first here)
        const first = await commandRig.run('data sources --json');
        expect(commandRig.callsOf('sources').length).toBe(1);
        expect(commandRig.json(first)[0].name).toBe('main');
    });

    it('with several servers a bare data goes to the one the CLI prefers (its default), like the proxy', async () => {
        const plain = new Rig({ sources: [makeSource({ name: 'rest-one' })] });
        rig = plain;
        plain.servers.splice(0, plain.servers.length, { name: 'old', url: 'http://srv' }, { name: 'new', url: 'http://new' });
        const seen: string[] = [];
        plain.harness.registerProcessor({
            command: 'new:data',
            processors: [
                {
                    command: 'sources',
                    acceptsRawInput: true,
                    processCommand: async (command: any, context: any) => {
                        seen.push(command.rawCommand);
                        context.writer.writeln(JSON.stringify([makeSource({ name: 'from-command' })]));
                    },
                },
            ],
            processCommand: async () => undefined,
        } as any);
        plain.harness.registerService('cli-server-manager' as any, {
            preferredServer: () => 'new',
            connections: new Map<string, any>([
                ['old', { connected: true, commands: [{ command: 'echo' }] }],
                ['new', { connected: true, commands: [{ command: 'data', processors: [{ command: 'sources' }] }] }],
            ]),
        });
        const result = await plain.run('data sources --json');
        expect(plain.json(result)[0].name).toBe('from-command');
        expect(seen.length).toBe(1);
        expect(plain.calls.length).toBe(0);
    });

    describe('a server without the data command falls back to the REST routes', () => {
        it('a server the manager lists without data: REST, as before, with the write guard of servers that do not preview writes', async () => {
            const plain = new Rig({ sources: false });
            rig = plain;
            registerServerWithoutData(plain);
            plain.on('GET', '/sources', [makeSource({ capabilities: undefined })]);
            plain.on('POST', '/execute', json(RESULT));
            const read = await plain.run('data query "SELECT 1" --source main --json');
            expect(read.exitCode).toBe(0);
            expect(plain.callsTo('/execute').length).toBe(1);
            plain.calls.length = 0;
            // a server without capabilities does not preview a write: the plugin guards it itself
            const write = await plain.run('data query "DELETE FROM users" --source main --json');
            expect(write.exitCode).toBe(2);
            expect(plain.callsTo('/execute').length).toBe(0);
            const yes = await plain.run('data query "DELETE FROM users" --source main --yes --json');
            expect(yes.exitCode).toBe(0);
            expect(plain.callsTo('/execute').length).toBe(1);
        });

        it('no server manager at all (a host without it): REST', async () => {
            const plain = new Rig();
            rig = plain;
            plain.on('POST', '/execute', json(RESULT));
            const result = await plain.run('data query "SELECT 1" --source main --json');
            expect(result.exitCode).toBe(0);
            expect(plain.callsTo('/execute').length).toBe(1);
        });

        it('a data command that lacks a sub-command (an early build) is used for the rest and the REST route for that one', async () => {
            const partial = new CommandRig({ tree: SERVER_TREE.filter((p) => p[0] !== 'relations') });
            rig = partial;
            partial.on('GET', '/relations', json({ source: 'main', truncated: false, total: 0, objects: [], relations: [] }));
            const result = await partial.run('data relations --source main --json');
            expect(result.exitCode).toBe(0);
            expect(partial.callsTo('/relations').length).toBe(1);
            expect(partial.callsOf('relations').length).toBe(0);
        });

        it('the data explorer is not installed on the server at all: it says so plainly', async () => {
            const plain = new Rig({ sources: false });
            rig = plain;
            registerServerWithoutData(plain);
            const result = await plain.run('data sources --json');
            expect(result.exitCode).toBe(1);
            const body = plain.json(result);
            expect(body.errorCode).toBe('not_installed');
            expect(body.error).toBe('The data explorer is not installed on the server srv.');
            const human = await plain.run('data objects --source main');
            expect(human.stderr.join('\n')).toContain('The data explorer is not installed on the server srv.');
        });

        it('a server given by URL is not a connection of the CLI: REST', async () => {
            const commandRig = new CommandRig();
            rig = commandRig;
            commandRig.on('GET', '/sources', [makeSource({ name: 'by-url' })]);
            const result = await commandRig.run('data sources --server http://srv --json');
            expect(commandRig.json(result)[0].name).toBe('by-url');
            expect(commandRig.callsOf('sources').length).toBe(0);
        });
    });
});

/** A connection of the CLI's server manager that answers like a server with the `data` command. */
class FakeConnection {
    connected = true;
    capabilities: any = {};
    readonly config = { name: 'srv', url: 'http://srv' };
    readonly sent: any[] = [];
    readonly commands = [{ command: 'data', description: 'Data explorer', processors: SERVER_TREE.filter((p) => p.length === 1).map((p) => ({ command: p[0], description: p[0] })).concat([{ command: 'saved', description: 'Saved queries', processors: ['list', 'show', 'create', 'update', 'delete', 'run'].map((c) => ({ command: c, description: c })) } as any]) }];

    constructor(private readonly answer: (command: any) => { text: string; exit?: number }) {}

    async connect(): Promise<void> {}
    stopHealthCheck(): void {}
    startHealthCheck(): void {}
    async execute(command: any): Promise<any> {
        this.sent.push(command);
        const a = this.answer(command);
        return { exitCode: a.exit ?? 0, outputs: [{ type: 'text', value: a.text }] };
    }
}

async function withServer(harness: CliTestHarness, connection: FakeConnection): Promise<CliServerManager> {
    const manager = new CliServerManager(harness.registry);
    manager.connections.set('srv', connection as any);
    harness.registerService('cli-server-manager' as any, manager as any);
    await manager.reconnect('srv');
    return manager;
}

describe('the server data command as the CLI proxies it', () => {
    const SOURCES = '[\n  { "name": "main", "kind": "relational" }\n]';
    let rig: Rig | undefined;
    afterEach(() => rig?.dispose());

    it('WITHOUT the browser plugin, data sources is the server command: the server\'s own output, nothing of this plugin needed', async () => {
        const harness = new CliTestHarness();
        const connection = new FakeConnection((c) => ({ text: c.chainCommands[0] === 'sources' ? SOURCES : 'unexpected' }));
        await withServer(harness, connection);
        expect(harness.registry.findProcessor('data', [])).toBeDefined();
        const bare = await harness.execute('data sources');
        expect(bare.exitCode).toBe(0);
        expect(bare.output).toBe(SOURCES);
        expect(connection.sent[0].command).toBe('data');
        expect(connection.sent[0].chainCommands).toEqual(['sources']);
        const named = await harness.execute('srv:data sources');
        expect(named.output).toBe(SOURCES);
        // no processor of the plugin exists
        expect(harness.registry.findProcessor('data-explorer', [])).toBeUndefined();
    });

    for (const order of ['plugin first', 'server first'] as const) {
        it(`WITH the plugin (${order}): data is the plugin, it runs srv:data through the proxy; srv:data stays the plain server command`, async () => {
            const plain = new Rig({ sources: false });
            rig = plain;
            const harness = plain.harness;
            const connection = new FakeConnection((c) => {
                const path = c.chainCommands[0];
                if (path === 'sources') return { text: JSON.stringify([makeSource({ name: 'main' })], null, 2) };
                if (path === 'query') return { text: JSON.stringify(RESULT, null, 2) };
                return { text: 'x', exit: 1 };
            });
            const logged: string[] = [];
            if (order === 'server first') {
                // the server's bare alias exists when the plugin is registered (pkg add at run time)
                const manager = await withServer(new CliTestHarness(), connection);
                void manager;
                harness.registry.processors.splice(0, harness.registry.processors.length, ...harness.registry.processors.filter((p) => p.command !== 'data'));
            }
            const manager = new CliServerManager(harness.registry);
            (manager as any)._logger = { warn: (m: string) => logged.push(m), info: () => undefined };
            manager.connections.set('srv', connection as any);
            harness.registerService('cli-server-manager' as any, manager as any);
            if (order === 'server first') {
                await manager.reconnect('srv');
                harness.registry.registerProcessor(new CliDataExplorerCommandProcessor());
            } else {
                await manager.reconnect('srv');
            }
            expect(harness.registry.findProcessor('data', [])).toBeInstanceOf(CliDataExplorerCommandProcessor);
            expect(logged).toEqual([]);
            expect(manager.hiddenCommands).toEqual([]);

            const result = await plain.run('data query "SELECT 1" --source main --json');
            expect(result.exitCode).toBe(0);
            expect(plain.json(result).rowCount).toBe(1);
            const query = connection.sent.find((c) => c.chainCommands[0] === 'query');
            expect(query.command).toBe('data');
            expect(query.positionals).toEqual(['main', 'SELECT 1']);
            expect(plain.calls.length).toBe(0);

            // the server's own command by name: not the plugin
            connection.sent.length = 0;
            const raw = await plain.run('srv:data sources');
            expect(raw.exitCode).toBe(0);
            expect(connection.sent.length).toBe(1);
        });
    }
});
