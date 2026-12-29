import {
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliKeyValueStore,
    lazyCommands,
} from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { CliKeyValueStore } from '../lib/storage/cli-key-value-store';
import { CliCommandProcessorRegistry } from '../lib/registry';
import { createSecretRedactor } from '../lib/services/cli-secret-redactor';
import { CliCommandHistory, REDACTION_VERSION } from '../lib/services/cli-command-history';
import { CliHistoryRedactors, redactionChunks } from '../lib/services/cli-history-redactors';

class MemoryStore implements ICliKeyValueStore {
    private data = new Map<string, any>();
    async get<T = any>(key: string): Promise<T | undefined> {
        return this.data.get(key) as T | undefined;
    }
    async set(key: string, value: any): Promise<void> {
        this.data.set(key, value);
    }
    async remove(key: string): Promise<void> {
        this.data.delete(key);
    }
    async clear(): Promise<void> {
        this.data.clear();
    }
}

describe('history redactors', () => {
    let redactors: CliHistoryRedactors;
    let history: CliCommandHistory;

    beforeEach(() => {
        redactors = new CliHistoryRedactors();
        history = new CliCommandHistory(new MemoryStore(), redactors);
    });

    it('stores the command unchanged when no redactor is registered', async () => {
        await history.addCommand('echo secret');
        expect(history.getHistory()).toEqual(['echo secret']);
    });

    it('stores the redacted command while a redactor is registered', async () => {
        redactors.register((c) => c.replace(/secret/g, '***'));
        await history.addCommand('echo secret');
        expect(history.getHistory()).toEqual(['echo ***']);
    });

    it('stores the command unchanged once the redactor is removed', async () => {
        const remove = redactors.register((c) => c.replace(/secret/g, '***'));
        remove();
        await history.addCommand('echo secret');
        expect(history.getHistory()).toEqual(['echo secret']);
    });

    it('runs the redactors in registration order', () => {
        redactors.register((c) => c + ' a');
        redactors.register((c) => c + ' b');
        expect(redactors.redact('x')).toBe('x a b');
    });
});

const param = (name: string, extra: Partial<ICliCommandParameterDescriptor> = {}): ICliCommandParameterDescriptor => ({
    name,
    description: name,
    required: false,
    type: 'string',
    ...extra,
});

const processor = (
    command: string,
    parameters: ICliCommandParameterDescriptor[] = [],
    processors: ICliCommandProcessor[] = [],
): ICliCommandProcessor => ({
    command,
    description: command,
    parameters,
    processors,
    processCommand: async () => undefined,
});

