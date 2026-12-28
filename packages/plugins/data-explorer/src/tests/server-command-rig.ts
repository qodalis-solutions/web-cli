import { CliProcessCommand, ICliCommandProcessor, ICliExecutionContext } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { DataExplorerSourceInfo } from '../lib/models/data-explorer-types';
import { Rig, makeSource } from './automation-rig';
import { ALL_CAPABILITIES } from './fake-console';

/** The command tree of the server's `data` command (server-command-node.md). */
export const SERVER_TREE: string[][] = [
    ['sources'],
    ['schema'],
    ['objects'],
    ['describe'],
    ['count'],
    ['browse'],
    ['query'],
    ['explain'],
    ['cancel'],
    ['export'],
    ['relations'],
    ['access'],
    ['saved', 'list'],
    ['saved', 'show'],
    ['saved', 'create'],
    ['saved', 'update'],
    ['saved', 'delete'],
    ['saved', 'run'],
];

/** The options the server command declares that clash with an engine global (`--version`). */
const OPTIONS: Record<string, string[]> = { 'saved update': ['version'] };

/** What the fake server command saw. */
export interface ServerCall {
    /** `['query']`, `['saved', 'list']`. */
    path: string[];
    positionals: string[];
    rawArgs: Record<string, string | string[]>;
    rawCommand: string;
    aborted: () => boolean;
}

/** What the fake server command prints and exits with. */
export interface ServerAnswer {
    /** The REST-shaped body printed as JSON (`--json`). */
    body?: unknown;
    /** Plain text printed instead (a failure outside the command: the gate's 403). */
    text?: string;
    exit?: number;
}

export type ServerHandler = (call: ServerCall) => ServerAnswer | Promise<ServerAnswer>;

interface Descriptor {
    command: string;
    aliases?: string[];
    processors?: Descriptor[];
}

function descriptorOf(tree: string[][], declared: Record<string, string[]>): Descriptor {
    const root: Descriptor = { command: 'data', processors: [] };
    for (const path of tree) {
        let level = root;
        for (const word of path) {
            level.processors ??= [];
            let next = level.processors.find((p) => p.command === word);
            if (!next) {
                next = { command: word };
                level.processors.push(next);
            }
            level = next;
        }
        const names = declared[path.join(' ')];
        if (names) (level as any).parameters = names.map((name) => ({ name }));
    }
    return root;
}

/**
 * The plugin in front of a fake server that HAS the `data` command: the CLI's server manager lists it, and
 * `<server>:data <path>` runs a handler that prints what the real command prints (the REST body as JSON) and exits
 * with its code. The REST routes of {@link Rig} stay available as the fallback and record their calls.
 */
export class CommandRig extends Rig {
    /** Every call the fake server command got, in order. */
    readonly serverCalls: ServerCall[] = [];
    private readonly serverHandlers = new Map<string, ServerHandler>();
    readonly descriptor: Descriptor;
    private readonly options: Record<string, string[]>;

    constructor(options: { tree?: string[][]; sources?: DataExplorerSourceInfo[]; serverName?: string; declare?: Record<string, string[]> } = {}) {
        super({ sources: false });
        const name = options.serverName ?? 'srv';
        const tree = options.tree ?? SERVER_TREE;
        this.options = options.declare ?? OPTIONS;
        this.descriptor = descriptorOf(tree, this.options);
        this.installServerCommand(this.harness, name, tree);
        this.answer('sources', { body: options.sources ?? [makeSource({ capabilities: { ...ALL_CAPABILITIES, relations: true, access: true } })] });
    }

    /** Answers `data <path>` (path words joined by a space). */
    answer(path: string, handler: ServerHandler | ServerAnswer): this {
        this.serverHandlers.set(path, typeof handler === 'function' ? handler : () => handler);
        return this;
    }

    callsOf(path: string): ServerCall[] {
        return this.serverCalls.filter((c) => c.path.join(' ') === path);
    }

    private installServerCommand(harness: CliTestHarness, serverName: string, tree: string[][]): void {
        const leaf = (path: string[]): ICliCommandProcessor => ({
            command: path[path.length - 1],
            acceptsRawInput: true,
            description: `server ${path.join(' ')}`,
            // The server declares its options (the engine then reads `--version 3` as an option, not as the global flag)
            parameters: this.options[path.join(' ')]?.map((name) => ({ name, description: name, required: false, type: 'string' })),
            processCommand: async (command: CliProcessCommand, context: ICliExecutionContext) => {
                const call: ServerCall = {
                    path,
                    positionals: command.positionals ?? [],
                    rawArgs: command.rawArgs ?? {},
                    rawCommand: command.rawCommand,
                    aborted: () => context.signal?.aborted === true,
                };
                this.serverCalls.push(call);
                const handler = this.serverHandlers.get(path.join(' '));
                const answer: ServerAnswer = handler ? await handler(call) : { body: { error: `no handler for data ${path.join(' ')}` }, exit: 1 };
                if (answer.text !== undefined) context.writer.writeln(answer.text);
                else context.writer.writeln(JSON.stringify(answer.body ?? null, null, 2));
                // Not silent, as the CLI's proxy exits: the engine adds `[error] Process exited with code N` to the diagnostics
                if (answer.exit) context.process.exit(answer.exit);
            },
        });
        const root: ICliCommandProcessor = {
            command: `${serverName}:data`,
            processors: [],
            processCommand: async () => undefined,
        };
        const groups = new Map<string, ICliCommandProcessor>();
        for (const path of tree) {
            if (path.length === 1) {
                root.processors!.push(leaf(path));
                continue;
            }
            let group = groups.get(path[0]);
            if (!group) {
                group = { command: path[0], processors: [], processCommand: async () => undefined };
                groups.set(path[0], group);
                root.processors!.push(group);
            }
            group.processors!.push(leaf(path));
        }
        harness.registerProcessor(root);
        harness.registerService('cli-server-manager' as any, {
            connections: new Map([[serverName, { connected: true, commands: [this.descriptor] }]]),
        });
    }
}

/** A manager that knows the server but whose command list has no `data` (an older server). */
export function registerServerWithoutData(rig: Rig, serverName = 'srv'): void {
    rig.harness.registerService('cli-server-manager' as any, {
        connections: new Map([[serverName, { connected: true, commands: [{ command: 'echo' }, { command: 'status' }] }]]),
    });
}
