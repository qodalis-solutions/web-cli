import { CliCommandProcessorRegistry } from '../lib/registry';
import { ICliCommandProcessor } from '@qodalis/cli-core';

const createProcessor = (
    command: string,
    aliases?: string[],
): ICliCommandProcessor => ({
    command,
    aliases,
    description: `Test ${command}`,
    async processCommand() {},
});

describe('CliCommandProcessorRegistry', () => {
    let registry: CliCommandProcessorRegistry;

    beforeEach(() => {
        registry = new CliCommandProcessorRegistry();
    });

    it('should register and find a processor', () => {
        const proc = createProcessor('test');
        registry.registerProcessor(proc);
        expect(registry.findProcessor('test', [])).toBe(proc);
    });

    it('should find processor by alias', () => {
        const proc = createProcessor('test', ['t']);
        registry.registerProcessor(proc);
        expect(registry.findProcessor('t', [])).toBe(proc);
    });

    it('should return undefined for unknown command', () => {
        expect(registry.findProcessor('unknown', [])).toBeUndefined();
    });

    it('should unregister a processor', () => {
        const proc = createProcessor('test');
        registry.registerProcessor(proc);
        registry.unregisterProcessor(proc);
        expect(registry.findProcessor('test', [])).toBeUndefined();
    });

    it('should not unregister a sealed processor', () => {
        const proc = createProcessor('test');
        proc.metadata = { sealed: true };
        registry.registerProcessor(proc);
        registry.unregisterProcessor(proc);
        expect(registry.findProcessor('test', [])).toBe(proc);
    });

    it('should replace an existing processor', () => {
        const proc1 = createProcessor('test');
        const proc2 = createProcessor('test');
        proc2.description = 'Replaced';
        registry.registerProcessor(proc1);
        registry.registerProcessor(proc2);
        expect(registry.findProcessor('test', [])?.description).toBe(
            'Replaced',
        );
    });

    it('should accept initial processors', () => {
        const proc = createProcessor('init');
        registry = new CliCommandProcessorRegistry([proc]);
        expect(registry.findProcessor('init', [])).toBe(proc);
    });

    it('should find nested processors via chain commands', () => {
        const child: ICliCommandProcessor = {
            command: 'sub',
            description: 'Sub command',
            async processCommand() {},
        };
        const parent = createProcessor('parent');
        parent.processors = [child];
        registry.registerProcessor(parent);
        expect(
            registry.findProcessorInCollection(
                'parent',
                ['sub'],
                registry.processors,
            ),
        ).toBe(child);
    });

    describe('Extension / Merging', () => {
        it('unregistering an extension removes only the sub-commands it added', () => {
            const original = createProcessor('server');
            original.metadata = { sealed: true };
            original.processors = [
                { command: 'list', description: 'List', async processCommand() {} },
            ];
            const logs = createProcessor('server');
            logs.extendsProcessor = true;
            logs.processors = [
                { command: 'logs', description: 'Logs', async processCommand() {} },
            ];
            const jobs = createProcessor('server');
            jobs.extendsProcessor = true;
            jobs.processors = [
                { command: 'jobs', description: 'Jobs', async processCommand() {} },
            ];
            registry.registerProcessor(original);
            registry.registerProcessor(logs);
            registry.registerProcessor(jobs);

            registry.unregisterProcessor(logs);

            const found = registry.findProcessor('server', []);
            expect(found).toBe(original);
            expect(found?.processors?.map((p) => p.command)).toEqual(['list', 'jobs']);

            // Registered again (pkg update): merged again
            registry.registerProcessor(logs);
            expect(found?.processors?.map((p) => p.command)).toEqual(['list', 'jobs', 'logs']);
        });

        it('unregistering an extension never removes an unsealed command it extended', () => {
            const original = createProcessor('notes');
            const extension = createProcessor('notes');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'export', description: 'Export', async processCommand() {} },
            ];
            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            registry.unregisterProcessor(extension);
            expect(registry.findProcessor('notes', [])).toBe(original);
            expect(original.processors).toEqual([]);

            // An extension that merged nothing is a no-op too
            registry.unregisterProcessor(extension);
            expect(registry.findProcessor('notes', [])).toBe(original);
        });

        it('an extension registered without a command to extend is removed normally', () => {
            const extension = createProcessor('standalone');
            extension.extendsProcessor = true;
            registry.registerProcessor(extension);
            registry.unregisterProcessor(extension);
            expect(registry.findProcessor('standalone', [])).toBeUndefined();
        });

        it('should merge sub-processors into the existing processor', () => {
            const original = createProcessor('server');
            original.processors = [
                { command: 'list', description: 'List', async processCommand() {} },
            ];
            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'logs', description: 'Logs', async processCommand() {} },
            ];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            const found = registry.findProcessor('server', []);
            expect(found).toBe(original);
            expect(found?.processors?.length).toBe(2);
            expect(found?.processors?.find(p => p.command === 'list')).toBeDefined();
            expect(found?.processors?.find(p => p.command === 'logs')).toBeDefined();
        });

        it('should not duplicate sub-processors on repeated registration', () => {
            const original = createProcessor('server');
            original.processors = [
                { command: 'list', description: 'List', async processCommand() {} },
            ];
            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'logs', description: 'Logs', async processCommand() {} },
            ];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);
            registry.registerProcessor(extension); // re-register

            const found = registry.findProcessor('server', []);
            expect(found?.processors?.length).toBe(2);
        });

        it('should not replace existing sub-processor with same command', () => {
            const original = createProcessor('server');
            const originalList = { command: 'list', description: 'Original List', async processCommand() {} };
            original.processors = [originalList];
            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'list', description: 'Extension List', async processCommand() {} },
            ];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            const found = registry.findProcessor('server', []);
            const listProc = found?.processors?.find(p => p.command === 'list');
            expect(listProc).toBe(originalList);
        });

        it('should allow extending sealed processors', () => {
            const sealed = createProcessor('help');
            sealed.metadata = { sealed: true };
            sealed.processors = [];
            const extension = createProcessor('help');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'extra', description: 'Extra', async processCommand() {} },
            ];

            registry.registerProcessor(sealed);
            registry.registerProcessor(extension);

            const found = registry.findProcessor('help', []);
            expect(found).toBe(sealed);
            expect(found?.processors?.find(p => p.command === 'extra')).toBeDefined();
        });

        it('should register normally when no existing command to extend', () => {
            const extension = createProcessor('newcmd');
            extension.extendsProcessor = true;

            registry.registerProcessor(extension);

            const found = registry.findProcessor('newcmd', []);
            expect(found).toBe(extension);
        });

        it('should initialize processors array on existing if undefined', () => {
            const original = createProcessor('server');
            // no processors array
            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'logs', description: 'Logs', async processCommand() {} },
            ];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            const found = registry.findProcessor('server', []);
            expect(found).toBe(original);
            expect(found?.processors?.length).toBe(1);
            expect(found?.processors?.[0].command).toBe('logs');
        });

        it('should find merged sub-processor via chain commands', () => {
            const original = createProcessor('server');
            original.processors = [
                { command: 'list', description: 'List', async processCommand() {} },
            ];
            const logsProc = { command: 'logs', description: 'Logs', async processCommand() {} };
            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [logsProc];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            expect(registry.findProcessor('server', ['logs'])).toBe(logsProc);
            expect(registry.findProcessor('server', ['list'])).toBe(original.processors![0]);
        });

        it('should keep original processCommand when extending', async () => {
            const calls: string[] = [];
            const original = createProcessor('server');
            original.processCommand = async () => { calls.push('original'); };
            original.processors = [];

            const extension = createProcessor('server');
            extension.extendsProcessor = true;
            extension.processors = [
                { command: 'logs', description: 'Logs', async processCommand() { calls.push('logs'); } },
            ];

            registry.registerProcessor(original);
            registry.registerProcessor(extension);

            const found = registry.findProcessor('server', [])!;
            await found.processCommand(
                { command: 'server', rawCommand: 'server', chainCommands: [], args: {} },
                {} as any,
            );

            expect(calls).toEqual(['original']);
        });
    });

    describe('Extension before host', () => {
        const ext = (command: string, ...subs: string[]) => {
            const e = createProcessor(command);
            e.extendsProcessor = true;
            e.processors = subs.map((n) => createProcessor(n));
            return e;
        };
        const subNames = (p: ICliCommandProcessor | undefined) =>
            (p?.processors ?? []).map((x) => x.command).sort();

        it('keeps the extension sub-commands when the host registers later', () => {
            const jobs = ext('server', 'jobs');
            const host = createProcessor('server');
            host.processors = [createProcessor('status')];
            registry.registerProcessor(jobs);
            registry.registerProcessor(host);

            expect(registry.processors.length).toBe(1);
            expect(registry.findProcessor('server', [])).toBe(host);
            expect(subNames(host)).toEqual(['jobs', 'status']);
            const jobsSub = registry.findProcessor('server', ['jobs']);
            expect(jobsSub).toBeDefined();
            expect((jobsSub as any).parent).toBe(host);
        });

        it('keeps every extension that arrived before the host', () => {
            registry.registerProcessor(ext('server', 'jobs'));
            registry.registerProcessor(ext('server', 'logs'));
            const host = createProcessor('server');
            registry.registerProcessor(host);

            expect(subNames(host)).toEqual(['jobs', 'logs']);
            expect(registry.findProcessor('server', ['logs'])).toBeDefined();
        });

        it('lets the host win on name clashes', () => {
            const clash = ext('server', 'jobs');
            const host = createProcessor('server');
            const own = createProcessor('jobs');
            host.processors = [own];
            registry.registerProcessor(clash);
            registry.registerProcessor(host);

            expect(registry.findProcessor('server', ['jobs'])).toBe(own);
        });

        it('removes exactly what each extension added after the host took over', () => {
            const jobs = ext('server', 'jobs');
            const logs = ext('server', 'logs');
            const host = createProcessor('server');
            host.processors = [createProcessor('status')];
            registry.registerProcessor(jobs);
            registry.registerProcessor(logs);
            registry.registerProcessor(host);

            registry.unregisterProcessor(jobs);
            expect(subNames(host)).toEqual(['logs', 'status']);
            registry.unregisterProcessor(logs);
            expect(subNames(host)).toEqual(['status']);
            expect(registry.findProcessor('server', [])).toBe(host);
        });

        it('works host first as before', () => {
            const host = createProcessor('server');
            registry.registerProcessor(host);
            const jobs = ext('server', 'jobs');
            registry.registerProcessor(jobs);
            expect(subNames(host)).toEqual(['jobs']);
            registry.unregisterProcessor(jobs);
            expect(subNames(host)).toEqual([]);
        });

        it('behaves as today when the host never arrives', () => {
            const jobs = ext('server', 'jobs');
            registry.registerProcessor(jobs);
            expect(registry.findProcessor('server', ['jobs'])).toBeDefined();
            registry.unregisterProcessor(jobs);
            expect(registry.findProcessor('server', [])).toBeUndefined();
        });

        it('unregistering the host drops it with its merged sub-commands', () => {
            const jobs = ext('server', 'jobs');
            const host = createProcessor('server');
            registry.registerProcessor(jobs);
            registry.registerProcessor(host);
            registry.unregisterProcessor(host);
            expect(registry.findProcessor('server', [])).toBeUndefined();
            registry.unregisterProcessor(jobs);
            expect(registry.findProcessor('server', [])).toBeUndefined();
        });
    });
});
