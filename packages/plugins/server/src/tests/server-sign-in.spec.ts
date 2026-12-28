import { CliCommandProcessorRegistry } from '@qodalis/cli';
import { CliServerManager } from '../lib/cli-server-manager';

describe('connecting to a server that needs a sign-in', () => {
    let fetchSpy: jasmine.Spy;

    beforeEach(() => {
        fetchSpy = spyOn(window, 'fetch').and.callFake(((
            input: RequestInfo | URL,
        ) => {
            const url = String(input);
            if (url.endsWith('/api/qcli/versions')) {
                return Promise.resolve(
                    new Response(
                        JSON.stringify({
                            supportedVersions: [1],
                            preferredVersion: 1,
                        }),
                        { status: 200 },
                    ),
                );
            }
            if (url.endsWith('/commands')) {
                return Promise.resolve(
                    new Response('{"error":"Unauthorized"}', { status: 401 }),
                );
            }
            return Promise.resolve(new Response('', { status: 404 }));
        }) as typeof fetch);
    });

    it('does not report it as unreachable: its commands load once signed in', async () => {
        const manager = new CliServerManager(new CliCommandProcessorRegistry());
        const warnings: string[] = [];
        const infos: string[] = [];

        await manager.connectAll(
            [{ name: 'ratebell', url: 'http://localhost:5173' }],
            { warn: (m) => warnings.push(m), info: (m) => infos.push(m) },
        );

        expect(fetchSpy).toHaveBeenCalled();
        expect(warnings).toEqual([]);
        expect(infos.join(' ')).toContain("Server 'ratebell' needs a sign-in");
        expect(manager.connections.get('ratebell')!.needsSignIn).toBeTrue();
    });
});
