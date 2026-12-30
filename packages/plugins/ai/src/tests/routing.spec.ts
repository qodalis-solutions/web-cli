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

    it('reaches the history handler for `ai history --page 2`, and no handler for free text', async () => {
        const processor = new CliAiCommandProcessor();
        const history = processor.subCommands.find((s) => s.command === 'history')!;
        const spy = spyOn(history, 'processCommand').and.callFake(async () => undefined);
        const routed = new CliTestHarness();
        routed.registerProcessor(processor);
        await routed.execute('ai history --page 2');
        expect(spy).toHaveBeenCalledTimes(1);
        expect((spy.calls.mostRecent().args[0] as any).args['page']).toBe(2);
        await routed.execute('ai what is the history of this');
        expect(spy).toHaveBeenCalledTimes(1);
    });
});
