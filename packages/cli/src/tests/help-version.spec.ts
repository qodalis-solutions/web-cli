import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';
import { createFakeView } from './fixtures/fake-view';

const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');

async function help(processor: ICliCommandProcessor) {
    const lines: string[] = [];
    const views: { kind: string; args: unknown[] }[] = [];
    const registry = { processors: [processor], findProcessor: () => processor };
    const context: any = {
        view: createFakeView((t) => lines.push(t), views as any),
        terminal: { cols: 80 },
        executor: { getGlobalParameters: () => [] },
        services: {
            getRequired: (t: any) => (t === CliProcessorsRegistry_TOKEN ? registry : undefined),
            get: () => undefined,
        },
        translator: { t: (_: string, fallback: string) => fallback },
        writer: {
            writeln: (t = '') => lines.push(t),
            write: (t: string) => lines.push(t),
            writeError: (t: string) => lines.push(t),
            writeBox: () => {},
            wrapInColor: (t: string) => t,
        },
    };
    await new CliHelpCommandProcessor().processCommand(
        { command: `help ${processor.command}`, args: {}, chainCommands: [], rawCommand: `help ${processor.command}` } as any,
        context,
    );
    const facts = views.filter((v) => v.kind === 'keyValue').flatMap((v) => v.args[0] as [string, any][]);
    const chain = views.find((v) => v.kind === 'tree')?.args[0] as any[] | undefined;
    return { views, facts, chain, lines: lines.map(plain) };
}

describe('help shows the version of a command', () => {
    it('shows the version the command declares', async () => {
        const { facts, views } = await help({
            command: 'tool',
            description: 'A tool',
            version: '3.0.1',
            processCommand: async () => {},
        });
        expect(views[0]).toEqual({ kind: 'section', args: ['tool'] });
        expect(facts).toContain(['Version', '3.0.1']);
    });

    it('shows no version for a command without one', async () => {
        const { facts } = await help({
            command: 'tool',
            description: 'A tool',
            processCommand: async () => {},
        });
        expect(facts.map((f) => f[0])).not.toContain('Version');
    });

    it('lists the extended commands with and without a version', async () => {
        const base: ICliCommandProcessor = { command: 'tool', description: 'Base', processCommand: async () => {} };
        const versioned: ICliCommandProcessor = {
            command: 'tool',
            description: 'Versioned',
            version: '2.1.0',
            processCommand: async () => {},
        };
        const { chain, lines } = await help({
            command: 'tool',
            description: 'Extension',
            processCommand: async () => {},
            originalProcessor: { ...versioned, originalProcessor: base },
        });
        expect(chain!.length).toBe(1);
        expect(chain![0].detail).toMatch(/^v2\.1\.0 \(/);
        expect(chain![0].children[0].label).toEqual({ text: 'tool', style: 'accent' });
        expect(chain![0].children[0].detail).toMatch(/^\(/);
        expect(lines.join('\n')).not.toContain('1.0.0');
    });
});
