import { CliSpeedTestCommandProcessor } from '../lib/processors/cli-speed-test-command-processor';

describe('speed-test summary through context.view', () => {
    function summary(results: { download?: number; upload?: number }) {
        const views: { kind: string; args: unknown[] }[] = [];
        const output: unknown[] = [];
        const context: any = {
            writer: { writeln: () => undefined },
            view: { keyValue: async (...args: unknown[]) => void views.push({ kind: 'keyValue', args }) },
            process: { output: (v: unknown) => output.push(v) },
        };
        return { run: () => (new CliSpeedTestCommandProcessor() as any).printSummary(results, context) as Promise<void>, views, output };
    }

    it('shows the measured speeds as key/value and still outputs the numbers', async () => {
        const s = summary({ download: 2_500_000, upload: 1_000_000 });
        await s.run();
        expect(s.views.length).toBe(1);
        expect(s.views[0].kind).toBe('keyValue');
        const entries = s.views[0].args[0] as [string, string][];
        expect(entries.map((e) => e[0])).toEqual(['Download', 'Upload']);
        expect(entries[0][1]).toMatch(/Mbps|MB\/s|Kbps|KB\/s|bps|B\/s/i);
        expect(s.output).toEqual([{ download: 2_500_000, upload: 1_000_000 }]);
    });

    it('leaves out a test that did not run', async () => {
        const s = summary({ upload: 1_000_000 });
        await s.run();
        expect((s.views[0].args[0] as [string, string][]).map((e) => e[0])).toEqual(['Upload']);
    });
});
