import { CliTestHarness } from '@qodalis/cli-testing';
import { CliHelpCommandProcessor } from '../lib/processors/system/cli-help-command-processor';

describe('help: the options table', () => {
    const optionsTable = async (parameters: any[]) => {
        const harness = new CliTestHarness();
        harness.registerProcessor({ command: 'tool', description: 'A tool', parameters, async processCommand() {} });
        harness.registerProcessor(new CliHelpCommandProcessor());
        await harness.execute('help tool');
        const tables = harness.views.filter((v) => v.kind === 'table');
        return tables.find((t) => (t.args[0] as any[]).some((c) => (typeof c === 'string' ? c : c.header) === 'Option'))!;
    };
    const headers = (table: { args: unknown[] }) => (table.args[0] as any[]).map((c) => (typeof c === 'string' ? c : c.header));

    it('has no Notes column when no option has notes', async () => {
        const table = await optionsTable([{ name: 'mode', type: 'string', required: false, description: 'How it runs' }]);
        expect(headers(table)).toEqual(['Option', 'Type', 'Description']);
        expect((table.args[1] as unknown[][])[0].length).toBe(3);
    });

    it('has a Notes column when an option is required or has choices', async () => {
        const table = await optionsTable([
            { name: 'mode', type: 'string', required: true, description: 'How it runs' },
            { name: 'size', type: 'string', required: false, description: 'Size', allowedValues: ['s', 'm'] },
        ]);
        expect(headers(table)).toEqual(['Option', 'Type', 'Description', 'Notes']);
    });
});
