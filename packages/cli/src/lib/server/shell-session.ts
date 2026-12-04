import { CliKeyData, ICliCommandControls, ICliCommandProcessor, ICliExecutionContext } from '@qodalis/cli-core';
import { CliServerConnection } from './cli-server-connection';
import { escapeControl } from './output/text';

type ShellMessage =
    | { type: 'stdin'; data: string }
    | { type: 'resize'; cols: number; rows: number };

type ServerShellMessage =
    | { type: 'stdout'; data: string }
    | { type: 'stderr'; data: string }
    | { type: 'exit'; code: number }
    | { type: 'error'; message: string }
    | { type: 'ready'; shell: string; os: string };

/**
 * State of one session. Kept per call (not on a processor, which is shared):
 * one processor instance can serve several sessions at once, e.g.
 * `engine.execute()` while an interactive shell is open.
 */
export interface ShellSession {
    socket: WebSocket | null;
    resolved: boolean;
    /** Full-screen was torn down (exit/dispose): a late close reports nothing */
    disposed: boolean;
}

export function newShellSession(): ShellSession {
    return { socket: null, resolved: false, disposed: false };
}

/** The key row of an interactive shell (also on the phone's extra-keys bar). */
export const SHELL_CONTROLS: ICliCommandControls = {
    textInput: true,
    keys: [
        { label: 'ESC', key: 'Esc', data: CliKeyData.escape, description: 'Escape' },
        { label: 'TAB', key: 'Tab', data: '\t', description: 'Complete' },
        { label: '^C', key: 'Ctrl+C', data: CliKeyData.ctrl('c'), description: 'Interrupt' },
        { label: '^D', key: 'Ctrl+D', data: CliKeyData.ctrl('d'), description: 'End of input' },
        { label: '^L', key: 'Ctrl+L', data: CliKeyData.ctrl('l'), description: 'Clear the screen' },
        { label: '←', key: 'Left', data: CliKeyData.left, description: 'Left', repeat: true },
        { label: '↑', key: 'Up', data: CliKeyData.up, description: 'Up', repeat: true },
        { label: '↓', key: 'Down', data: CliKeyData.down, description: 'Down', repeat: true },
        { label: '→', key: 'Right', data: CliKeyData.right, description: 'Right', repeat: true },
    ],
};

/** The texts a session prints, so `ssh` and a server command's session each say it their way. */
export interface ShellSessionTexts {
    connecting: string;
    connected(os: string, shell: string): string;
    exited(code: number): string;
    failedToConnect(message: string): string;
    serverError(message: string): string;
    /** The close event carried a known application code: its message, else null */
    describeClose(event: { code?: number; reason?: string }): string | null;
    socketError: string;
    closed: string;
}

export interface ShellSessionOptions {
    /** The processor whose controls (key row) the full-screen handler inherits */
    base: ICliCommandProcessor;
    texts: ShellSessionTexts;
}

/** The processor a session block runs as (its controls and name), for the full-screen handler. */
export const SESSION_BASE_PROCESSOR: ICliCommandProcessor = {
    command: 'session',
    controls: SHELL_CONTROLS,
    processCommand: async () => undefined,
};

/** A server shell message, or null when the payload is not one (ignored) */
export function parseShellMessage(data: unknown): ServerShellMessage | null {
    try {
        const msg = typeof data === 'string' ? JSON.parse(data) : null;
        return msg && typeof msg === 'object' && typeof msg.type === 'string' ? msg : null;
    } catch {
        return null;
    }
}

export function cleanupShellSession(session: ShellSession): void {
    const socket = session.socket;
    if (socket) {
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close();
        }
        session.socket = null;
    }
}

/**
 * Full-screen handler for one session: input, resize and disposal go to
 * that session's socket only.
 */
function fullScreenHandler(base: ICliCommandProcessor, session: ShellSession): ICliCommandProcessor {
    const handler: ICliCommandProcessor = Object.create(base);
    handler.onData = async (data: string) => {
        if (session.socket?.readyState === WebSocket.OPEN) {
            const msg: ShellMessage = { type: 'stdin', data };
            session.socket.send(JSON.stringify(msg));
        }
    };
    handler.onResize = (cols: number, rows: number) => {
        if (session.socket?.readyState === WebSocket.OPEN) {
            const msg: ShellMessage = { type: 'resize', cols, rows };
            session.socket.send(JSON.stringify(msg));
        }
    };
    handler.onDispose = () => {
        session.disposed = true;
        if (session.socket) {
            if (session.socket.readyState === WebSocket.OPEN || session.socket.readyState === WebSocket.CONNECTING) {
                session.socket.close();
            }
            session.socket = null;
        }
    };
    return handler;
}

/**
 * Run one interactive session on a server WebSocket speaking the shell
 * protocol (`ready`, `stdout`, `stderr`, `exit`, `error` from the server;
 * `stdin` and `resize` from the client): the terminal goes full-screen once
 * the server says `ready` and comes back when the session ends, is closed or
 * is aborted (Ctrl+C). `path` is the socket's path with its query (the
 * connection adds the ticket). Resolves when the session is over; the
 * process exit code is set.
 */
