import { CommandRig } from './server-command-rig';
import { makeSource } from './automation-rig';

describe('data-explorer through the server data command: first look', () => {
    let rig: CommandRig;
    afterEach(() => rig.dispose());

    it('sources runs data sources --json on the server and prints its body', async () => {
        rig = new CommandRig();
        const result = await rig.run('data sources --json');
        console.log(JSON.stringify({ stdout: result.stdout, stderr: result.stderr, exit: result.exitCode, calls: rig.serverCalls, rest: rig.calls.length }));
        expect(result.exitCode).toBe(0);
    });
});
