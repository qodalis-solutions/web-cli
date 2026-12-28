import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliSshCommandProcessor } from '../lib/cli-ssh-command-processor';

describe('built-in command controls', () => {
    const commands: [string, () => ICliCommandProcessor][] = [
        ['ssh', () => new CliSshCommandProcessor()],
    ];

    for (const [name, create] of commands) {
        it(`${name} declares well-formed keys`, () => {
            const keys = create().controls?.keys ?? [];
            expect(keys.length).toBeGreaterThan(0);
            for (const key of keys) {
                expect(key.label).toBeTruthy();
                expect(key.data).toBeTruthy();
            }
            expect(new Set(keys.map((k) => k.label)).size).toBe(keys.length);
        });
    }
});
