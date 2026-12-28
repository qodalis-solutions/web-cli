import { CliBootLog } from '../lib/services/cli-boot-log';

describe('CliBootLog step timings', () => {
    const START = new Date(2026, 0, 1, 12, 0, 0);
    let log: CliBootLog;

    beforeEach(() => {
        jasmine.clock().install();
        jasmine.clock().mockDate(START);
        log = new CliBootLog(undefined, false, { startedAt: START.getTime() });
        log.addSteps(4);
    });

    afterEach(() => jasmine.clock().uninstall());

    it('measures from setCurrent to completeStep', () => {
        log.setCurrent('Setting up a');
        jasmine.clock().tick(120);
        log.completeStep();

        expect(log.steps).toEqual([{ name: 'Setting up a', ms: 120 }]);
    });

    it('uses the explicit name when given', () => {
        jasmine.clock().tick(40);
        log.completeStep('Terminal and services');

        expect(log.steps).toEqual([{ name: 'Terminal and services', ms: 40 }]);
    });

    it('gives consecutive steps distinct names and times that do not overlap', () => {
        log.setCurrent('first');
        jasmine.clock().tick(100);
        log.completeStep();
        // No setCurrent: must not reuse "first" or its clock
        jasmine.clock().tick(30);
        log.completeStep('second');
        log.setCurrent('third');
        jasmine.clock().tick(50);
        log.completeStep();

        expect(log.steps).toEqual([
            { name: 'first', ms: 100 },
            { name: 'second', ms: 30 },
            { name: 'third', ms: 50 },
        ]);
    });

    it('does not reuse the previous name for a step completed without one', () => {
        log.setCurrent('first');
        log.completeStep();
        log.completeStep();

        expect(log.steps[1].name).not.toBe('first');
        expect(log.steps[1].name.length).toBeGreaterThan(0);
    });

    it('ignores calls after finish', async () => {
        log.setCurrent('only');
        log.completeStep();
        await log.finish('done');

        log.setCurrent('late');
        log.completeStep();
        log.completeStep('later');

        expect(log.steps.map((s) => s.name)).toEqual(['only']);
    });
});
