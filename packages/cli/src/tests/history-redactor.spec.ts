import { ICliKeyValueStore } from '@qodalis/cli-core';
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
