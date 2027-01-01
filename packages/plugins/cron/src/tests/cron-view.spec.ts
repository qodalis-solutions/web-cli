import { CliTestHarness } from '@qodalis/cli-testing';
import { CliCronCommandProcessor } from '../lib/processors/cli-cron-command-processor';

async function harnessWithJobs() {
    const harness = new CliTestHarness();
    harness.registerProcessor(new CliCronCommandProcessor());
    await harness.execute('cron add ping 10m echo heartbeat');
    await harness.execute('cron add backup 1h30m echo backup now');
    await harness.execute('cron disable backup');
    return harness;
}

describe('cron through context.view', () => {
    it('list is a table with the status as a badge', async () => {
        const harness = await harnessWithJobs();
        harness.views.length = 0;
        const result = await harness.execute('cron list');
        expect(harness.views.length).toBe(1);
        const [columns, rows, options] = harness.views[0].args as any[];
        expect(harness.views[0].kind).toBe('table');
        expect(columns).toEqual([
            'Name',
            'Status',
            'Every',
            { header: 'Command', truncate: 'end' },
            { header: 'Runs', align: 'right' },
        ]);
        expect(rows).toEqual([
            ['ping', { text: 'enabled', status: 'success' }, '10m', 'echo heartbeat', 0],
            ['backup', { text: 'disabled', status: 'off' }, '1h 30m', 'echo backup now', 0],
        ]);
        expect(options.title).toBe('Cron Jobs:');
        expect(result.output).toContain('echo heartbeat');
        await harness.execute('cron remove ping');
        await harness.execute('cron remove backup');
    });

    it('an existing name and a missing command are errors with a next step', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliCronCommandProcessor());
        await harness.execute('cron add ping 10m echo a');
        const twice = await harness.execute('cron add ping 10m echo b');
        expect(harness.views[0].kind).toBe('error');
        expect(harness.views[0].args).toEqual(['Job "ping" already exists', { hint: 'Remove it first: cron remove ping' }]);
        expect(twice.stderr.join('\n')).toContain('already exists');
        const usage = await harness.execute('cron add ping');
        expect(harness.views[1].args).toEqual(['Usage: cron add <name> <interval> <command>', { hint: 'Example: cron add ping 5m echo heartbeat' }]);
        expect(usage.stderr.join('\n')).toContain('Usage: cron add');
        await harness.execute('cron remove ping');
    });

    it('an invalid interval is an error with the limit in the message and examples as the hint', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliCronCommandProcessor());
        const result = await harness.execute('cron add ping 5s echo a');
        expect(harness.views[0].kind).toBe('error');
        expect(harness.views[0].args).toEqual(['Invalid interval "5s". Min 10s', { hint: 'Examples: 10s, 5m, 1h' }]);
        expect(result.stderr.join('\n')).toContain('Invalid interval');
    });
});
