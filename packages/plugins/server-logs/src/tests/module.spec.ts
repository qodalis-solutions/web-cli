import { serverLogsModule } from '../public-api';

describe('serverLogsModule', () => {
    it('depends on @qodalis/cli-server, which the boot checks before it starts the module', () => {
        expect(serverLogsModule.dependencies).toEqual(['@qodalis/cli-server']);
    });
});
