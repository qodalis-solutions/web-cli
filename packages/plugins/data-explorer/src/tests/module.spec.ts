import { dataExplorerModule } from '../public-api';

describe('dataExplorerModule', () => {
    it('depends on @qodalis/cli-server, which the boot checks before it starts the module', () => {
        expect(dataExplorerModule.dependencies).toEqual(['@qodalis/cli-server']);
    });
});
