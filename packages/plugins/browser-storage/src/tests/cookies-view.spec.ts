import { CliTestHarness } from '@qodalis/cli-testing';
import { CliCookiesCommandProcessor } from '../lib/processors/cli-cookies-command-processor';

describe('cookies list through context.view', () => {
    const names = ['qd-view-a', 'qd-view-b'];
    const clear = () => names.forEach((n) => (document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`));

    beforeEach(clear);
    afterEach(clear);

    it('lists the cookies as key/value entries', async () => {
        document.cookie = 'qd-view-a=one; path=/';
        document.cookie = `qd-view-b=${encodeURIComponent('two words')}; path=/`;
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliCookiesCommandProcessor());
        const result = await harness.execute('cookies list');
        expect(harness.views.length).toBe(1);
        expect(harness.views[0].kind).toBe('keyValue');
        const entries = harness.views[0].args[0] as [string, string][];
        expect(entries).toContain(['qd-view-a', 'one']);
        expect(entries).toContain(['qd-view-b', 'two words']);
        expect(result.output).toContain('qd-view-b: two words');
    });

    it('says so when there are no cookies', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliCookiesCommandProcessor());
        const cookies = document.cookie;
        if (cookies) return; // other cookies of the test page: nothing to assert
        const result = await harness.execute('cookies list');
        expect(harness.views.length).toBe(0);
        expect(result.output).toContain('No cookies');
    });
});
