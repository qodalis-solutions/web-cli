import { CliTestHarness } from '@qodalis/cli-testing';
import { CliAliasCommandProcessor } from '../lib/processors/cli-alias-command-processor';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliEchoCommandProcessor } from '../lib/processors/cli-echo-command-processor';
import { MOVED_COMMANDS, MOVED_COMMAND_ALIASES, movedCommandPackage } from '../lib/executor/moved-commands';
import fixture from './fixtures/commands-2.16.json';

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

describe('a command that moved to a package', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors([
            new CliHelpCommandProcessor(),
            new CliAliasCommandProcessor(),
            new CliEchoCommandProcessor(),
        ]);
    });

    const text = (r: { stdout: string[]; stderr: string[] }) => stripAnsi([...r.stderr, ...r.stdout].join('\n'));

    it('says where `cal` lives and how to get it', async () => {
        const result = await harness.execute('cal');
        expect(text(result)).toContain('cal: command not found. It is part of @qodalis/cli-datetime.');
        expect(text(result)).toContain('Install it for this browser:  pkg add datetime');
        expect(text(result)).not.toContain('Command not found');
        expect(result.exitCode).toBe(-1);
    });

    it('answers an alias of a moved command the same way', async () => {
        const result = await harness.execute('calendar');
        expect(text(result)).toContain('calendar: command not found. It is part of @qodalis/cli-datetime.');
        expect(text(result)).toContain('pkg add datetime');
    });

    it('is said by `help <command>` too', async () => {
        const result = await harness.execute('help ssh');
        expect(text(result)).toContain('ssh: command not found. It is part of @qodalis/cli-server.');
        expect(text(result)).toContain('pkg add server');
    });

    it('follows an unknown command with two hint lines in the new look', async () => {
        const result = await harness.execute('zzz');
        const lines = text(result).split('\n');
        const at = lines.findIndex((l) => l.includes('Command not found: zzz'));
        expect(lines[at + 1]).toBe('→ Type help for a list of available commands');
        expect(lines[at + 2]).toBe('→ Use pkg add <name> to install additional commands');
        expect(text(result)).not.toMatch(/💡|📦|ℹ/);
    });

    it('leaves an unknown command with the generic message', async () => {
        const result = await harness.execute('zzz');
        expect(text(result)).toContain('Command not found: zzz');
        expect(text(result)).not.toContain('It is part of');
        const help = await harness.execute('help zzz');
        expect(text(help)).toContain('Unknown command: zzz');
    });

    it('yields to a user alias with the same name', async () => {
        await harness.execute('alias cal="echo mine"');
        const result = await harness.execute('cal');
        expect(text(result)).toContain('mine');
        expect(text(result)).not.toContain('It is part of');
    });

    it('yields to a processor registered under the name', async () => {
        harness.registerProcessor({ command: 'cal', description: 'x', processCommand: async (_c, ctx) => ctx.writer.writeln('real cal') });
        const result = await harness.execute('cal');
        expect(text(result)).toContain('real cal');
        const help = await harness.execute('help cal');
        expect(text(help)).not.toContain('It is part of');
    });

    it('keeps the generic text for an unknown sub-command of an installed moved command', async () => {
        harness.registerProcessor({
            command: 'server',
            aliases: ['srv'],
            description: 'x',
            processCommand: async () => undefined,
            processors: [{ command: 'status', description: 'y', processCommand: async () => undefined }],
        });
        const result = await harness.execute('server bogus');
        expect(text(result)).toContain('Command not found');
        expect(text(result)).not.toContain('It is part of');
        const viaAlias = await harness.execute('srv bogus');
        expect(text(viaAlias)).not.toContain('It is part of');
    });

    it('says it again for the same word when nothing is registered', async () => {
        const result = await harness.execute('server bogus');
        expect(text(result)).toContain('server: command not found. It is part of @qodalis/cli-server.');
    });

    it('behaves as before inside a context processor', async () => {
        const original = (harness as any).createContext.bind(harness);
        (harness as any).createContext = (w: unknown) => {
            const c = original(w);
            c.contextProcessor = {
                command: 'repl',
                description: 'repl',
                processors: [{ command: 'inner', description: 'i', processCommand: async () => undefined }],
                processCommand: async () => undefined,
            };
            return c;
        };
        const result = await harness.execute('cal');
        expect(text(result)).toContain('Command not found');
        expect(text(result)).not.toContain('It is part of');
        const structured = await harness.run('cal', { inContext: true });
        expect(structured.error?.message ?? '').not.toContain('It is part of');
    });

    it('translates the message through cli.run.command_moved', async () => {
        harness.translator.addTranslations?.('xx', { 'cli.run.command_moved': '{command} -> {package} / {name}' } as any);
        harness.translator.setLocale?.('xx');
        const result = await harness.execute('cal');
        expect(text(result)).toContain('cal -> @qodalis/cli-datetime / datetime');
    });
});

describe('MOVED_COMMANDS', () => {
    const names = new Map<string, { aliases?: string[] }>((fixture as any[]).map((c) => [c.name, c]));

    it('has only commands of the 2.16 list, and no `string`', () => {
        for (const key of Object.keys(MOVED_COMMANDS)) {
            expect(names.has(key)).withContext(key).toBeTrue();
        }
        expect(MOVED_COMMANDS['string']).toBeUndefined();
    });

    it('lists the aliases of the moved commands, and only those', () => {
        for (const [alias, command] of Object.entries(MOVED_COMMAND_ALIASES)) {
            expect(MOVED_COMMANDS[command]).withContext(alias).toBeDefined();
            expect(names.get(command)?.aliases).withContext(alias).toContain(alias);
        }
        for (const command of Object.keys(MOVED_COMMANDS)) {
            for (const alias of names.get(command)?.aliases ?? []) {
                expect(MOVED_COMMAND_ALIASES[alias]).withContext(alias).toBe(command);
            }
        }
    });

    it('holds 29 commands, each mapped to a package short name', () => {
        const commands = Object.keys(MOVED_COMMANDS).filter((k) => names.has(k));
        expect(commands.length).toBe(29);
        expect(Object.keys(MOVED_COMMANDS).length).toBe(29);
        expect(movedCommandPackage('cal')).toBe('datetime');
        expect(movedCommandPackage('calendar')).toBe('datetime');
        expect(movedCommandPackage('echo')).toBeUndefined();
    });

    it('covers every command of 2.16 that the core does not register', () => {
        const core = new Set([
            'alias', 'clear', 'configure', 'echo', 'env', 'export', 'false', 'font-size', 'help', 'history', 'hotkeys',
            'pkg', 'sleep', 'snippet', 'string', 'test', 'theme', 'true', 'unalias', 'unset', 'version',
        ]);
        for (const c of fixture as any[]) {
            expect(core.has(c.name) || MOVED_COMMANDS[c.name] !== undefined).withContext(c.name).toBeTrue();
        }
    });
});
