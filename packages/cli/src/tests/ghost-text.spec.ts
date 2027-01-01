import { CliCompletionEngine } from '../lib/completion/cli-completion-engine';
import { CliCommandCompletionProvider } from '../lib/completion/cli-command-completion-provider';
import { CliCommandProcessorRegistry } from '../lib/registry/cli-command-processor-registry';
import { CliCommandHistory } from '../lib/services/cli-command-history';
import { CliLineBuffer } from '../lib/input/cli-line-buffer';
import { CommandLineMode } from '../lib/input/command-line-mode';

describe('CliCompletionEngine.completeSingle', () => {
    let engine: CliCompletionEngine;

    beforeEach(() => {
        const registry = new CliCommandProcessorRegistry();
        registry.registerProcessor({
            command: 'theme',
            description: 'test',
            processCommand: async () => {},
        });
        registry.registerProcessor({
            command: 'time',
            description: 'test',
            processCommand: async () => {},
        });
        engine = new CliCompletionEngine();
        engine.setProviders([new CliCommandCompletionProvider(registry)]);
    });

    it('returns null when input is empty', async () => {
        const result = await engine.completeSingle('', 0);
        expect(result).toBeNull();
    });

    it('returns null when multiple candidates exist', async () => {
        const result = await engine.completeSingle('t', 1);
        expect(result).toBeNull();
    });

    it('returns full command when single match', async () => {
        const result = await engine.completeSingle('them', 4);
        expect(result).toBe('theme');
    });

    it('returns null when no match', async () => {
        const result = await engine.completeSingle('zzz', 3);
        expect(result).toBeNull();
    });
});

describe('Ghost text from history', () => {
    let rendered: string[];
    let line: CliLineBuffer;
    let mode: CommandLineMode;
    let history: CliCommandHistory;

    const type = async (text: string) => {
        for (const ch of text) await mode.handleInput(ch);
        await new Promise((r) => setTimeout(r, 200));
    };

    beforeEach(async () => {
        rendered = [];
        const data = new Map<string, any>();
        history = new CliCommandHistory({
            get: async (k: string) => data.get(k),
            set: async (k: string, v: any) => void data.set(k, v),
            remove: async () => {},
            clear: async () => {},
        } as any);
        await history.addCommand('server health local');
        await history.addCommand('server add x');
        await history.addCommand('server h');
        const registry = new CliCommandProcessorRegistry();
        registry.registerProcessor({
            command: 'server',
            description: 'test',
            processCommand: async () => {},
        });
        registry.registerProcessor({
            command: 'serve',
            description: 'test',
            processCommand: async () => {},
        });
        registry.registerProcessor({
            command: 'weather',
            description: 'test',
            processCommand: async () => {},
        });
        const engine = new CliCompletionEngine();
        engine.setProviders([new CliCommandCompletionProvider(registry)]);
        line = new CliLineBuffer();
        mode = new CommandLineMode({
            terminal: {
                write: () => {},
                writeln: () => {},
                cols: 80,
                rows: 24,
            },
            lineBuffer: line,
            lineRenderer: {
                clearLine: () => {},
                refreshLine: () => {},
                renderGhostText: (t: string) => rendered.push(t),
                endLine: () => {},
                setCursorRow: () => {},
                getPromptLength: () => 2,
                getPromptString: () => '$ ',
            },
            completionEngine: engine,
            commandHistory: history,
            getPromptOptions: () => ({}),
            getPromptLength: () => 2,
            setPromptLength: () => {},
            getExecutionContext: () => ({}),
            isProgressRunning: () => false,
            isRawModeActive: () => false,
            abort: () => {},
            showPrompt: () => {},
        } as any);
        // The popover is not under test here
        (mode as any).suggestions = () => Promise.resolve(undefined);
        mode.activate();
        await history.initialize();
    });

    it('offers the rest of the newest longer history entry', async () => {
        await type('server h');
        expect(rendered).toEqual(['ealth local']);
    });

    it('prefers a single completion candidate over history', async () => {
        await type('wea');
        expect(rendered).toEqual(['ther']);
    });

    it('accepts the whole entry with the right arrow', async () => {
        await type('server h');
        await mode.handleInput('\u001B[C');
        expect(line.text).toBe('server health local');
    });

    it('offers nothing for an entry equal to the line', async () => {
        await type('server add x');
        expect(rendered).toEqual([]);
    });

    it('offers nothing while the popover has a selection', async () => {
        (mode as any).suggest = { hasSelection: true, handleKey: () => false };
        await type('server h');
        expect(rendered).toEqual([]);
    });
});