describe('secret redaction by declaration', () => {
    let registry: CliCommandProcessorRegistry;
    let redact: (command: string) => string;

    beforeEach(() => {
        registry = new CliCommandProcessorRegistry();
        registry.registerProcessor(
            processor('login', [
                param('password', { aliases: ['p'], secret: true }),
                param('user', { aliases: ['u'] }),
                param('verbose', { aliases: ['v'], type: 'boolean' }),
            ]),
        );
        registry.registerProcessor(
            processor('server', [], [processor('add', [param('key', { aliases: ['k'], secret: true }), param('name')])]),
        );
        registry.registerProcessor(processor('other', [param('p')]));
        redact = createSecretRedactor(() => registry.processors);
    });

    it('masks a declared long flag, as the space form and the = form', () => {
        expect(redact('login --password hunter2 --user bob')).toBe('login --password *** --user bob');
        expect(redact('login --password=hunter2 --user bob')).toBe('login --password=*** --user bob');
    });

    it('masks a declared short alias in every form', () => {
        expect(redact('login -p hunter2 -u bob')).toBe('login -p *** -u bob');
        expect(redact('login -p=hunter2')).toBe('login -p=***');
        expect(redact('login -phunter2')).toBe('login -p***');
        expect(redact('login -vp hunter2')).toBe('login -vp ***');
    });

    it('masks quoted values with double or single quotes', () => {
        expect(redact('login -p "hunter 2" -u bob')).toBe('login -p *** -u bob');
        expect(redact("login -p 'hunter 2' -u bob")).toBe('login -p *** -u bob');
        expect(redact('login --password="hunter 2" -u bob')).toBe('login --password=*** -u bob');
        expect(redact('login --password=\'hunter 2\' -u bob')).toBe('login --password=*** -u bob');
    });

    it('masks a parameter of a sub-command', () => {
        expect(redact('server add --key abc123 --name prod')).toBe('server add --key *** --name prod');
        expect(redact('server add -k abc123 prod')).toBe('server add -k *** prod');
    });

    it('leaves an undeclared -p of another command alone', () => {
        expect(redact('other -p visible')).toBe('other -p visible');
        expect(redact('unknown -p visible')).toBe('unknown -p visible');
        expect(redact('login -v visible')).toBe('login -v visible');
    });

    it('masks each command of a pipeline or chain by its own declarations', () => {
        expect(redact('login -p one && other -p two | login --password three; server add --key four')).toBe(
            'login -p *** && other -p two | login --password ***; server add --key ***',
        );
    });

    it('masks everything from an unclosed quote to the end of the command', () => {
        expect(redact('login --password "abc def')).toBe('login --password ***');
        expect(redact('login -p "abc def')).toBe('login -p ***');
        expect(redact('login --password="abc def')).toBe('login --password=***');
        expect(redact("login -p 'abc def && echo x")).toBe('login -p ***');
        expect(redact('login -p "abc def && other -p x')).toBe('login -p ***');
        expect(redact('echo ok && login -p "abc def')).toBe('echo ok && login -p ***');
    });

    it('leaves a closed quote that only mentions a flag untouched', () => {
        expect(redact('git commit -m "--password is required" --user bob')).toBe(
            'git commit -m "--password is required" --user bob',
        );
        expect(redact('login -u "-p x"')).toBe('login -u "-p x"');
    });

    it('masks by name, for any command, without any declaration', () => {
        const bare = createSecretRedactor(() => []);
        expect(bare('x --token abc --password="a b" --secret=s --api-key k --apikey=k --other v')).toBe(
            'x --token *** --password=*** --secret=*** --api-key *** --apikey=*** --other v',
        );
        expect(bare('x --token --default')).toBe('x --token --default');
        expect(bare('x --api_key=k --PASSWORD=p')).toBe('x --api_key=*** --PASSWORD=***');
        expect(bare('x --tokens 3 --secret-name foo --my-token v password token')).toBe(
            'x --tokens 3 --secret-name foo --my-token v password token',
        );
        expect(bare('git commit -m "--password is required" --token=t')).toBe(
            'git commit -m "--password is required" --token=***',
        );
        expect(bare("echo '--token x' --secret 'a b'")).toBe("echo '--token x' --secret ***");
        expect(bare('x --password "a\\"b c" y')).toBe('x --password *** y');
        expect(bare("todo add Bob's key --token abc123 for Bob's laptop")).toBe(
            "todo add Bob's key --token *** for Bob's laptop",
        );
        expect(bare("echo don't --password hunter2 && echo 'done'")).toBe("echo don't --password *** && echo 'done'");
        expect(bare('login --password "abc def')).toBe('login --password ***');
    });

    it('never throws: a processor that cannot be read falls back to the names', () => {
        const broken = createSecretRedactor(() => {
            throw new Error('registry gone');
        });
        expect(broken('x --token abc')).toBe('x --token ***');
    });

    it('masks the declared parameter of a lazy stub without loading its code', () => {
        const load = jasmine.createSpy('load').and.rejectWith(new Error('must not load'));
        const stubs = lazyCommands(
            [
                {
                    command: 'vault',
                    description: 'Vault',
                    processors: [
                        {
                            command: 'unlock',
                            description: 'Unlock',
                            parameters: [{ name: 'passphrase', aliases: ['x'], description: 'p', required: false, type: 'string', secret: true }],
                        },
                    ],
                },
            ],
            load,
        );
        const lazy = new CliCommandProcessorRegistry();
        lazy.registerProcessor(stubs[0]);
        const redactLazy = createSecretRedactor(() => lazy.processors);

        expect(redactLazy('vault unlock --passphrase "a b"')).toBe('vault unlock --passphrase ***');
        expect(redactLazy('vault unlock -x secret')).toBe('vault unlock -x ***');
        expect(load).not.toHaveBeenCalled();
    });
});

describe('the engine redacts without any plugin', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    it('gives the history and the command:executed event the redacted text', async () => {
        let event: any;
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            apiVersion: 3,
            name: 'login-module',
            processors: [processor('login', [param('password', { aliases: ['p'], secret: true })])],
            onInit: async (ctx) => {
                ctx.events!.on('command:executed', (e) => (event = e.data));
            },
        });
        await engine.start();

        await engine.execute('login -p hunter2 --token abc');

        expect(event.command).toBe('login -p *** --token ***');
        expect(engine.getContext().commandHistory.getHistory().pop()).toBe('login -p *** --token ***');
    });
});

