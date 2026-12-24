import { ConfigStore } from '../../src/config';
import { Deps } from '../../src/deps';
import { Harness, HarnessOptions, makeHarness } from '../helpers';
import { FakeAccount, FakeStore } from './fake-store';

export interface StoreEnv {
    h: Harness;
    store: FakeStore;
    /** Runs the CLI against the fake store with the real global fetch. */
    run(argv: string[], overrides?: Partial<Deps>): Promise<{ code: number; out: string; err: string }>;
    /** Creates an account with a token and saves the token for the fake store's registry (as `qd login` would). */
    signIn(account?: Partial<FakeAccount> & { name?: string }, token?: string): { token: string; account: FakeAccount };
}

/** A fake store, a harness whose registry is that store, and always-run cleanup (store closed, temp folder removed). */
export async function withStore(options: HarnessOptions, body: (env: StoreEnv) => Promise<void>): Promise<void> {
    const store = await FakeStore.start();
    const h = makeHarness({ ...options, env: { QODALIS_REGISTRY: store.url, ...options.env } });
    try {
        await body({
            h,
            store,
            run: (argv, overrides) => h.exec(argv, { fetch: globalThis.fetch, ...overrides }),
            signIn(account = {}, token = 'qcli_pat_testtoken1') {
                const full = store.addAccount(token, { name: 'ada', ...account });
                new ConfigStore(h.home).saveToken(store.url, token, full.name);
                return { token, account: full };
            },
        });
    } finally {
        h.cleanup();
        await store.close();
    }
}

/** Parses stdout as exactly one JSON document. */
export function oneJson(out: string): unknown {
    return JSON.parse(out);
}
