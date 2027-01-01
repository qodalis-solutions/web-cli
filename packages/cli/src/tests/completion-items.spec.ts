import { ICliCompletionProvider } from '@qodalis/cli-core';
import { CliCompletionEngine } from '../lib/completion/cli-completion-engine';

const stringsProvider = (
    priority: number,
    values: string[],
): ICliCompletionProvider => ({
    priority,
    getCompletions: () => values,
});

describe('CliCompletionEngine.candidates', () => {
    let engine: CliCompletionEngine;

    beforeEach(() => {
        engine = new CliCompletionEngine();
    });

    it('wraps the strings of a provider without getCompletionItems', async () => {
        engine.setProviders([stringsProvider(100, ['alpha', 'beta'])]);
        const { items, context } = await engine.candidates('a', 1);
        expect(items).toEqual([{ value: 'alpha' }, { value: 'beta' }]);
        expect(context.token).toBe('a');
        expect(context.tokenStart).toBe(0);
    });

    it('asks getCompletionItems and completes from its values', async () => {
        engine.setProviders([
            {
                priority: 100,
                getCompletions: () => ['x'],
                getCompletionItems: () => [
                    { value: 'alpha', description: 'First', kind: 'command' },
                ],
            },
        ]);
        const { items } = await engine.candidates('a', 1);
        expect(items).toEqual([
            { value: 'alpha', description: 'First', kind: 'command' },
        ]);
        const result = await engine.complete('a', 1);
        expect(result.action).toBe('complete');
        expect(result.replacement).toBe('alpha');
    });

    it('prefers the first provider with results', async () => {
        engine.setProviders([
            stringsProvider(10, []),
            stringsProvider(20, ['first']),
            {
                priority: 30,
                getCompletions: () => [],
                getCompletionItems: () => [{ value: 'later' }],
            },
        ]);
        const { items } = await engine.candidates('f', 1);
        expect(items).toEqual([{ value: 'first' }]);
    });

    it('supports async providers', async () => {
        engine.setProviders([
            {
                priority: 100,
                getCompletions: async () => [],
                getCompletionItems: async () => [{ value: 'late' }],
            },
        ]);
        const { items } = await engine.candidates('l', 1);
        expect(items).toEqual([{ value: 'late' }]);
    });

    it('skips getCompletionItems that throws and uses getCompletions', async () => {
        engine.setProviders([
            {
                priority: 100,
                getCompletions: () => ['safe'],
                getCompletionItems: () => {
                    throw new Error('boom');
                },
            },
        ]);
        const { items } = await engine.candidates('s', 1);
        expect(items).toEqual([{ value: 'safe' }]);
    });

    it('does not ask getCompletions again when getCompletionItems is empty', async () => {
        let calls = 0;
        engine.setProviders([
            {
                priority: 100,
                getCompletions: () => {
                    calls++;
                    return ['x'];
                },
                getCompletionItems: () => [],
            },
        ]);
        const { items } = await engine.candidates('x', 1);
        expect(items).toEqual([]);
        expect(calls).toBe(0);
    });
});
