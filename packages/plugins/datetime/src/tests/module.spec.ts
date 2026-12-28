import { isLazyCommand } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { datetimeModule } from '../lib/module';

const COMMANDS = ['cal', 'time', 'timestamp'];

describe('datetimeModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(datetimeModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(datetimeModule.name).toBe('@qodalis/cli-datetime');
    });

    it('offers exactly the date and time commands', () => {
        const names = (datetimeModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of datetimeModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the aliases', () => {
        expect(harness.registry.findProcessor('calendar', [])?.command).toBe('cal');
        expect(harness.registry.findProcessor('date', [])?.command).toBe('time');
        expect(harness.registry.findProcessor('epoch', [])?.command).toBe('timestamp');
    });

    it('cal prints the month of a given year', async () => {
        const result = await harness.execute('cal --month=2 --year=2024');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('February 2024');
    });

    it('cal rejects a month out of range', async () => {
        const result = await harness.execute('cal --month=13');
        expect(result.output + result.stderr.join('')).toContain('Month must be between 1 and 12');
    });

    it('time now prints the local and UTC time', async () => {
        const result = await harness.execute('time now');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('Local Time');
        expect(result.output).toContain('UTC Time');
    });

    it('time and date alone print the time, like time now', async () => {
        for (const line of ['time', 'date']) {
            const result = await harness.execute(line);
            expect(result.stderr).withContext(line).toEqual([]);
            expect(result.output).withContext(line).toContain('Local Time');
            expect(result.output).withContext(line).toContain('UTC Time');
        }
    });

    it('time --help asks for the help and does not print the time', async () => {
        const result = await harness.execute('time --help');
        expect(result.output).not.toContain('Local Time');
    });

    it('timestamp now prints the seconds since the epoch', async () => {
        const result = await harness.execute('timestamp now');
        expect(result.stderr).toEqual([]);
        expect(Number(result.data)).toBeGreaterThan(1_700_000_000);
    });

    it('timestamp to-date and from-date convert both ways', async () => {
        const toDate = await harness.execute('timestamp to-date 0');
        expect(toDate.output).toContain('1970-01-01T00:00:00.000Z');
        const fromDate = await harness.execute('timestamp from-date 1970-01-01T00:00:10Z');
        expect(fromDate.stderr).toEqual([]);
        expect(fromDate.output).toContain('10');
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        await harness.execute('time now');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });
});
