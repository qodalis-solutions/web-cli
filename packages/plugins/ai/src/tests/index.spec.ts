import { CliAiCommandProcessor } from '../lib/processors/cli-ai-command-processor';

describe('CliAiModule', () => {
    it('processor instance should be created', () => {
        const processor = new CliAiCommandProcessor();
        expect(processor).toBeDefined();
    });

    it('should have correct command name', () => {
        const processor = new CliAiCommandProcessor();
        expect(processor.command).toBe('ai');
    });
});

describe('aiModule', () => {
    it('depends on @qodalis/cli-server, which the boot checks before it starts the module', async () => {
        const { aiModule } = await import('../public-api');
        expect(aiModule.dependencies).toEqual(['@qodalis/cli-server']);
        expect(aiModule.processors?.map((p) => p.command)).toEqual(['ai']);
    });
});
