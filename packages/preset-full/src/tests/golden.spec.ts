import { CliCommandDescription, ICliCommandProcessor, isLazyCommand } from '@qodalis/cli-core';
import {
    CliAliasCommandProcessor,
    CliClearCommandProcessor,
    CliEchoCommandProcessor,
    CliEnvCommandProcessor,
    CliExportCommandProcessor,
    CliFalseCommandProcessor,
    CliHelpCommandProcessor,
    CliHistoryCommandProcessor,
    CliHotKeysCommandProcessor,
    CliSleepCommandProcessor,
    CliTestCommandProcessor,
    CliTrueCommandProcessor,
    CliUnAliasCommandProcessor,
    CliUnsetCommandProcessor,
    CliVersionCommandProcessor,
} from '@qodalis/cli';
import { CliTestHarness } from '@qodalis/cli-testing';
import { fullPreset } from '../public-api';
// The stubs of pkg, configure, theme, font-size and snippet: the engine does not export them, and `CliTestHarness`
// registers processors only (it does not boot the core module). A seam that would remove this relative import:
// export `lazyBuiltinProcessors` from `@qodalis/cli` (or give the harness a `registerCoreProcessors()`).
import { lazyBuiltinProcessors } from '../../../cli/src/lib/processors/lazy-builtins';
import fixture from '../../../cli/src/tests/fixtures/commands-2.16.json';

/** What the golden spec compares: the 2.16 list says what a command is, apart from the `module` it is filed under. */
interface Shape {
    name: string;
    aliases: string[];
    acceptsValue: boolean;
    parameters: { name: string; aliases: string[]; type: string; required: boolean }[];
    commands: Shape[];
}

function shapeOf(c: any): Shape {
    return {
        name: c.name,
        aliases: [...(c.aliases ?? [])],
        acceptsValue: c.acceptsValue === true,
        parameters: (c.parameters ?? []).map((p: any) => ({
            name: p.name,
            aliases: [...(p.aliases ?? [])],
            type: p.type,
            required: p.required === true,
        })),
        commands: (c.commands ?? []).map(shapeOf),
    };
}

/** Loads every lazy group, at every depth, until no stub is left. */
async function resolveAll(harness: CliTestHarness): Promise<void> {
    const registry = harness.registry;
    for (let round = 0; round < 10; round++) {
        const stubs: ICliCommandProcessor[] = [];
        const visit = (list: ICliCommandProcessor[]) =>
            list.forEach((p) => {
                if (isLazyCommand(p)) stubs.push(p);
                else visit(p.processors ?? []);
            });
        visit(registry.processors);
        if (!stubs.length) return;
        for (const stub of stubs) await registry.resolveProcessor(stub);
    }
    throw new Error('Lazy commands are still not resolved after 10 rounds');
}

describe('fullPreset against the 2.16 command list', () => {
    let described: CliCommandDescription[];

    beforeAll(async () => {
        const harness = new CliTestHarness();
        harness.registerProcessors([
            new CliClearCommandProcessor(),
            new CliEchoCommandProcessor(),
            new CliAliasCommandProcessor(),
            new CliUnAliasCommandProcessor(),
            new CliSleepCommandProcessor(),
            new CliTestCommandProcessor(),
            new CliTrueCommandProcessor(),
            new CliFalseCommandProcessor(),
            new CliHelpCommandProcessor(),
            new CliVersionCommandProcessor(),
            new CliHistoryCommandProcessor(),
            new CliHotKeysCommandProcessor(),
            new CliExportCommandProcessor(),
            new CliUnsetCommandProcessor(),
            new CliEnvCommandProcessor(),
            ...lazyBuiltinProcessors(),
        ]);
        for (const module of fullPreset) harness.registerProcessors(module.processors ?? []);
        await resolveAll(harness);
        described = harness.registry.describe({ includeHidden: true });
    });

    /**
     * Where a command differs from the 2.16 list on purpose. `history search` takes its word as a value since 3.7:
     * without that the registry answered "Command not found" for `history search <word>`. Since 3.7 `ps` also has
     * `--all` and `--running`, and `services logs` has `--limit` (`-n`) and `--follow` (`-f`).
     */
    const sub = (c: any, name: string, change: (s: any) => any): any => ({
        ...c,
        commands: (c.commands ?? []).map((s: any) => (s.name === name ? change(s) : s)),
    });
    const flag = (name: string, alias: string, type = 'boolean') => ({ name, aliases: [alias], type, required: false });
    const sinceThen = (commands: any[]): any[] =>
        commands.map((c) => {
            if (c.name === 'history') return sub(c, 'search', (s) => ({ ...s, acceptsValue: true }));
            if (c.name === 'ps') return { ...c, parameters: [flag('all', 'a'), flag('running', 'r')] };
            if (c.name === 'services') {
                const logs = sub(c, 'logs', (s) => ({ ...s, parameters: [flag('follow', 'f'), flag('limit', 'n', 'number')] }));
                return sub(logs, 'info', (s) => ({ ...s, parameters: [flag('tabs', 't')] }));
            }
            return c;
        });

    const expected = sinceThen(fixture as any[]);

    it('has every command of 2.16 and nothing else', () => {
        expect(described.map((c) => c.name).sort()).toEqual(expected.map((c) => c.name).sort());
    });

    for (const command of expected) {
        it(`describes "${command.name}" as 2.16 did`, () => {
            const actual = described.find((c) => c.name === command.name);
            expect(actual).withContext(command.name).toBeDefined();
            if (!actual) return;
            expect(shapeOf(actual)).toEqual(shapeOf(command));
        });
    }

    it('is the nine command packages', () => {
        expect(fullPreset.map((m) => m.name)).toEqual([
            '@qodalis/cli-nano',
            '@qodalis/cli-htop',
            '@qodalis/cli-text',
            '@qodalis/cli-datetime',
            '@qodalis/cli-convert',
            '@qodalis/cli-browser',
            '@qodalis/cli-system',
            '@qodalis/cli-debug',
            '@qodalis/cli-server',
        ]);
    });
});
