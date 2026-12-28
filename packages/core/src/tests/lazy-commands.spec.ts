import { lazyCommands, isLazyCommand, ICliCommandProcessor } from '../lib';

const real = (command: string): ICliCommandProcessor => ({
    command,
    processCommand: async () => undefined,
});

describe('lazyCommands', () => {
    it('returns lazy stubs and does not load', () => {
        const load = jasmine.createSpy('load').and.resolveTo({ processors: [] });
        const stubs = lazyCommands([{ command: 'a' }, { command: 'b' }], load);
        expect(stubs.length).toBe(2);
        expect(stubs.every((s) => s.lazy === true && isLazyCommand(s))).toBeTrue();
        expect(load).not.toHaveBeenCalled();
    });

    it('loads once for every stub and every call', async () => {
        const chunk = [real('a'), real('b')];
        const load = jasmine.createSpy('load').and.resolveTo({ processors: chunk });
        const stubs = lazyCommands([{ command: 'a' }, { command: 'b' }], load);
        const results = await Promise.all([stubs[0].load(), stubs[1].load(), stubs[0].load()]);
        expect(load).toHaveBeenCalledTimes(1);
        expect(results.every((r: ICliCommandProcessor[]) => r === chunk)).toBeTrue();
        await stubs[1].load();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('rejects when the load rejects and tries again on the next call', async () => {
        const load = jasmine.createSpy('load').and.returnValues(Promise.reject(new Error('offline')), Promise.resolve({ processors: [real('a')] }));
        const [stub] = lazyCommands([{ command: 'a' }], load);
        await expectAsync(stub.load()).toBeRejectedWithError('offline');
        expect(load).toHaveBeenCalledTimes(1);
        expect((await stub.load()).length).toBe(1);
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('copies every manifest field and nests sub-commands as stubs', () => {
        const manifest = {
            command: 'cal',
            aliases: ['calendar'],
            description: 'A calendar',
            descriptionKey: 'cli.cal.description',
            longDescription: 'Long',
            examples: ['cal 2027'],
            version: '2.0.0',
            acceptsRawInput: true,
            valueRequired: true,
            supportsJsonOutput: true,
            metadata: { module: 'cal', sealed: true },
            parameters: [{ name: 'year', description: 'Year', required: false, type: 'number' as const }],
            stateConfiguration: { initialState: { a: 1 }, storeName: 'cal' },
            configurationOptions: [{ key: 'week', label: 'Week', description: 'Start', type: 'string' as const, defaultValue: 'mon' }],
            processors: [{ command: 'next', description: 'Next month', processors: [{ command: 'deep' }] }],
        };
        const [stub] = lazyCommands([manifest as any], async () => ({ processors: [] }));
        const { processors, ...rest } = manifest;
        for (const [k, v] of Object.entries(rest)) expect((stub as any)[k]).toEqual(v);
        expect(stub.processors?.length).toBe(1);
        const next = stub.processors![0] as any;
        expect(next.lazy).toBeTrue();
        expect(next.command).toBe('next');
        expect(next.description).toBe('Next month');
        expect(next.parent).toBe(stub);
        expect(next.processors[0].command).toBe('deep');
        expect(next.load).toBe((stub as any).load);
        expect(processors.length).toBe(1);
    });

    it('gives the stubs of one call one group and a path, without loading', () => {
        const load = jasmine.createSpy('load').and.resolveTo({ processors: [] });
        const a = lazyCommands([{ command: 'a', processors: [{ command: 'x' }] }, { command: 'b' }], load);
        const other = lazyCommands([{ command: 'c' }], load);
        expect(a[0].group).toBe(a[1].group);
        expect((a[0].processors![0] as any).group).toBe(a[0].group);
        expect(other[0].group).not.toBe(a[0].group);
        expect(a[0].groupPath).toEqual(['a']);
        expect((a[0].processors![0] as any).groupPath).toEqual(['a', 'x']);
        expect(load).not.toHaveBeenCalled();
    });

    it('carries extendsProcessor', () => {
        const [stub] = lazyCommands([{ command: 'server', extendsProcessor: true }], async () => ({ processors: [] }));
        expect(stub.extendsProcessor).toBeTrue();
    });

    it('never runs a stub', () => {
        const [stub] = lazyCommands([{ command: 'a' }], async () => ({ processors: [] }));
        expect(() => stub.processCommand({} as any, {} as any)).toThrowError('lazy command was not resolved');
    });
});
