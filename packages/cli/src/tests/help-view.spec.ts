import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';
import { CliProcessorsRegistry_TOKEN } from '../lib/tokens';
import { createFakeView } from './fixtures/fake-view';

async function help(processors: ICliCommandProcessor[], word?: string) {
    const lines: string[] = [];
    const executed: string[] = [];
    const registry = { processors, findProcessor: (name: string) => processors.find((p) => p.command === name) };
    const view = createFakeView((l) => lines.push(l));
    const context: any = {
        view,
        terminal: { cols: 100 },
        executor: { executeCommand: async (c: string) => executed.push(c), getGlobalParameters: () => [] },
        services: { getRequired: (t: any) => (t === CliProcessorsRegistry_TOKEN ? registry : undefined), get: () => undefined },
        translator: { t: (_: string, fallback: string, params?: any) => fallback.replace(/\{(\w+)\}/g, (_m, k) => params?.[k] ?? _m), getLocale: () => 'en' },
        writer: { writeln: (t = '') => lines.push(t), write: (t: string) => lines.push(t), writeError: (t: string) => lines.push(t), writeWarning: (t: string) => lines.push(`[warn] ${t}`), writeBox: () => {}, wrapInColor: (t: string) => t },
    };
    const command = word ? `help ${word}` : 'help';
    await new CliHelpCommandProcessor().processCommand({ command, args: {}, chainCommands: [], rawCommand: command } as any, context);
    return { views: view.views, executed, lines };
}

const cmd = (command: string, extra: Partial<ICliCommandProcessor> = {}): ICliCommandProcessor => ({
    command,
    description: `The ${command} command`,
    processCommand: async () => {},
    metadata: { module: 'shell' },
    ...extra,
});

describe('help through context.view', () => {
    it('lists each group as a section and a Command / Aliases / Description table, then the shortcuts and the hint', async () => {
        const { views, executed } = await help([cmd('echo', { aliases: ['print'] }), cmd('cd', { metadata: { module: 'files' } })]);

        expect(views.map((v) => v.kind)).toEqual(['section', 'table', 'section', 'table', 'section', 'hint']);
        expect(views[0].args).toEqual(['Shell']);
        const [columns, rows] = views[1].args as any[];
        expect(columns).toEqual([
            { header: 'Command', truncate: 'middle' },
            { header: 'Aliases', optional: true },
            { header: 'Description', truncate: 'end' },
        ]);
        expect(rows[0][1]).toBe('print');
        expect(rows[0][2]).toBe('The echo command');
        expect(views[4].args).toEqual(['Shortcuts']);
        expect(views[5].args[0]).toBe('Type help <command> for detailed information');
        expect(executed).toEqual(['version', 'hotkeys']);
    });

    it('an unknown command is an error with the next step', async () => {
        const { views } = await help([cmd('echo')], 'nope');

        expect(views).toEqual([
            { kind: 'error', args: ['Unknown command: nope', { hint: 'Type help to see all available commands' }] },
        ]);
    });

    it('a command with examples, options with notes and a required server', async () => {
        const { views, lines } = await help(
            [
                cmd('deploy', {
                    examples: ['deploy now'],
                    parameters: [{ name: 'mode', aliases: ['m'], type: 'string', required: true, description: 'How', allowedValues: ['fast', 'safe'], defaultValue: 'safe' }],
                    metadata: { module: 'server', requireServer: true, server: 'prod' },
                    author: { name: 'Acme', email: 'a@b.c' },
                }),
            ],
            'deploy',
        );

        expect(views.map((v) => v.kind)).toEqual(['section', 'keyValue', 'list', 'table']);
        expect((views[1].args[0] as any[]).map((f) => f[0])).toEqual(['Module', 'Author']);
        expect(views[2].args[0]).toEqual(['deploy now']);
        const [, rows] = views[3].args as any[];
        expect(rows[0][0]).toEqual({ text: '--mode, -m', style: 'accent' });
        expect(rows[0][3]).toBe('required; one of: fast, safe');
        expect(lines).toContain('[warn] Runs on server prod');
    });
});
