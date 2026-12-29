import { OLD_SERVER_MESSAGE } from '@qodalis/cli-core';
import { CliServerConnection } from '../lib/cli-server-connection';
import { probeServer } from '../lib/linked/cli-server-link-client';

const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Servers before 3.1', () => {
    let requested: string[];

    function serve(answer: (url: string) => Response | Promise<Response>) {
        requested = [];
        spyOn(globalThis, 'fetch').and.callFake(async (input: any) => {
            const url = String(input);
            requested.push(url);
            return answer(url);
        });
    }

    it('connects to a 3.1 server through /api/qd', async () => {
        serve((url) => {
            if (url.endsWith('/api/qd/versions')) return json({ supportedVersions: [1], preferredVersion: 1, serverVersion: '3.1.0' });
            if (url.endsWith('/api/v1/qd/commands')) return json([]);
            return new Response('', { status: 404 });
        });
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.connect();
        expect(connection.connected).toBeTrue();
        expect(connection.incompatibility).toBeNull();
        expect(requested[0]).toBe('http://srv/api/qd/versions');
        expect(requested.some((u) => u.includes('/api/qcli'))).toBeFalse();
        connection.disconnect();
    });

    it('says an old server is older, and asks it nothing else', async () => {
        serve((url) => {
            if (url.endsWith('/api/qcli/versions')) return json({ supportedVersions: [1], preferredVersion: 1, serverVersion: '3.0.0' });
            return new Response('', { status: 404 });
        });
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.connect();
        expect(connection.connected).toBeFalse();
        expect(connection.incompatibility).toBe('This server is older than 3.1. Upgrade the server, or use CLI 3.0.');
        expect(OLD_SERVER_MESSAGE).toBe(connection.incompatibility as string);
        expect(requested).toEqual(['http://srv/api/qd/versions', 'http://srv/api/qcli/versions']);
    });

    it('a server that answers under neither path is not a Qodalis server, with no guessed base path', async () => {
        serve(() => new Response('', { status: 404 }));
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.connect();
        expect(connection.connected).toBeFalse();
        expect(connection.incompatibility).toBeNull();
        expect(requested).toEqual(['http://srv/api/qd/versions', 'http://srv/api/qcli/versions']);
    });

    it('an unreachable server is still one request', async () => {
        serve(() => {
            throw new TypeError('Failed to fetch');
        });
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.connect();
        expect(connection.connected).toBeFalse();
        expect(connection.incompatibility).toBeNull();
        expect(requested.length).toBe(1);
    });

    it('server add: an old server is named older, nothing else is requested', async () => {
        const seen: string[] = [];
        const fetchFn = async (url: string) => {
            seen.push(url);
            return url.endsWith('/api/qcli/versions') ? json({ supportedVersions: [1] }) : new Response('', { status: 404 });
        };
        await expectAsync(probeServer(fetchFn, 'https://old.example.com')).toBeRejectedWithError(OLD_SERVER_MESSAGE);
        expect(seen).toEqual(['https://old.example.com/api/qd/versions', 'https://old.example.com/api/qcli/versions']);
    });

    it('server add: nothing at either path keeps the not-a-server error', async () => {
        await expectAsync(
            probeServer(async () => new Response('<html>', { status: 200 }), 'https://x.io'),
        ).toBeRejectedWithError(/not a Qodalis CLI server/);
    });
});
