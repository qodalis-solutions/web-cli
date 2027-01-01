import { ICliCommandProcessor, ICliModule, ICliModuleRegistry_TOKEN } from '@qodalis/cli-core';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';
import { createFakeView } from './fixtures/fake-view';

const cmd = (command: string, module?: string): ICliCommandProcessor => ({
    command,
    description: `The ${command} command`,
    processCommand: async () => {},
    metadata: module === undefined ? undefined : { module },
});

async function listing(
    processors: ICliCommandProcessor[],
    options: { modules?: Partial<ICliModule>[]; translations?: Record<string, string>; locale?: string; on?: string } = {},
): Promise<string[]> {
    const lines: string[] = [];
    const registry = { processors, findProcessor: () => processors.find((p) => p.command === options.on) };
    const context: any = {
        view: createFakeView((t) => lines.push(t)),
        terminal: { cols: 120 },
        executor: { executeCommand: async () => {}, getGlobalParameters: () => [] },
        services: {
            getRequired: (t: any) => (t === CliProcessorsRegistry_TOKEN ? registry : undefined),
            get: (t: any) => (t === ICliModuleRegistry_TOKEN ? { getAll: () => options.modules ?? [] } : undefined),
        },
        translator: { t: (key: string, fallback: string) => options.translations?.[key] ?? fallback, getLocale: () => options.locale ?? 'en' },
        writer: {
            writeln: (t = '') => lines.push(t),
            write: (t: string) => lines.push(t),
            writeError: (t: string) => lines.push(t),
            writeBox: () => {},
            wrapInColor: (t: string) => t,
        },
    };
    await new CliHelpCommandProcessor().processCommand(
        { command: options.on ? `help ${options.on}` : 'help', args: {}, chainCommands: [], rawCommand: 'help' } as any,
        context,
    );
    return lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
}


describe('help categories', () => {
    const standard = [
        cmd('zip', 'text'),
        cmd('ls', 'files'),
        cmd('echo', 'shell'),
        cmd('theme', 'settings'),
        cmd('uname', 'system'),
        cmd('cal', 'datetime'),
        cmd('curl', 'network'),
        cmd('login', 'server'),
        cmd('todo', 'productivity'),
        cmd('base64', 'encoding'),
    ];

    it('lists the standard categories: shell, settings, then by display name', async () => {
        const text = (await listing(standard)).join('\n');
        const order = ['Shell', 'Settings', 'Date and time', 'Encoding', 'Files', 'Network', 'Productivity', 'Server', 'System', 'Text and data'];
        const positions = order.map((name) => text.indexOf(`  ${name}\n`));
        expect(positions.every((p) => p >= 0)).withContext(JSON.stringify(positions)).toBeTrue();
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });

    it('never says Misc or Uncategorized', async () => {
        const text = (await listing([...standard, cmd('plain')])).join('\n');
        expect(text).not.toMatch(/misc|uncategorized/i);
    });

    it('lists a command without a category under the name of its module', async () => {
        const lines = await listing([cmd('widget')], {
            modules: [{ name: '@acme/cli-gadgets', processors: [cmd('widget')] }, { name: '@qodalis/cli-other', processors: [cmd('x')] }],
        });
        expect(lines).toContain('  @acme/cli-gadgets');
    });

    it('names the group of a package module without the @qodalis/cli- prefix, capitalised', async () => {
        const lines = await listing([cmd('widget')], { modules: [{ name: '@qodalis/cli-gadgets', processors: [cmd('widget')] }] });
        expect(lines).toContain('  Gadgets');
    });

    it('keeps a custom string as the group, capitalised', async () => {
        const lines = await listing([cmd('stock', 'inventory'), cmd('echo', 'shell')]);
        expect(lines).toContain('  Inventory');
    });

    it('puts custom groups after the standard categories and the servers last', async () => {
        const lines = await listing([cmd('a', 'server:zeta'), cmd('b', 'inventory'), cmd('c', 'text'), cmd('d', 'shell'), cmd('e', 'server:alpha')]);
        const text = lines.join('\n');
        const at = (s: string) => text.indexOf(`  ${s}\n`);
        expect(at('Shell')).toBeLessThan(at('Text and data'));
        expect(at('Text and data')).toBeLessThan(at('Inventory'));
        expect(at('Inventory')).toBeLessThan(at('Server (alpha)'));
        expect(at('Server (alpha)')).toBeLessThan(at('Server (zeta)'));
    });

    it('keeps the server:<host> groups as they were', async () => {
        const lines = await listing([cmd('stock', 'server:node')]);
        expect(lines).toContain('  Server (node)');
    });

    it('shows the translated name of a category', async () => {
        const lines = await listing([cmd('cal', 'datetime'), cmd('ls', 'files')], {
            translations: { 'cli.help.category.datetime': 'Datum und Uhrzeit' },
        });
        expect(lines).toContain('  Datum und Uhrzeit');
        expect(lines).toContain('  Files');
    });

    it('translates the last-resort group and lists it after everything else', async () => {
        const lines = await listing([cmd('orphan'), cmd('stock', 'server:node'), cmd('echo', 'shell')], {
            translations: { 'cli.help.category.commands': 'Befehle' },
        });
        expect(lines).toContain('  Befehle');
        expect(lines.indexOf('  Befehle')).toBeGreaterThan(lines.indexOf('  Server (node)'));
    });

    it('lists a command of @qodalis/cli-server without a category under the one Server heading', async () => {
        const lines = await listing([cmd('login', 'server'), cmd('remote')], {
            modules: [{ name: '@qodalis/cli-server', processors: [cmd('remote')] }],
        });
        expect(lines.filter((l) => l === '  Server').length).toBe(1);
    });

    it('prints the display name of the category in the extension chain of help <command>', async () => {
        const base = { ...cmd('open', 'browser'), version: '1.0.0' };
        const lines = await listing([{ ...cmd('open', 'shell'), originalProcessor: base }], { on: 'open' });
        expect(lines.join('\n')).toContain('(Browser)');
        expect(lines.join('\n')).not.toContain('(browser)');
    });

    it('sorts the group names with the language of the CLI', async () => {
        const seen: (string | undefined)[] = [];
        const original = String.prototype.localeCompare;
        String.prototype.localeCompare = function (this: string, that: string, locales?: any) {
            seen.push(locales);
            return original.call(this, that, locales);
        };
        try {
            await listing([cmd('a', 'text'), cmd('b', 'files'), cmd('c', 'network')], { locale: 'sv' });
        } finally {
            String.prototype.localeCompare = original;
        }
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.every((l) => l === 'sv')).toBeTrue();
    });

    for (const locale of ['en_US', 'en-', 'not a tag']) {
        it(`lists the groups when the language is "${locale}", which is not a language tag`, async () => {
            const lines = await listing([cmd('a', 'text'), cmd('b', 'files'), cmd('c', 'network')], { locale });
            expect(lines.join('\n')).toContain('Network');
        });
    }
});
