import { lazyCommands } from '@qodalis/cli-core';
import { CliCommandProcessorRegistry } from '../lib/registry';
import {
    commandItems,
    historyItems,
} from '../lib/overlays/picker-sources';

const translator = (texts: Record<string, string> = {}): any => ({
    t: (key: string, fallback: string) => texts[key] ?? fallback,
});

describe('picker sources', () => {
    it('lists the history newest first without duplicates or empty entries', () => {
        expect(
            historyItems(['a', 'b', 'a', '', 'c', '  ']).map((i) => i.label),
        ).toEqual(['c', 'a', 'b']);
    });

    describe('commandItems', () => {
        let registry: CliCommandProcessorRegistry;

        beforeEach(() => {
            registry = new CliCommandProcessorRegistry();
            registry.registerProcessor({
                command: 'pkg',
                description: 'Packages',
                processCommand: async () => {},
                processors: [
                    {
                        command: 'add',
                        description: 'Add a package',
                        processCommand: async () => {},
                    },
                    {
                        command: 'ls',
                        description: 'List packages',
                        processCommand: async () => {},
                    },
                ],
            });
            registry.registerProcessor({
                command: 'secret',
                description: 'Hidden',
                metadata: { hidden: true },
                processCommand: async () => {},
            });
            const load = jasmine
                .createSpy('load')
                .and.rejectWith(new Error('must not load'));
            registry.registerProcessor(
                lazyCommands(
                    [{ command: 'vault', description: 'Vault of secrets' }],
                    load,
                )[0],
            );
        });

        it('gives commands with their sub-commands, and the lazy stub from its manifest', () => {
            const items = commandItems(registry, translator());
            expect(items.map((i) => i.label)).toEqual([
                'pkg',
                'pkg add',
                'pkg ls',
                'vault',
            ]);
            expect(items[1].description).toBe('Add a package');
            expect(items[3].description).toBe('Vault of secrets');
        });

        it('translates the descriptions', () => {
            const items = commandItems(
                registry,
                translator({
                    'cli.pkg.description': 'Pakete',
                    'cli.pkg.add.description': 'Paket hinzufügen',
                }),
            );
            expect(items[0].description).toBe('Pakete');
            expect(items[1].description).toBe('Paket hinzufügen');
            expect(items[2].description).toBe('List packages');
        });

        it('adds the server commands a local command hides, as server:command', () => {
            const items = commandItems(registry, translator(), [
                { server: 'ratebell', command: 'users' },
            ]);
            expect(items[items.length - 1]).toEqual({
                id: 'ratebell:users',
                label: 'ratebell:users',
                description: 'ratebell',
            });
        });

        it('is empty for a registry that cannot describe itself', () => {
            expect(
                commandItems({ processors: [] } as any, translator()),
            ).toEqual([]);
        });
    });
});
