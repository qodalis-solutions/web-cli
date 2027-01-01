import {
    CliCompletionItem,
    ICliCommandProcessor,
    ICliCompletionProvider,
} from '@qodalis/cli-core';
import { CliCompletionEngine } from '../lib/completion/cli-completion-engine';
import { CliCommandCompletionProvider } from '../lib/completion/cli-command-completion-provider';
import { CliCommandProcessorRegistry } from '../lib/registry/cli-command-processor-registry';
import { candidateLines } from '../lib/overlays/candidate-list';
import { CliParameterCompletionProvider } from '../lib/completion/cli-parameter-completion-provider';
import { Suggestions, SuggestionsHost } from '../lib/overlays/suggestions';

const processor = (
    command: string,
    description: string,
): ICliCommandProcessor => ({
    command,
    description,
    processCommand: async () => {},
});

describe('Suggestions', () => {
    let container: HTMLElement;
    let registry: CliCommandProcessorRegistry;
    let engine: CliCompletionEngine;
    let line: { text: string; cursorPosition: number };
    let idle: boolean;
    let mode: 'popover' | 'list';
    let applied: { replacement: string; token: string; partial?: boolean }[];
    let printed: string[][];
    let suggestions: Suggestions;
    let cells: { cursorX: number };
    let globals: any[];
    let ghostHides: number;

    const flush = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    const type = async (text: string) => {
        line.text = text;
        line.cursorPosition = text.length;
        suggestions.typed();
        jasmine.clock().tick(120);
        await flush();
    };
    const rows = () =>
        Array.from(container.querySelectorAll('[role=option]')).map(
            (r) => r.textContent,
        );
    const makeHost = (): SuggestionsHost =>
        ({
            terminal: {
                element: container,
                cols: 80,
                rows: 24,
                buffer: { active: cells },
                onResize: () => ({ dispose: () => {} }),
                onScroll: () => ({ dispose: () => {} }),
                options: { theme: {} },
            } as any,
            container,
            lineBuffer: line,
            completionEngine: engine,
            registry,
            translator: {
                t: (_k: string, fallback: string) => fallback,
            } as any,
            mode: () => mode,
            isIdleAtPrompt: () => idle,
            applyCompletion: (replacement, context, partial) =>
                applied.push({ replacement, token: context.token, partial }),
            printBelowPrompt: (lines) => printed.push(lines),
            globals: () => globals,
            hideGhost: () => ghostHides++,
            history: () => [],
            hiddenCommands: () => [],
            setLine: () => {},
        }) as SuggestionsHost;

    beforeEach(() => {
        jasmine.clock().install();
        container = document.createElement('div');
        container.style.cssText = 'position:relative;width:800px;height:480px';
        const screen = document.createElement('div');
        screen.className = 'xterm-screen';
        screen.style.cssText = 'width:800px;height:480px';
        container.appendChild(screen);
        document.body.appendChild(container);
        registry = new CliCommandProcessorRegistry();
        registry.registerProcessor(
            processor('pkg', 'Install and manage packages'),
        );
        registry.registerProcessor(
            processor('pkill', 'Stop a running process'),
        );
        engine = new CliCompletionEngine();
        engine.setProviders([new CliCommandCompletionProvider(registry)]);
        line = { text: '', cursorPosition: 0 };
        cells = { cursorX: 2 };
        idle = true;
        mode = 'popover';
        applied = [];
        printed = [];
        globals = [];
        ghostHides = 0;
        suggestions = new Suggestions(makeHost());
    });

    afterEach(() => {
        suggestions.destroy();
        container.remove();
        jasmine.clock().uninstall();
    });

    it('opens by itself while typing a command and closes when nothing matches', async () => {
        await type('pk');
        expect(suggestions.open).toBeTrue();
        expect(rows().length).toBe(2);
        expect(rows()[0]).toContain('pkg');
        expect(rows()[0]).toContain('Install and manage packages');
        await type('pkx');
        expect(suggestions.open).toBeFalse();
    });

    it('does not open for values by itself but opens on Tab', async () => {
        const values: ICliCompletionProvider = {
            priority: 50,
            getCompletions: () => [],
            getCompletionItems: (): CliCompletionItem[] => [
                { value: 'dark', kind: 'value' },
                { value: 'dracula', kind: 'value' },
            ],
        };
        engine.setProviders([values]);
        await type('theme apply d');
        expect(suggestions.open).toBeFalse();
        const handled = await suggestions.tab();
        expect(handled).toBeTrue();
        expect(suggestions.open).toBeTrue();
        expect(rows().length).toBe(2);
    });

    it('moves with Up and Down and accepts with Tab', async () => {
        await type('pk');
        expect(suggestions.handleKey('\u001B[B')).toBeTrue();
        expect(suggestions.handleKey('\u001B[B')).toBeTrue();
        expect(suggestions.handleKey('\u001B[A')).toBeTrue();
        expect(suggestions.hasSelection).toBeTrue();
        expect(suggestions.handleKey('\t')).toBeTrue();
        expect(applied).toEqual([
            { replacement: 'pkg', token: 'pk', partial: undefined },
        ]);
        expect(suggestions.open).toBeFalse();
    });

    it('accepts the first item on Tab with nothing selected', async () => {
        await type('pk');
        expect(suggestions.handleKey('\t')).toBeTrue();
        expect(applied[0].replacement).toBe('pkg');
    });

    it('runs the line on Enter when nothing was selected', async () => {
        await type('pk');
        expect(suggestions.handleKey('\r')).toBeFalse();
        expect(suggestions.open).toBeFalse();
        expect(applied.length).toBe(0);
    });

    it('accepts on Enter after the selection moved', async () => {
        await type('pk');
        suggestions.handleKey('\u001B[B');
        suggestions.handleKey('\u001B[B');
        expect(suggestions.handleKey('\r')).toBeTrue();
        expect(applied[0].replacement).toBe('pkill');
    });

    it('closes on Esc and leaves Up to the history with nothing selected', async () => {
        await type('pk');
        expect(suggestions.handleKey('\u001B')).toBeTrue();
        expect(suggestions.open).toBeFalse();
        await type('pk');
        expect(suggestions.handleKey('\u001B[A')).toBeFalse();
        expect(suggestions.open).toBeFalse();
    });

    it('drops an answer that arrives after the line changed', async () => {
        let release!: (v: string[]) => void;
        engine.setProviders([
            {
                priority: 1,
                getCompletions: () =>
                    new Promise<string[]>((r) => (release = r)),
            },
        ]);
        line.text = 'pk';
        line.cursorPosition = 2;
        suggestions.typed();
        jasmine.clock().tick(120);
        await flush();
        line.text = 'pkg';
        line.cursorPosition = 3;
        release(['pkg', 'pkill']);
        await flush();
        expect(suggestions.open).toBeFalse();
    });

    it('drops an answer that arrives after a command started', async () => {
        let release!: (v: string[]) => void;
        engine.setProviders([
            {
                priority: 1,
                getCompletions: () =>
                    new Promise<string[]>((r) => (release = r)),
            },
        ]);
        line.text = 'pk';
        line.cursorPosition = 2;
        suggestions.typed();
        jasmine.clock().tick(120);
        await flush();
        idle = false;
        release(['pkg', 'pkill']);
        await flush();
        expect(suggestions.open).toBeFalse();
    });

    it('never opens in list mode and prints the 3.6 columns', async () => {
        mode = 'list';
        await type('pk');
        expect(suggestions.open).toBeFalse();
        expect(await suggestions.tab()).toBeFalse();
        suggestions.printCandidates(['alpha', 'beta', 'gamma']);
        expect(printed).toEqual([
            candidateLines(['alpha', 'beta', 'gamma'], 80),
        ]);
    });

    it('completes the common prefix on Tab and opens the popover', async () => {
        registry.registerProcessor(processor('pkgx', 'Another'));
        line.text = 'p';
        line.cursorPosition = 1;
        expect(await suggestions.tab()).toBeTrue();
        expect(applied[0]).toEqual({
            replacement: 'pk',
            token: 'p',
            partial: true,
        });
        expect(suggestions.open).toBeTrue();
    });

    it('does not handle Tab with a single candidate', async () => {
        line.text = 'pki';
        line.cursorPosition = 3;
        expect(await suggestions.tab()).toBeFalse();
    });

    describe('review round', () => {
        const help = {
            name: 'help',
            description: 'Show help',
            type: 'boolean',
        };

        it('S1: opens by itself in option position, global parameters included', async () => {
            globals = [help];
            registry.registerProcessor({
                ...processor('pkx', 'Has options'),
                parameters: [
                    {
                        name: 'force',
                        description: 'Force it',
                        type: 'boolean',
                    } as any,
                ],
            });
            engine.setProviders([
                new CliCommandCompletionProvider(registry),
                new CliParameterCompletionProvider(registry, {
                    getGlobalParameters: () => globals,
                } as any),
            ]);
            await type('pkx -');
            expect(suggestions.open).toBeTrue();
            expect(rows().join('|')).toContain('--help');
            expect(rows().join('|')).toContain('Show help');
            expect(rows().join('|')).toContain('--force');
            await type('pkx --he');
            expect(suggestions.open).toBeTrue();
            expect(rows().length).toBe(1);
        });

        it('S2: a reopened popover has no selection, so Enter runs the line and Up walks the history', async () => {
            await type('pk');
            suggestions.handleKey('\u001B[B');
            suggestions.handleKey('\u001B[B');
            suggestions.handleKey('\u001B');
            await type('pk');
            expect(suggestions.hasSelection).toBeFalse();
            expect(suggestions.handleKey('\r')).toBeFalse();
            expect(applied.length).toBe(0);
            await type('pk');
            expect(suggestions.handleKey('\u001B[A')).toBeFalse();
        });

        it('S3: a popover opened by Tab in a value position keeps filtering while typing', async () => {
            engine.setProviders([
                {
                    priority: 1,
                    getCompletions: (c) =>
                        ['dark', 'dracula', 'light'].filter((v) =>
                            v.startsWith(c.token),
                        ),
                    getCompletionItems: (c): CliCompletionItem[] =>
                        ['dark', 'dracula', 'light']
                            .filter((v) => v.startsWith(c.token))
                            .map((value) => ({ value, kind: 'value' })),
                },
            ]);
            line.text = 'theme apply d';
            line.cursorPosition = 13;
            expect(await suggestions.tab()).toBeTrue();
            await type('theme apply da');
            expect(suggestions.open).toBeTrue();
            expect(rows()).toEqual(['dark']);
            await type('theme apply x');
            expect(suggestions.open).toBeFalse();
        });

        it('I2: a Tab whose answer arrives after the line changed does nothing (no fall back)', async () => {
            let release!: (v: string[]) => void;
            engine.setProviders([
                {
                    priority: 1,
                    getCompletions: () =>
                        new Promise<string[]>((r) => (release = r)),
                },
            ]);
            line.text = 'pk';
            line.cursorPosition = 2;
            const pending = suggestions.tab();
            await flush();
            line.text = 'pkg --x';
            line.cursorPosition = 7;
            release(['pkg', 'pkill']);
            expect(await pending).toBeTrue();
            expect(suggestions.open).toBeFalse();
        });

        it('M2: no provider is asked in a position that cannot auto-open', async () => {
            let asked = 0;
            engine.setProviders([
                {
                    priority: 1,
                    getCompletions: () => {
                        asked++;
                        return [];
                    },
                },
            ]);
            await type('theme apply d');
            await type('pkg ');
            await type('pkg --sides ');
            expect(asked).toBe(0);
            await type('pk');
            expect(asked).toBe(1);
        });

        it('M3: Tab on a list that is stale is not swallowed', async () => {
            await type('pk');
            line.text = 'pkx';
            line.cursorPosition = 3;
            expect(suggestions.handleKey('\t')).toBeFalse();
            expect(suggestions.open).toBeFalse();
            expect(applied.length).toBe(0);
        });

        it('M4: Tab cancels the pending typing timer', async () => {
            line.text = 'pk';
            line.cursorPosition = 2;
            suggestions.typed();
            const handled = suggestions.tab();
            jasmine.clock().tick(200);
            expect(await handled).toBeTrue();
            expect(suggestions.open).toBeTrue();
        });

        it('M6: the ghost text is hidden when a selection begins', async () => {
            await type('pk');
            suggestions.handleKey('\u001B[B');
            expect(ghostHides).toBe(1);
            suggestions.handleKey('\u001B[B');
            expect(ghostHides).toBe(1);
        });

        it('M7: a destroyed controller starts no timer', async () => {
            suggestions.destroy();
            line.text = 'pk';
            line.cursorPosition = 2;
            suggestions.typed();
            jasmine.clock().tick(200);
            await flush();
            expect(container.querySelector('[role=listbox]')).toBeNull();
        });

        it('M8: in list mode typing never queries the providers', async () => {
            mode = 'list';
            let asked = 0;
            engine.setProviders([
                {
                    priority: 1,
                    getCompletions: () => {
                        asked++;
                        return ['pkg'];
                    },
                },
            ]);
            await type('pk');
            expect(asked).toBe(0);
        });
    });

    it('removes its element on destroy', async () => {
        await type('pk');
        suggestions.destroy();
        expect(container.querySelector('[role=listbox]')).toBeNull();
    });

    it('lays out columns like 3.6', () => {
        expect(candidateLines(['a', 'bb', 'ccc'], 12)).toEqual([
            'a    bb   ',
            'ccc  ',
        ]);
    });
});
