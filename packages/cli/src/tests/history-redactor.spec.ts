import {
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliKeyValueStore,
    lazyCommands,
} from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { CliCommandProcessorRegistry } from '../lib/registry';
import { createSecretRedactor } from '../lib/services/cli-secret-redactor';
import { CliCommandHistory } from '../lib/services/cli-command-history';
import { CliHistoryRedactors } from '../lib/services/cli-history-redactors';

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
