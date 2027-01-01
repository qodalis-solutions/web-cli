import { CliTestHarness } from '@qodalis/cli-testing';
import { CliGuidCommandProcessor } from '../lib/processors/cli-guid-command-processor';

describe('guid with quoted arguments', () => {
    const uuid = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessor(new CliGuidCommandProcessor());
    });

    it('validates a quoted UUID', async () => {
        const result = await harness.execute(`guid validate "${uuid}"`);
        expect(result.output).toContain('Valid UUID');
        expect(result.stderr).toEqual([]);
    });

    it('compares quoted UUIDs', async () => {
        const result = await harness.execute(`guid compare '${uuid}' "${uuid.toUpperCase()}"`);
        expect(result.output).toContain('The UUIDs are equal');
    });

    it('inspect shows the details and the formats as key/value blocks', async () => {
        const result = await harness.execute(`guid inspect ${uuid}`);
        expect(result.output).toContain('Version: v4');
        const kinds = harness.views.map((v) => v.kind);
        expect(kinds).toEqual(['keyValue', 'keyValue']);
        expect((harness.views[0].args[0] as [string, string][]).map((e) => e[0])).toEqual(['Input', 'Version', 'Variant']);
        expect(harness.views[0].args[1]).toEqual({ title: 'UUID Details' });
        expect(harness.views[1].args[1]).toEqual({ title: 'Formats' });
        expect((harness.views[1].args[0] as [string, string][]).length).toBeGreaterThan(2);
    });
});
