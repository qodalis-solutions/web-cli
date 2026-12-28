import { CliServerConnection } from '../lib/cli-server-connection';
import { executeOnServer, renderServerResponse, renderSingleOutput } from '../lib/cli-server-proxy-processor';
import { ServerOutputRenderer } from '../lib/output/live';
import { isValidSessionPath, sessionSocketPath } from '../lib/session-block';
import { describeSessionClose } from '../lib/shell-session';
import { CliExecutionProcess } from '@qodalis/cli';
import { SESSION_DOWNGRADE_VECTORS } from './server-output-v2-vectors';

/** Minimal WebSocket stand-in driven by the test */
class FakeSocket {
    static last: FakeSocket;
    static all: FakeSocket[] = [];
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    readyState = FakeSocket.OPEN;
    onopen: any = null;
    onmessage: any = null;
    onclose: any = null;
    onerror: any = null;
    sent: string[] = [];
    closed = false;
    constructor(readonly url: string) {
        FakeSocket.last = this;
        FakeSocket.all.push(this);
    }
    send(data: string) {
        this.sent.push(data);
    }
    close() {
        this.closed = true;
        this.readyState = 3;
    }
    push(msg: object) {
        this.onmessage?.({ data: JSON.stringify(msg) });
    }
}

const SESSION = {
    type: 'session',
    path: '/ws/v1/qcli/docker/exec',
    params: { host: 'local', container: 'web app' },
    title: 'web',
} as const;

