import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';
import { createFakeView } from './fixtures/fake-view';

function helpContext(cols: number, processor: ICliCommandProcessor) {
    const lines: string[] = [];
    const registry = { processors: [processor], findProcessor: () => processor };
    const context: any = {
        view: createFakeView((t) => lines.push(t)),
        terminal: { cols },
        executor: {
            getGlobalParameters: () => [
                { name: 'help', aliases: ['h'], type: 'boolean', required: false, description: 'Displays help for the command' },
            ],
        },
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
    return { context, lines };
}

const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');

describe('help on a narrow terminal', () => {
    const tool: ICliCommandProcessor = {
        command: 'tool',
        description: 'A tool',
        processCommand: async () => {},
        parameters: [
            {
                name: 'mode',
                type: 'string',
                required: false,
                description: 'Choose how the tool runs when several servers provide it',
            },
        ],
        processors: [
            {
                command: 'status',
                description: 'Check that servers are reachable (all, or one in detail)',
                processCommand: async () => {},
            },
        ],
    };

    it('gives the sub-commands as a tree and the options as a table of the view (the view fits them to the width)', async () => {
        const { context, lines } = helpContext(36, tool);
        await new CliHelpCommandProcessor().processCommand(
            { command: 'help tool', args: {}, chainCommands: [], rawCommand: 'help tool' } as any,
            context,
        );
        const views = context.view.views;
        expect(views.map((v: any) => v.kind)).toEqual(['section', 'tree', 'table', 'table']);
        const [nodes, treeOptions] = views[1].args;
        expect(treeOptions.title).toBe('Subcommands');
        expect(nodes).toEqual([
            { label: { text: 'status', style: 'accent' }, detail: 'Check that servers are reachable (all, or one in detail)' },
        ]);
        const [columns, rows, options] = views[2].args;
        expect(options.title).toBe('Options');
        expect(columns.map((c: any) => (typeof c === 'string' ? c : c.header))).toEqual(['Option', 'Type', 'Description', 'Notes']);
        // Notes never drops: a narrow terminal folds the table into records instead
        expect(columns[3]).toBe('Notes');
        expect(rows[0][0]).toEqual({ text: '--mode', style: 'accent' });
        expect(rows[0][1]).toBe('<string>');
        expect(rows[0][2]).toBe('Choose how the tool runs when several servers provide it');
        expect(views[3].args[2].title).toBe('Global options');
        expect(lines.map(plain)).toContain('  A tool');
    });

    it('keeps the required and default notes at 30 columns: the table folds into records', async () => {
        const withNotes: ICliCommandProcessor = {
            command: 'tool',
            description: 'A tool',
            processCommand: async () => {},
            parameters: [
                { name: 'mode', type: 'string', required: true, description: 'Choose how the tool runs when several servers provide it' },
                { name: 'level', type: 'number', required: false, defaultValue: 3, description: 'How deep the tool goes into every directory it finds' },
            ],
        };
        const { context } = helpContext(30, withNotes);
        await new CliHelpCommandProcessor().processCommand(
            { command: 'help tool', args: {}, chainCommands: [], rawCommand: 'help tool' } as any,
            context,
        );
        const [columns, rows, options] = context.view.views.find((v: any) => v.kind === 'table')!.args as any[];
        const { renderTable } = await import('../lib/view/view-renderer');
        const text = renderTable(columns, rows, options, { cols: 30, color: false, t: (_k: string, f: string) => f }).join('\n');
        expect(text).toContain('required');
        expect(text).toContain('[3]');
        expect(text.split('\n').every((l) => l.length <= 30)).toBeTrue();
    });
});
