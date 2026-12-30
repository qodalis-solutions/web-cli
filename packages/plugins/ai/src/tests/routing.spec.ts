import { CliTestHarness } from '@qodalis/cli-testing';
import { CliAiCommandProcessor } from '../lib/processors/cli-ai-command-processor';

/** The real executor decides which processor a line reaches: `ai <request>` and `ai chat` must both work. */
describe('ai: command routing', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessor(new CliAiCommandProcessor());
    });

    it('reaches the command with free text (no server is connected in the harness)', async () => {
        const result = await harness.execute('ai what jobs are running');
        expect(result.output + result.stderr.join('\n')).toMatch(/connect/i);
    });

    it('reaches a sub-command', async () => {
        const result = await harness.execute('ai history');
        expect(result.output + result.stderr.join('\n')).toMatch(/connect/i);
    });
});