describe('session blocks (interactive sessions from a server command)', () => {
    const RealWebSocket = (globalThis as any).WebSocket;
    beforeEach(() => {
        FakeSocket.all = [];
        (globalThis as any).WebSocket = FakeSocket;
    });
    afterEach(() => ((globalThis as any).WebSocket = RealWebSocket));

    async function flush() {
        // A macrotask: the shell session loads through a lazy chunk before it opens the socket
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    function setup(options: { interactive?: boolean; streaming?: boolean; outputs?: any[]; exitCode?: number; signal?: AbortSignal } = {}) {
        const screen: string[] = [];
        const urls: string[] = [];
        const requests: any[] = [];
        const outputs = options.outputs ?? [{ type: 'text', value: 'before' }, SESSION];
        const connection: any = {
            connected: true,
            config: { name: 'node' },
            capabilities: { streaming: options.streaming ?? true },
            buildWebSocketUrl: async (path: string) => {
                urls.push(path);
                return `ws://srv${path}&ticket=T`;
            },
            executeStream: async (_cmd: any, onOutput: (o: any) => void, opts: any) => {
                requests.push({ stream: true, ...opts });
                outputs.forEach(onOutput);
                return { exitCode: options.exitCode ?? 0 };
            },
            execute: async (_cmd: any, opts: any) => {
                requests.push({ stream: false, ...opts });
                return { exitCode: options.exitCode ?? 0, outputs };
            },
        };
        const context: any = {
            interactive: options.interactive ?? true,
            terminal: { cols: 90, rows: 30, write: (d: string) => screen.push(`T:${d}`) },
            writer: {
                write: () => undefined,
                writeln: (m = '') => screen.push(m),
                writeInfo: (m: string) => screen.push(`info ${m}`),
                writeError: (m: string) => screen.push(`error ${m}`),
                writeWarning: (m: string) => screen.push(`warn ${m}`),
                writeSuccess: (m: string) => screen.push(`ok ${m}`),
                wrapInColor: (t: string) => t,
            },
            translator: { t: (_k: string, f: string) => f, getLocale: () => 'en' },
            options: {},
            notifier: { info: () => undefined },
            services: { get: () => undefined },
            spinner: { show() {}, hide() {} },
            enterFullScreenMode: jasmine.createSpy('enterFullScreenMode'),
            exitFullScreenMode: jasmine.createSpy('exitFullScreenMode'),
            executor: { executeCommand: jasmine.createSpy('executeCommand') },
            signal: options.signal,
        };
        context.process = new CliExecutionProcess(context);
        context.process.start();
        const run = () =>
            executeOnServer(connection as CliServerConnection, 'node', { command: 'docker' } as any, { command: 'docker', value: 'exec web' } as any, context);
        return { connection, context, screen, urls, requests, run };
    }

    for (const streaming of [true, false]) {
        describe(streaming ? 'on /execute/stream' : 'in a plain /execute answer', () => {
            it('renders the earlier blocks, opens the socket with params, cols, rows and the ticket, and pipes stdin/stdout', async () => {
                const { context, screen, urls, run } = setup({ streaming });
                const done = run();
                await flush();
                expect(screen).toContain('before');
                expect(urls).toEqual(['/ws/v1/qcli/docker/exec?host=local&container=web%20app&cols=90&rows=30']);
                const socket = FakeSocket.last;
                expect(socket.url).toBe('ws://srv/ws/v1/qcli/docker/exec?host=local&container=web%20app&cols=90&rows=30&ticket=T');

                socket.push({ type: 'ready', os: 'linux', shell: 'sh' });
                expect(screen).toContain('info Connected to web (linux, sh)');
                expect(context.enterFullScreenMode).toHaveBeenCalledTimes(1);
                const handler = context.enterFullScreenMode.calls.mostRecent().args[0];
                expect(handler.controls?.keys?.length).toBeGreaterThan(0);

                await handler.onData('ls\r');
                handler.onResize(100, 40);
                expect(socket.sent.map((s) => JSON.parse(s))).toEqual([
                    { type: 'stdin', data: 'ls\r' },
                    { type: 'resize', cols: 100, rows: 40 },
                ]);
                socket.push({ type: 'stdout', data: 'hello' });
                socket.push({ type: 'stderr', data: 'oops' });
                expect(screen).toContain('T:hello');
                expect(screen).toContain('T:oops');

                expect(() => socket.push({ type: 'exit', code: 0 })).not.toThrow();
                await done;
                expect(context.exitFullScreenMode).toHaveBeenCalled();
                expect(screen).toContain("info Session 'web' exited with code 0.");
                expect(context.process.exitCode).toBe(0);
                expect(socket.closed).toBeTrue();
                // the prompt returns: nothing else is run
                expect(context.executor.executeCommand).not.toHaveBeenCalled();
            });
        });
    }

    it('the exec exit code ends the command with that code', async () => {
        const { context, run } = setup();
        const done = run();
        await flush();
        FakeSocket.last.push({ type: 'ready', os: 'linux', shell: 'sh' });
        FakeSocket.last.push({ type: 'exit', code: 137 });
        await done;
        expect(context.process.exitCode).toBe(137);
    });

    it('a server error ends the session with code 1 and leaves full-screen', async () => {
        const { context, screen, run } = setup();
        const done = run();
        await flush();
        FakeSocket.last.push({ type: 'ready', os: 'linux', shell: 'sh' });
        expect(() => FakeSocket.last.push({ type: 'error', message: 'no such container' })).not.toThrow();
        await done;
        expect(context.exitFullScreenMode).toHaveBeenCalled();
        expect(screen).toContain('error Server error: no such container');
        expect(context.process.exitCode).toBe(1);
    });

    it('reports close codes with the title instead of ssh', async () => {
        const { context, screen, run } = setup();
        const done = run();
        await flush();
        FakeSocket.last.onclose({ code: 4403, reason: 'forbidden' });
        await done;
        expect(screen.some((l) => l.startsWith("error permission denied for session 'web'"))).toBeTrue();
        expect(screen.join('\n')).not.toContain('ssh');
        expect(context.process.exitCode).toBe(1);
    });

    it('shows the reason of a refused session, with the title', async () => {
        const { context, screen, run } = setup();
        const done = run();
        await flush();
        FakeSocket.last.onclose({ code: 4403, reason: 'cross-site requests are refused' });
        await done;
        expect(screen).toContain("error Session 'web' was refused: cross-site requests are refused");
        expect(context.process.exitCode).toBe(1);
    });

    it('an unexpected close ends the command', async () => {
        const { context, screen, run } = setup();
        const done = run();
        await flush();
        FakeSocket.last.onclose();
        await done;
        expect(screen).toContain("warn Session 'web' closed.");
        expect(context.process.exitCode).toBe(1);
    });

    it('maps every documented close code', () => {
        expect(describeSessionClose({ code: 4401, reason: 'login required' }, 'the session')).toContain('login required');
        expect(describeSessionClose({ code: 4401, reason: 'session ended' }, 'the session')).toContain('session ended');
        expect(describeSessionClose({ code: 4404 }, 'the session')).toContain('not available');
        expect(describeSessionClose({ code: 4408 }, 'the session')).toContain('timed out');
        expect(describeSessionClose({ code: 4429 }, 'the session')).toContain('too many');
        expect(describeSessionClose({ code: 1000 }, 'the session')).toBeNull();
    });

    it('shows the reason a server gave, escaped; keeps the friendly texts without one', () => {
        expect(describeSessionClose({ code: 4403, reason: 'cross-site requests are refused' }, 'the session')).toBe(
            'The session was refused: cross-site requests are refused',
        );
        expect(describeSessionClose({ code: 4403, reason: 'cross-site requests are refused' }, "session 'web'")).toBe(
            "Session 'web' was refused: cross-site requests are refused",
        );
        expect(describeSessionClose({ code: 4401, reason: 'token expired' }, 'the session')).toBe('The session was refused: token expired');
        expect(describeSessionClose({ code: 4403, reason: 'bad\u001b[31m' }, 'the session')).not.toContain('\u001b');
        for (const reason of ['forbidden', 'Unauthorized', 'login required', '', '  ', undefined]) {
            expect(describeSessionClose({ code: 4403, reason }, 'the session')).toBe('permission denied for the session');
        }
        expect(describeSessionClose({ code: 4401, reason: 'Unauthorized' }, 'the session')).toBe('login required to open the session');
        expect(describeSessionClose({ code: 4408, reason: 'idle for 5 minutes' }, 'the session')).toBe('the session timed out: idle for 5 minutes');
    });

    it('Ctrl+C while the session runs closes the socket and ends the command', async () => {
        const abort = new AbortController();
        const { context, run } = setup({ signal: abort.signal });
        const done = run();
        await flush();
        FakeSocket.last.push({ type: 'ready', os: 'linux', shell: 'sh' });
        abort.abort();
        await done;
        expect(FakeSocket.last.closed).toBeTrue();
        expect(context.exitFullScreenMode).toHaveBeenCalled();
        expect(context.process.exitCode).toBe(130);
    });

    it('refuses a path outside /ws/ without connecting', async () => {
        for (const path of ['/api/v1/qcli/x', 'ws://evil/ws/x', '/ws/../api', '/ws/a\nb', 'https://evil/ws/', '/ws']) {
            FakeSocket.all = [];
            const { context, screen, run } = setup({ outputs: [{ type: 'session', path }] });
            await run();
            expect(FakeSocket.all.length).toBe(0);
            expect(screen.some((l) => l.startsWith('error '))).toBeTrue();
            expect(context.process.exitCode).toBe(1);
        }
        expect(isValidSessionPath('/ws/v1/qcli/docker/exec')).toBeTrue();
        expect(isValidSessionPath(undefined)).toBeFalse();
    });

    it('without a title the messages say "session"', async () => {
        const { screen, run } = setup({ outputs: [{ type: 'session', path: '/ws/x' }] });
        const done = run();
        await flush();
        FakeSocket.last.push({ type: 'ready', os: 'linux', shell: 'sh' });
        FakeSocket.last.push({ type: 'exit', code: 0 });
        await done;
        expect(screen).toContain('info Session exited with code 0.');
    });

    it('a failing command does not open the session', async () => {
        const { context, run } = setup({ exitCode: 2 });
        await run().catch(() => undefined); // process.exit(2) throws, as for any failing command
        expect(FakeSocket.all.length).toBe(0);
        expect(context.process.exitCode).toBe(2);
    });

    it('requests carry sessions: true in an interactive terminal only', async () => {
        const interactive = setup({ interactive: true, outputs: [] });
        await interactive.run();
        expect(interactive.requests[0].interactive).toBeTrue();

        const plain = setup({ interactive: false, streaming: false, outputs: [] });
        await plain.run();
        expect(plain.requests[0].sessions).toBeFalse();

        const sessions = setup({ interactive: true, streaming: false, outputs: [] });
        await sessions.run();
        expect(sessions.requests[0].sessions).toBeTrue();
    });

    describe('non-interactive terminals', () => {
        it('print the v1 downgrade text, never connect (shared vectors)', async () => {
            for (const vector of SESSION_DOWNGRADE_VECTORS) {
                const { context, screen } = setup({ interactive: false });
                await renderSingleOutput(vector.block, context);
                expect(screen).toEqual([vector.v1[0].value], vector.name);
            }
            const { context, screen } = setup({ interactive: false });
            await renderServerResponse({ exitCode: 0, outputs: [SESSION as any] }, context);
            expect(screen).toEqual(['Interactive session: web']);
            expect(FakeSocket.all.length).toBe(0);
        });

        it('executeOnServer prints it too', async () => {
            const { screen, run } = setup({ interactive: false });
            await run();
            expect(screen).toEqual(['before', 'Interactive session: web']);
            expect(FakeSocket.all.length).toBe(0);
        });

        it('the renderer keeps the session for the caller only when interactive', () => {
            const { context } = setup();
            const r = new ServerOutputRenderer(context, { interactive: true });
            r.write(SESSION as any);
            expect(r.session).toEqual(SESSION as any);
        });
    });

    it('builds the socket path: params, then cols and rows (ours win)', () => {
        expect(sessionSocketPath({ type: 'session', path: '/ws/x', params: { a: '1', cols: '5' } }, 80, 24)).toBe('/ws/x?a=1&cols=80&rows=24');
        expect(sessionSocketPath({ type: 'session', path: '/ws/x?m=1' }, 80, 24)).toBe('/ws/x?m=1&cols=80&rows=24');
    });
});

describe('requests of a server connection: sessions', () => {
    function bodyOf(spy: jasmine.Spy): any {
        return JSON.parse(spy.calls.mostRecent().args[1].body);
    }

    it('/execute carries sessions only when asked', async () => {
        const fetchSpy = spyOn(globalThis, 'fetch').and.callFake(
            async () => new Response('{"exitCode":0,"outputs":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
        );
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.execute({ command: 'x' } as any, { sessions: true });
        expect(bodyOf(fetchSpy).sessions).toBeTrue();
        expect(bodyOf(fetchSpy).outputVersion).toBe(2);
        await connection.execute({ command: 'x' } as any);
        expect(bodyOf(fetchSpy).sessions).toBeUndefined();
    });

    it('/execute/stream carries sessions with interactive', async () => {
        const fetchSpy = spyOn(globalThis, 'fetch').and.callFake(
            async () => new Response('event: done\ndata: {"exitCode":0}\n\n', { status: 200 }),
        );
        const connection = new CliServerConnection({ name: 'node', url: 'http://srv' });
        await connection.executeStream({ command: 'x' } as any, () => undefined, {
            interactive: true,
            onPrompt: async (p) => ({ streamId: p.streamId, id: p.id, cancelled: true }) as any,
        });
        expect(bodyOf(fetchSpy)).toEqual(jasmine.objectContaining({ interactive: true, sessions: true }));
        await connection.executeStream({ command: 'x' } as any, () => undefined);
        expect(bodyOf(fetchSpy).sessions).toBeUndefined();
        expect(bodyOf(fetchSpy).interactive).toBeUndefined();
    });
});