export async function runShellSession(
    connection: CliServerConnection,
    path: string,
    context: ICliExecutionContext,
    options: ShellSessionOptions,
): Promise<void> {
    const { base, texts } = options;
    const session = newShellSession();
    const wsUrl = await connection.buildWebSocketUrl(path);

    context.spinner?.show(texts.connecting);

    let fullScreen = false;

    return new Promise<void>((resolve) => {
        const signal = context.signal;
        const resolveOnce = () => {
            signal?.removeEventListener('abort', onAbort);
            if (!session.resolved) {
                session.resolved = true;
                resolve();
            }
        };

        // Ctrl+C / kill: close the socket and give the terminal back
        const onAbort = () => {
            context.spinner?.hide();
            cleanupShellSession(session);
            if (fullScreen) context.exitFullScreenMode();
            context.process.exit(130, { silent: true });
            resolveOnce();
        };

        if (signal?.aborted) {
            onAbort();
            return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        try {
            session.socket = new WebSocket(wsUrl);
        } catch (e: any) {
            context.spinner?.hide();
            context.writer.writeError(texts.failedToConnect(e.message));
            context.process.exit(1, { silent: true });
            resolveOnce();
            return;
        }

        session.socket.onopen = () => {
            // Wait for 'ready' message before entering full-screen
        };

        session.socket.onmessage = (event) => {
            const msg = parseShellMessage(event.data);
            if (!msg) return;

            switch (msg.type) {
                case 'ready':
                    context.spinner?.hide();
                    context.writer.writeInfo(texts.connected(msg.os, msg.shell));
                    context.enterFullScreenMode(fullScreenHandler(base, session));
                    fullScreen = true;
                    // Reset terminal for shell: clear screen, cursor home, show cursor
                    context.terminal.write('\x1b[2J\x1b[H\x1b[?25h');
                    break;

                case 'stdout':
                    context.terminal.write(msg.data);
                    break;

                case 'stderr':
                    context.terminal.write(msg.data);
                    break;

                case 'exit':
                    if (fullScreen) context.exitFullScreenMode();
                    context.writer.writeInfo(texts.exited(msg.code));
                    context.process.exit(msg.code, { silent: true });
                    cleanupShellSession(session);
                    resolveOnce();
                    break;

                case 'error':
                    context.spinner?.hide();
                    if (fullScreen) context.exitFullScreenMode();
                    context.writer.writeError(texts.serverError(msg.message));
                    context.process.exit(1, { silent: true });
                    cleanupShellSession(session);
                    resolveOnce();
                    break;
            }
        };

        // The close event carries the reason (auth, limits, timeout); an
        // error event is always followed by a close, so report there
        let errored = false;
        session.socket.onclose = (event?: CloseEvent) => {
            context.spinner?.hide();
            if (!session.disposed && !session.resolved) {
                if (fullScreen) context.exitFullScreenMode();
                const reason = texts.describeClose(event ?? {});
                if (reason) context.writer.writeError(reason);
                else if (errored) context.writer.writeError(texts.socketError);
                else context.writer.writeWarning(texts.closed);
                context.process.exit(1, { silent: true });
            }
            cleanupShellSession(session);
            resolveOnce();
        };

        session.socket.onerror = () => {
            errored = true;
        };
    });
}

/** Texts of `ssh`: the server's name in every line. */
export function sshSessionTexts(
    serverName: string,
    describeClose: (event: { code?: number; reason?: string }) => string | null,
): ShellSessionTexts {
    return {
        connecting: `Connecting to ${serverName}...`,
        connected: (os, shell) => `Connected to ${serverName} (${os}, ${shell})`,
        exited: (code) => `Shell exited with code ${code}.`,
        failedToConnect: (message) => `Failed to connect to '${serverName}': ${message}`,
        serverError: (message) => `Server error: ${message}`,
        describeClose,
        socketError: `WebSocket error connecting to '${serverName}'.`,
        closed: `Connection to '${serverName}' closed.`,
    };
}

/** Texts of a session block: the block's title (when it has one) instead of a server name. */
export function blockSessionTexts(title: string | undefined): ShellSessionTexts {
    const named = title ? `session '${title}'` : 'the session';
    return {
        connecting: title ? `Connecting to ${title}...` : 'Connecting...',
        connected: (os, shell) => (title ? `Connected to ${title} (${os}, ${shell})` : `Session started (${os}, ${shell})`),
        exited: (code) => (title ? `Session '${title}' exited with code ${code}.` : `Session exited with code ${code}.`),
        failedToConnect: (message) => `Failed to open ${named}: ${message}`,
        serverError: (message) => `Server error: ${message}`,
        describeClose: (event) => describeSessionClose(event, named),
        socketError: `WebSocket error opening ${named}.`,
        closed: title ? `Session '${title}' closed.` : 'Session closed.',
    };
}

/** Reasons the servers send for the generic refusals: the friendly texts below say it better. */
const GENERIC_CLOSE_REASONS = ['forbidden', 'unauthorized', 'login required'];

/**
 * Message for a session socket closed by the server with an application
 * code; `null` for a normal close. A reason the server gave (for example
 * `cross-site requests are refused`) is shown, with control characters
 * escaped, unless it is one of the generic ones (`forbidden`,
 * `unauthorized`, `login required`) or the one a text already says.
 */
export function describeSessionClose(event: { code?: number; reason?: string }, named: string): string | null {
    const given = escapeControl((event.reason ?? '').trim());
    const reason = given.toLowerCase();
    const custom = given && !GENERIC_CLOSE_REASONS.includes(reason) ? given : '';
    const refused = () => `${named.charAt(0).toUpperCase()}${named.slice(1)} was refused: ${custom}`;
    switch (event.code) {
        case 4401:
            if (reason === 'session ended') return `${named} closed by the server (session ended or access revoked)`;
            if (reason === 'shell access is not configured') return `${named} is not configured on the server`;
            return custom ? refused() : `login required to open ${named}`;
        case 4403:
            return custom ? refused() : `permission denied for ${named}`;
        case 4404:
            return `${named} is not available on the server${custom ? `: ${custom}` : ''}`;
        case 4408:
            return `${named} timed out${custom ? `: ${custom}` : ''}`;
        case 4429:
            return `too many sessions are open for ${named}${custom ? `: ${custom}` : ''}`;
        default:
            return null;
    }
}
