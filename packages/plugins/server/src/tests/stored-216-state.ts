import { CliKeyValueStore } from '@qodalis/cli';

/** The URL of the server `store216LinkedServer` links. */
export const LINKED_URL = 'http://linked.test';

/**
 * What 2.16 wrote for `server add linked http://linked.test --token tok-linked`, as literal keys and shapes
 * (source: git show HEAD:packages/cli/src/lib/server/linked/cli-linked-servers.ts and
 * cli-web-crypto-secret-store.ts, 2.16): the list under `qcli-linked-servers`; the token AES-GCM encrypted
 * (256-bit non-extractable key under `qcli-secret-key`, `{ iv, data }` under `qcli-secret:server-token:linked`,
 * the names under `qcli-secret-names`). Written here with Web Crypto directly, not with today's classes.
 */
export async function store216LinkedServer(): Promise<void> {
    const kv = new CliKeyValueStore();
    await kv.initialize();
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('tok-linked'));
    await kv.set('qcli-secret-key', key);
    await kv.set('qcli-secret:server-token:linked', { iv, data: new Uint8Array(data) });
    await kv.set('qcli-secret-names', ['server-token:linked']);
    await kv.set('qcli-linked-servers', [{ name: 'linked', url: LINKED_URL, addedAt: 1700000000000 }]);
}
