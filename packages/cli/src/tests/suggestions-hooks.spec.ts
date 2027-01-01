import { ICliCommandProcessor } from '@qodalis/cli-core';
import { CliCompletionEngine } from '../lib/completion/cli-completion-engine';
import { CliCommandCompletionProvider } from '../lib/completion/cli-command-completion-provider';
import { CliCommandHistory } from '../lib/services/cli-command-history';
import { CliCommandProcessorRegistry } from '../lib/registry/cli-command-processor-registry';
import { CliLineBuffer } from '../lib/input/cli-line-buffer';
import { CommandLineMode, overlayChunks } from '../lib/input/command-line-mode';
import { candidateLines } from '../lib/overlays/candidate-list';

const processor = (command: string): ICliCommandProcessor => ({
    command,
    description: `Test ${command}`,
    processCommand: async () => {},
});

describe('CommandLineMode suggestion hooks', () => {
    const realChunks = overlayChunks.suggestions;
    let container: HTMLElement;
    let writes: string[];
    let line: CliLineBuffer;
    let mode: CommandLineMode;
    let setting: 'popover' | 'list' | undefined;
    let optionSetting: 'popover' | 'list' | undefined;
    let submitted: { text: string; popoverOpen: boolean }[];

    const flush = async () => {
        for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r));
    };
    const popover = () =>
        container.querySelector('[role=listbox][data-visible]');

    beforeEach(async () => {
        setting = undefined;
        optionSetting = undefined;
        writes = [];
        submitted = [];
        container = document.createElement('div');
        container.style.cssText = 'position:relative;width:800px;height:480px';
        const screen = document.createElement('div');
        screen.className = 'xterm-screen';
        screen.style.cssText = 'width:800px;height:480px';
        container.appendChild(screen);
        document.body.appendChild(container);

        const registry = new CliCommandProcessorRegistry();
        registry.registerProcessor(processor('pkg'));
        registry.registerProcessor(processor('pkill'));
        const engine = new CliCompletionEngine();
        engine.setProviders([new CliCommandCompletionProvider(registry)]);
        line = new CliLineBuffer();
        const store = {
            data: new Map<string, any>(),
            get: async (k: string) => store.data.get(k),
            set: async (k: string, v: any) => void store.data.set(k, v),
            remove: async () => {},
            clear: async () => {},
        };
        const services: Record<string, any> = {
            'cli-processors-registry': registry,
            'cli-translation-service': {
                t: (_k: string, fallback: string) => fallback,
            },
            'cli-state-store-manager': {
                getStateStore: () => ({
                    getState: () => ({ system: { suggestions: setting } }),
                }),
            },
        };
        const context: any = {
            services: {
                get: (t: string) => services[t],
                getRequired: (t: string) => services[t],
            },
            get options() {
                return { suggestions: optionSetting };
            },
            submitCommand: async (text: string) => {
                submitted.push({ text, popoverOpen: !!popover() });
            },
            setContextProcessor: () => {},
        };
        const host: any = {
            terminal: {
                element: container,
                write: (d: string) => writes.push(d),
                writeln: () => {},
                cols: 80,
                rows: 24,
                options: { theme: {} },
                buffer: { active: { cursorX: 2, cursorY: 0 } },
                onResize: () => ({ dispose: () => {} }),
                onScroll: () => ({ dispose: () => {} }),
            },
            lineBuffer: line,
            lineRenderer: {
                clearLine: () => {},
                refreshLine: () => {},
                renderGhostText: () => {},
                endLine: () => {},
                setCursorRow: () => {},
                getPromptLength: () => 2,
                getPromptString: () => '$ ',
            },
            completionEngine: engine,
            commandHistory: new CliCommandHistory(store as any),
            getPromptOptions: () => ({}),
            getPromptLength: () => 2,
            setPromptLength: () => {},
            getExecutionContext: () => context,
            isProgressRunning: () => false,
            isRawModeActive: () => false,
            abort: () => {},
            showPrompt: () => {},
        };
        mode = new CommandLineMode(host);
        mode.activate();
        await host.commandHistory.initialize();
    });

    afterEach(() => {
        mode.deactivate();
        container.remove();
        overlayChunks.suggestions = realChunks;
    });

    it('prints the candidates one per line when the chunk cannot load', async () => {
        overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
        await mode.handleInput('p');
        await mode.handleInput('k');
        expect(line.text).toBe('pk');
        await mode.handleInput('\t');
        await mode.handleInput('\t');
        const output = writes.join('');
        expect(output).toContain('pkg\r\n');
        expect(output).toContain('pkill\r\n');
        expect(output).not.toContain('pkg  ');
    });

    it('keeps the 3.6 Tab sequence in list mode', async () => {
        optionSetting = 'list';
        await mode.handleInput('p');
        await mode.handleInput('k');
        await flush();
        await mode.handleInput('\t');
        await mode.handleInput('\t');
        expect(writes.join('')).toContain(
            '\r\n' +
                candidateLines(['pkg', 'pkill'], 80)
                    .map((l) => l + '\r\n')
                    .join(''),
        );
        expect(popover()).toBeNull();
    });

    it('opens the popover on Tab in popover mode and prints nothing', async () => {
        await mode.handleInput('p');
        await mode.handleInput('k');
        await mode.handleInput('\t');
        expect(popover()).not.toBeNull();
        expect(writes.join('')).not.toContain('pkill');
    });

    it('lets the stored setting override the host option', async () => {
        optionSetting = 'popover';
        setting = 'list';
        await mode.handleInput('p');
        await mode.handleInput('k');
        await flush();
        expect(popover()).toBeNull();
        await mode.handleInput('\t');
        expect(popover()).toBeNull();
    });

    it('closes the popover before the command starts on Enter', async () => {
        await mode.handleInput('p');
        await mode.handleInput('k');
        await flush();
        await flush();
        expect(popover()).not.toBeNull();
        await mode.handleInput('\r');
        expect(submitted).toEqual([{ text: 'pk', popoverOpen: false }]);
    });

    it('removes the overlay when the mode is deactivated', async () => {
        await mode.handleInput('p');
        await mode.handleInput('k');
        await mode.handleInput('\t');
        expect(container.querySelector('[role=listbox]')).not.toBeNull();
        mode.deactivate();
        expect(container.querySelector('[role=listbox]')).toBeNull();
    });

    it('I1: no ghost text is left behind after the popover accepted a single candidate', async () => {
        const ghosts: string[] = [];
        (mode as any).host.lineRenderer.renderGhostText = (t: string) =>
            ghosts.push(t);
        await mode.handleInput('p');
        await mode.handleInput('k');
        await mode.handleInput('i');
        await flush();
        await flush();
        expect(popover()).not.toBeNull();
        expect(ghosts).toEqual(['ll']);
        ghosts.length = 0;
        await mode.handleInput('\t');
        expect(line.text).toBe('pkill ');
        expect(ghosts).toEqual([]);
        expect((mode as any).ghostText).toBe('');
    });

    it('I3: a controller that fails to build falls back to the 3.6 Tab path and logs nothing', async () => {
        overlayChunks.suggestions = () =>
            Promise.resolve({
                createSuggestions: () => {
                    throw new Error('broken');
                },
            }) as any;
        await mode.handleInput('p');
        await mode.handleInput('k');
        await flush();
        await mode.handleInput('\t');
        await mode.handleInput('\t');
        expect(writes.join('')).toContain('pkill');
    });

    it('M1: after a failed load only Tab tries again', async () => {
        let loads = 0;
        overlayChunks.suggestions = () => {
            loads++;
            return Promise.reject(new Error('offline'));
        };
        for (const ch of 'pkg') await mode.handleInput(ch);
        await flush();
        expect(loads).toBe(1);
        await mode.handleInput('\t');
        expect(loads).toBe(2);
    });
});
