import { jobsModule } from '../public-api';

describe('jobsModule', () => {
    it('depends on @qodalis/cli-server, which the boot checks before it starts the module', () => {
        expect(jobsModule.dependencies).toEqual(['@qodalis/cli-server']);
    });
});