describe('clean-up of the saved history', () => {
    let store: MemoryStore;
    let redactors: CliHistoryRedactors;
    let history: CliCommandHistory;

    beforeEach(() => {
        localStorage.clear();
        store = new MemoryStore();
        const registry = new CliCommandProcessorRegistry();
        registry.registerProcessor(processor('login', [param('password', { aliases: ['p'], secret: true })]));
        redactors = new CliHistoryRedactors();
        redactors.register(createSecretRedactor(() => registry.processors));
        history = new CliCommandHistory(store, redactors);
    });

    it('redacts the saved entries once, in place and in order, and records the version', async () => {
        await store.set('cli-command-history', ['echo a', 'login -p hunter2', 'echo b', 'x --token abc']);
        await history.initialize();
        expect(history.getHistory()[1]).toBe('login -p hunter2');

        await history.startCleanup();

        expect(history.getHistory()).toEqual(['echo a', 'login -p ***', 'echo b', 'x --token ***']);
        expect(await store.get('cli-command-history')).toEqual(history.getHistory());
        expect(await store.get('cli-command-history:redacted')).toBe(REDACTION_VERSION);
    });

    it('does not run again once the version is recorded', async () => {
        await store.set('cli-command-history', ['login -p hunter2']);
        await store.set('cli-command-history:redacted', REDACTION_VERSION);
        await history.initialize();

        await history.startCleanup();

        expect(history.getHistory()).toEqual(['login -p hunter2']);
    });

    it('runs again when the version of the rules is higher than the recorded one', async () => {
        await store.set('cli-command-history', ['login -p hunter2']);
        await store.set('cli-command-history:redacted', REDACTION_VERSION - 1);
        await history.initialize();

        await history.startCleanup();

        expect(history.getHistory()).toEqual(['login -p ***']);
    });

    it('drops an entry that becomes equal to a later one, as addCommand does', async () => {
        await store.set('cli-command-history', ['login -p one', 'echo x', 'login -p two', 'login -p ***']);
        await history.initialize();

        await history.startCleanup();

        expect(history.getHistory()).toEqual(['echo x', 'login -p ***']);
    });

    it('cleans the history of each user when it is loaded, once each', async () => {
        await store.set('cli-command-history:user:u1', ['login -p one']);
        await store.set('cli-command-history:user:u2', ['login -p two']);
        await history.initialize();
        await history.startCleanup();

        await history.useUser('u1');
        await history.whenCleaned();
        expect(history.getHistory()).toEqual(['login -p ***']);
        expect(await store.get('cli-command-history:user:u1:redacted')).toBe(REDACTION_VERSION);
        expect(await store.get('cli-command-history:user:u2')).toEqual(['login -p two']);

        await history.useUser('u2');
        await history.whenCleaned();
        expect(history.getHistory()).toEqual(['login -p ***']);
        expect(await store.get('cli-command-history:user:u2')).toEqual(['login -p ***']);
    });

    it('leaves the history alone before the clean-up is started', async () => {
        await store.set('cli-command-history:user:u1', ['login -p one']);
        await history.initialize();
        await history.useUser('u1');
        await history.whenCleaned();

        expect(history.getHistory()).toEqual(['login -p one']);
    });

    it('survives a store that fails: the history stays and no marker is written', async () => {
        await store.set('cli-command-history', ['login -p hunter2']);
        await history.initialize();
        spyOn(store, 'get').and.rejectWith(new Error('store down'));

        await expectAsync(history.startCleanup()).toBeResolved();

        expect(history.getHistory()).toEqual(['login -p hunter2']);
    });
});

describe('clean-up of the saved history at boot', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(async () => {
        localStorage.clear();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
        await kv.set('cli-command-history', ['login -p hunter2', 'echo ok --token abc']);
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(async () => {
        engine?.destroy();
        engine = undefined;
        container.remove();
        const kv = new CliKeyValueStore();
        await kv.initialize();
        await kv.clear();
    });

    it('rewrites the history saved by an earlier release once the engine has booted', async () => {
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            apiVersion: 3,
            name: 'login-module',
            processors: [processor('login', [param('password', { aliases: ['p'], secret: true })])],
        });
        await engine.start();
        const history = engine.getContext().commandHistory;
        await history.whenCleaned();

        expect(history.getHistory()).toEqual(['login -p ***', 'echo ok --token ***']);
    });
});

describe('the declared-secret rules load lazily', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    const loginModule = {
        apiVersion: 3,
        name: 'login-module',
        processors: [processor('login', [param('password', { aliases: ['p'], secret: true })])],
    };

    it('redacts a command executed right after boot by declaration, in the history and in the event', async () => {
        let event: any;
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            ...loginModule,
            onInit: async (ctx) => {
                ctx.events!.on('command:executed', (e) => (event = e.data));
            },
        });
        await engine.start();
        await engine.execute('login -p hunter2');

        expect(event.command).toBe('login -p ***');
        expect(engine.getContext().commandHistory.getHistory().pop()).toBe('login -p ***');
    });

    it('falls back to the names when the chunk cannot load, and the history still saves', async () => {
        spyOn(redactionChunks, 'declared').and.rejectWith(new Error('chunk 404'));
        let event: any;
        engine = new CliEngine(container, { welcome: false } as any);
        engine.registerModule({
            ...loginModule,
            onInit: async (ctx) => {
                ctx.events!.on('command:executed', (e) => (event = e.data));
            },
        });
        await engine.start();
        await engine.execute('login -p hunter2 --token abc');

        const history = engine.getContext().commandHistory;
        await history.whenCleaned();
        expect(event.command).toBe('login -p hunter2 --token ***');
        expect(history.getHistory().pop()).toBe('login -p hunter2 --token ***');
    });

    it('writes no marker when the chunk cannot load, so the clean-up runs on the next boot', async () => {
        spyOn(redactionChunks, 'declared').and.rejectWith(new Error('chunk 404'));
        const store = new MemoryStore();
        await store.set('cli-command-history', ['login -p hunter2']);
        const history = new CliCommandHistory(store, new CliHistoryRedactors());
        await history.initialize();

        await history.startCleanup();

        expect(history.getHistory()).toEqual(['login -p hunter2']);
        expect(await store.get('cli-command-history:redacted')).toBeUndefined();
    });
});
