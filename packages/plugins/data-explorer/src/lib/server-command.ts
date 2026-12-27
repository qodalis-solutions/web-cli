import { CliServerConfig, ICliExecutionContext, cliDefaultServer, quoteShellWord, runCommand } from '@qodalis/cli-core';

/**
 * The server's own `data` command, the way this plugin reaches it. A server whose data explorer plugin is installed
 * (and recent enough) lists a `data` command; it runs from any terminal connected to it. This plugin is its terminal
 * UI: it runs the command as `<server>:data <path> ... --json` through the engine (the same path a person's typed
 * `node:data query ...` takes, so the proxy, the server's auth and `--server` naming all apply) and renders the answer.
 */
export interface DataCommandResult {
    /** The exit code of the server command (0, 1, 2) or the engine's (124, 127, 130). */
    exitCode: number;
    /** What the command printed: the REST-shaped JSON of `--json`, or plain text for a failure outside the command. */
    output: string;
    aborted?: boolean;
}

export interface DataCommandBackend {
    /** The server the command runs on. */
    readonly server: string;
    /** Whether the server's `data` command has this sub-command path (`['saved', 'list']`). */
    supports(path: string[]): boolean;
    /** Whether the server command's description lists this option for the sub-command (`['saved', 'update']`, `expected-version`). */
    hasOption(path: string[], name: string): boolean;
    /** Runs `data <path> <words...> --json` on the server. */
    run(path: string[], words: string[], signal?: AbortSignal): Promise<DataCommandResult>;
}

interface Descriptor {
    command: string;
    aliases?: string[];
    parameters?: { name: string; aliases?: string[] }[];
    processors?: Descriptor[];
}

/** The service token the CLI registers its server manager under. */
export const SERVER_MANAGER_TOKEN = 'cli-server-manager';

function manager(context: ICliExecutionContext): { connections?: Map<string, { connected?: boolean; commands?: Descriptor[] }> } | undefined {
    try {
        return context.services?.get?.<any>(SERVER_MANAGER_TOKEN) ?? undefined;
    } catch {
        return undefined;
    }
}

/** The server's `data` command descriptor, or undefined when the server is not connected, is not a configured connection or has no `data`. */
function dataDescriptor(context: ICliExecutionContext, serverName: string | undefined): Descriptor | undefined {
    if (!serverName) return undefined;
    const connection = manager(context)?.connections?.get(serverName);
    if (!connection?.connected) return undefined;
    return connection.commands?.find((c) => c.command === 'data');
}

function find(root: Descriptor, path: string[]): Descriptor | undefined {
    let level: Descriptor | undefined = root;
    for (const word of path) {
        level = level.processors?.find((p) => p.command === word || p.aliases?.includes(word));
        if (!level) return undefined;
    }
    return level;
}

const hasPath = (root: Descriptor, path: string[]): boolean => find(root, path) !== undefined;

/** Whether the engine can run a command line from code (`context.run`, or the executor's capture). */
function canRun(context: ICliExecutionContext): boolean {
    return typeof context.run === 'function' || typeof context.executor?.capture === 'function';
}

/**
 * The backend of a server whose `data` command is available, or undefined: a server that has none (older, or the
 * data explorer plugin is not installed on it), one given by URL (not a connection of the CLI) or an engine that
 * cannot run commands from code. The caller then uses the REST routes.
 */
export function dataBackend(context: ICliExecutionContext, server: CliServerConfig | undefined): DataCommandBackend | undefined {
    const name = server?.name;
    const root = dataDescriptor(context, name);
    if (!root || !name || !canRun(context)) return undefined;
    return {
        server: name,
        supports: (path) => hasPath(root, path),
        hasOption: (path, option) => !!find(root, path)?.parameters?.some((p) => p.name === option || p.aliases?.includes(option)),
        async run(path, words, signal) {
            const line = [`${quoteShellWord(name)}:data`, ...path, ...words, '--json'].join(' ');
            const result = await runCommand(context, line, { capture: true, interactive: false, ...(signal ? { signal } : {}) });
            const aborted = result.exitCode === 130 || signal?.aborted === true;
            return {
                exitCode: result.exitCode,
                output: result.output ?? result.error?.message ?? '',
                ...(aborted ? { aborted: true } : {}),
            };
        },
    };
}

/**
 * The server a command goes to when `--server` is not given: the CLI's own choice, as its proxy makes it (the default
 * server, else the first connected one; with several servers that have a `data` command the proxy and this plugin
 * therefore agree). `--server <name>` picks another, and `<name>:data ...` is that server's command itself.
 */
export function chooseServer(context: ICliExecutionContext, servers: CliServerConfig[]): CliServerConfig {
    return cliDefaultServer(context) ?? servers[0];
}

/** A server answered with one of these in its text (the gate's refusals are plain text, not JSON). */
export function textFailureCode(text: string): { status: number; errorCode: string } | undefined {
    const head = text.trim().toLowerCase();
    if (head.startsWith('forbidden')) return { status: 403, errorCode: 'forbidden' };
    if (head.startsWith('unauthorized')) return { status: 401, errorCode: 'unauthorized' };
    return undefined;
}
