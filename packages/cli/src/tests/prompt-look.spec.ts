import { resetLookCacheForSpecs } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import {
    CliTerminalLineRenderer,
    PromptOptions,
} from '../lib/input/cli-terminal-line-renderer';

describe('prompt look', () => {
    const renderer = (cols: number) =>
        new CliTerminalLineRenderer({ cols } as any, {} as any);
    const prompt = (options: PromptOptions, cols = 80) =>
        renderer(cols).getPromptString({ look: 'modern', ...options });

    it('is a blue ~ and a green ❯', () => {
        expect(prompt({})).toBe('\x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ');
    });

    it('shows the user name muted', () => {
        expect(prompt({ userName: 'nicolae' })).toBe(
            '\x1b[90mnicolae\x1b[0m \x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
    });

    it('drops the user name on a narrow terminal', () => {
        expect(prompt({ userName: 'nicolae' }, 40)).toBe(
            '\x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
        expect(prompt({ anonymousName: 'anonymous' }, 40)).toBe(
            '\x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
    });

    it('shows the anonymous name muted', () => {
        expect(prompt({ anonymousName: 'anonymous' })).toBe(
            '\x1b[90manonymous\x1b[0m \x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
    });

    it('shows a context processor in the accent colour instead of the user name', () => {
        const p = prompt({ contextProcessor: 'server', userName: 'nicolae' });
        expect(p).toBe(
            '\x1b[36mserver\x1b[0m \x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
        expect(prompt({ contextProcessor: 'server' }, 40)).toContain(
            '\x1b[36mserver\x1b[0m ',
        );
    });

    it('shows no name when it is hidden', () => {
        expect(prompt({ userName: 'nicolae', hideUserName: true })).toBe(
            '\x1b[34m~\x1b[0m \x1b[32m❯\x1b[0m ',
        );
    });

    it('turns the ❯ red when the last command failed', () => {
        expect(prompt({ failed: true })).toBe(
            '\x1b[34m~\x1b[0m \x1b[31m❯\x1b[0m ',
        );
    });

    it('shortens the home folder on a narrow terminal', () => {
        const options = {
            pathProvider: () => '/home/n/projects',
            homeDir: '/home/n',
        };
        expect(prompt(options, 40)).toContain('\x1b[34m~/projects\x1b[0m');
        expect(prompt(options, 80)).toContain(
            '\x1b[34m/home/n/projects\x1b[0m',
        );
    });

    it('counts ❯ as one cell', () => {
        expect(renderer(80).getPromptLength({ look: 'modern' })).toBe(
            '~ ❯ '.length,
        );
    });

    it('keeps the legacy string without a look', () => {
        expect(renderer(80).getPromptString({})).toBe('\x1b[34m~\x1b[0m$ ');
    });

    describe('on an engine', () => {
        let container: HTMLElement;
        let engine: CliEngine | undefined;

        beforeEach(async () => {
            localStorage.removeItem('qodalis-cli:look');
            resetLookCacheForSpecs();
            container = document.createElement('div');
            container.style.width = '800px';
            container.style.height = '400px';
            document.body.appendChild(container);
            engine = new CliEngine(container, { welcome: false });
            // A command that runs until it is aborted
            engine.registerModule({
                apiVersion: 3,
                name: 'prompt-look-hang',
                processors: [
                    {
                        command: 'hang',
                        description: 'Runs until aborted',
                        processCommand: (_command: any, context: any) =>
                            new Promise<void>((resolve) => {
                                const sub = (context as any).onAbort.subscribe(
                                    () => {
                                        sub.unsubscribe();
                                        resolve();
                                    },
                                );
                            }),
                    },
                    ...[0, 2].map((code) => ({
                        command: `quit${code}`,
                        description: `Exits with ${code}`,
                        processCommand: async (_command: any, context: any) =>
                            context.process.exit(code),
                    })),
                ],
            } as any);
            await engine.start();
        });
        afterEach(() => {
            engine?.destroy();
            engine = undefined;
            container.remove();
        });

        const current = () => {
            const context = engine!.getContext();
            return context.lineRenderer.getPromptString(
                context.getPromptOptions(),
            );
        };

        it('is red after a failed command, green after a successful one, and an empty Enter changes nothing', async () => {
            expect(current()).toContain('\x1b[32m❯');
            await engine!.getContext().submitCommand('no-such-command-xyz');
            expect(current()).toContain('\x1b[31m❯');
            await engine!.getContext().submitCommand('');
            expect(current()).toContain('\x1b[31m❯');
            await engine!.getContext().submitCommand('version');
            expect(current()).toContain('\x1b[32m❯');
        });

        it('is red after Ctrl+C aborted a running command', async () => {
            const context = engine!.getContext();
            const running = context.submitCommand('hang');
            await new Promise((r) => setTimeout(r, 100));
            context.abort();
            await running;
            expect(context.lastExitCode).toBe(130);
            expect(current()).toContain('\x1b[31m❯');
        });

        it('is green after process.exit(0), which aborts the command too', async () => {
            const context = engine!.getContext();
            await context.submitCommand('quit0');
            expect(context.lastExitCode).toBe(0);
            expect(current()).toContain('\x1b[32m❯');
        });

        it('is red with the exit code after process.exit(2)', async () => {
            const context = engine!.getContext();
            await context.submitCommand('quit2');
            expect(context.lastExitCode).toBe(2);
            expect(current()).toContain('\x1b[31m❯');
        });

        it('is red (130) after Esc during a running command', async () => {
            const context = engine!.getContext();
            const running = context.submitCommand('hang');
            await new Promise((r) => setTimeout(r, 100));
            (context as any).currentMode.handleKeyEvent(
                new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }),
            );
            await running;
            expect(context.lastExitCode).toBe(130);
            expect(current()).toContain('\x1b[31m❯');
        });

        it('uses the legacy prompt with look: legacy', async () => {
            engine!.destroy();
            engine = new CliEngine(container, {
                welcome: false,
                look: 'legacy',
            });
            await engine.start();
            expect(current()).toBe('\x1b[34m~\x1b[0m$ ');
        });
    });
});
