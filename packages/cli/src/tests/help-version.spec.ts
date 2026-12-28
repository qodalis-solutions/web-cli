import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';

const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');

async function help(processor: ICliCommandProcessor) {
    const lines: string[] = [];
    const titles: string[] = [];
    const registry = { processors: [processor], findProcessor: () => processor };
    const context: any = {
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
            writeBox: (_: string[], options: { title?: string }) => titles.push(options.title ?? ''),
            wrapInColor: (t: string) => t,
        },
    };
    await new CliHelpCommandProcessor().processCommand(
        { command: `help ${processor.command}`, args: {}, chainCommands: [], rawCommand: `help ${processor.command}` } as any,
        context,
    );
    return { titles: titles.map(plain), lines: lines.map(plain) };
}

describe('help shows the version of a command', () => {
    it('shows the version the command declares', async () => {
        const { titles } = await help({
            command: 'tool',
            description: 'A tool',
            version: '3.0.1',
            processCommand: async () => {},
        });
        expect(titles).toEqual(['tool v3.0.1']);
    });

    it('shows no version for a command without one', async () => {
        const { titles } = await help({
            command: 'tool',
            description: 'A tool',
            processCommand: async () => {},
        });
        expect(titles).toEqual(['tool']);
    });

    it('lists the extended commands with and without a version', async () => {
        const base: ICliCommandProcessor = { command: 'tool', description: 'Base', processCommand: async () => {} };
        const versioned: ICliCommandProcessor = {
            command: 'tool',
            description: 'Versioned',
            version: '2.1.0',
            processCommand: async () => {},
        };
        const { lines } = await help({
            command: 'tool',
            description: 'Extension',
            processCommand: async () => {},
            originalProcessor: { ...versioned, originalProcessor: base },
        });
        const chain = lines.filter((l) => l.includes('└'));
        expect(chain.length).toBe(2);
        expect(chain[0]).toContain('tool v2.1.0 (');
        expect(chain[1]).toMatch(/└ tool \(/);
        expect(lines.join('\n')).not.toContain('1.0.0');
    });
});
