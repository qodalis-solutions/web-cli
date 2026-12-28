import {
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import type { CliTodoCommandProcessor } from './cli-todo-command-processor';
import {
    ADD_SPEC,
    ASSIGN_SPEC,
    BOARD_SPEC,
    EDIT_SPEC,
    LS_SPEC,
    PROJECTS_SPEC,
    REF_SPEC,
    RM_SPEC,
    Verb,
    VERBS,
} from '../server/commands';
import { UsageError, describeError, fail } from '../server/errors';
import { LineSpec, readLine } from '../server/line';
import { ModeState, readMode, requireServerClient, writeMode, TodoModeError, USE_LOCAL_HINT } from '../server/mode';
import { connectedServerNames, clientFor } from '../server/servers';
import { PUSH_SPEC, push } from '../server/push';
import { bumpCaches } from '../server/epoch';
import { identityOf } from '../server/identity';
import { TasksApiError } from '../server/tasks-client';
import { clean } from '../server/text';

const SPECS: Record<Verb | 'push', LineSpec> = {
    ls: LS_SPEC,
    add: ADD_SPEC,
    edit: EDIT_SPEC,
    done: REF_SPEC,
    toggle: REF_SPEC,
    rm: RM_SPEC,
    show: REF_SPEC,
    move: REF_SPEC,
    assign: ASSIGN_SPEC,
    comment: REF_SPEC,
    board: BOARD_SPEC,
    projects: PROJECTS_SPEC,
    push: PUSH_SPEC,
};

const WRITES = new Set<string>(['add', 'edit', 'done', 'toggle', 'rm', 'move', 'assign']);

/**
 * Server mode and the server are chosen per browser, but what is done on the server is done as the signed-in server account: when that is not
 * the account that chose them (another person signed in on this browser), say so once, so nothing is inherited silently.
 */
async function announceAccount(context: ICliExecutionContext, client: Awaited<ReturnType<typeof requireServerClient>>): Promise<void> {
    const state = context.state.getState() as Record<string, any>;
    const chosenBy = state['modeAccount'] as string | undefined;
    if (!chosenBy) return;
    const identity = await identityOf(client);
    if (!identity?.id || identity.id === chosenBy || state['announcedAccount'] === identity.id) return;
    context.writer.writeInfo(`Server mode on "${clean(client.serverName)}" was chosen by another account. You are signed in there as ${clean(identity.name)}: your tasks, pushed marks and personal project are your own. "todo use local" goes back to the local list.`);
    await context.state.update(() => ({ announcedAccount: identity.id }));
}

/** What a 404 is about, for the message: the task named first, or the project of `add` and `board`. */
function subjectOf(verb: string, line: { positionals: string[]; values: Record<string, string> }): string | undefined {
    if (verb === 'add' || verb === 'board' || verb === 'ls' || verb === 'push') {
        const key = line.values['project'] || (verb === 'board' ? line.positionals[0] : undefined);
        return key ? `Project ${key}` : undefined;
    }
    return line.positionals[0] ? `Task ${line.positionals[0]}` : undefined;
}

/**
 * Runs a verb of server mode: reads the line (an unknown option is an error), finds the server of the mode, calls it and reports a
 * failure as a message with exit code 1. Nothing here falls back to the local list.
 */
export async function runServerVerb(verb: Verb | 'push', names: readonly string[], command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
    let server: string | undefined;
    let subject: string | undefined;
    try {
        const line = readLine(command, names, SPECS[verb]);
        if (line.unknown.length) throw new UsageError(`unknown option ${[...new Set(line.unknown)].join(', ')}`);
        subject = subjectOf(verb, line);
        if (verb === 'push') {
            const named = line.values['server'] || line.positionals[0];
            if (!named && readMode(context.state).mode !== 'server') {
                throw new TodoModeError('"todo push" needs a server: run "todo use server" first, or name one: todo push <server>.');
            }
            const client = requireServerClient(context, named);
            server = client.serverName;
            await push(context, client, line);
            return;
        }
        const client = requireServerClient(context);
        server = client.serverName;
        await announceAccount(context, client);
        await VERBS[verb]({ context, client, line });
        if (WRITES.has(verb)) bumpCaches();
    } catch (err) {
        fail(context, err, server, subject);
    }
}

/** The server-only verbs in local mode: refused, with the way to server mode. */
function needsServer(context: ICliExecutionContext, verb: string): void {
    context.writer.writeError(`"todo ${verb}" works on a server. Run "todo use server" to switch (the local list has no ${verb}).`);
    context.process.exit(1, { silent: true });
}

const param = (name: string, description: string, aliases?: string[], type = 'string'): ICliCommandParameterDescriptor => ({
    name,
    description,
    type,
    required: false,
    ...(aliases ? { aliases } : {}),
});
const flag = (name: string, description: string, aliases?: string[]) => param(name, description, aliases, 'boolean');

export const JSON_PARAM = flag('json', 'Print the result as JSON (server mode)');

// ---------------------------------------------------------------------------------------------- use

async function chooseServer(context: ICliExecutionContext, name: string | undefined): Promise<string> {
    const names = connectedServerNames(context.services);
    if (!names.length) {
        throw new UsageError('No server is connected, so server mode cannot start. Connect one first (see "help server"); the local list stays in use.');
    }
    if (name) {
        if (!names.includes(name)) throw new UsageError(`"${name}" is not a connected server (connected: ${names.join(', ')}).`);
        return name;
    }
    if (names.length === 1) return names[0];
    if (!context.interactive) {
        throw new UsageError(`Several servers are connected: name one with "todo use server <name>" (${names.join(', ')}).`);
    }
    const chosen = await context.reader.readSelect('Which server holds your tasks?', names.map((n) => ({ label: n, value: n })));
    if (!chosen) throw new UsageError('Cancelled: the mode is unchanged.');
    return chosen;
}

async function useServer(context: ICliExecutionContext, name: string | undefined): Promise<void> {
    const server = await chooseServer(context, name);
    const client = clientFor(context.services, server)!;
    let waiting: number;
    try {
        waiting = (await client.myWorkCount()).total ?? 0;
    } catch (err) {
        // The route answers 404 only where the plugin is missing: never "not found" in the tasks sense
        const absent = err instanceof TasksApiError && err.status === 404;
        throw new UsageError(
            absent
                ? `Server "${server}" has no tasks plugin, so it cannot hold your tasks. The mode is unchanged.`
                : `${describeError(err, server).replace(` ${USE_LOCAL_HINT}`, '')} The mode is unchanged.`,
        );
    }
    // Who is signed in there, when the server says: other accounts are told they did not choose this mode
    let account: string | undefined;
    try {
        account = (await identityOf(client))?.id;
    } catch {
        account = undefined;
    }
    await writeMode(context.state, { mode: 'server', server, account });
    context.writer.writeSuccess(`Server mode: your tasks are on "${server}" (${waiting} waiting in My work).`);
    context.writer.writeln(`"todo use local" goes back to the local list; "todo push" copies the local list to the server.`);
}

class UseProcessor implements ICliCommandProcessor {
    command = 'use';
    description = 'Choose where your tasks live: todo use [server [name] | local]';
    acceptsRawInput = true;
    parameters = [];
    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        const [what, name, ...rest] = command.positionals ?? [];
        try {
            if (!what) {
                const mode: ModeState = readMode(context.state);
                context.writer.writeln(
                    mode.mode === 'server'
                        ? `Mode: server "${mode.server ?? '?'}". "todo use local" goes back to the local list.`
                        : 'Mode: local (the list is kept in this browser). "todo use server [name]" works on a connected server instead.',
                );
                context.process.output(mode);
                return;
            }
            if (rest.length) throw new UsageError('usage: todo use [server [name] | local]');
            if (what === 'local' && !name) {
                await writeMode(context.state, { mode: 'local' });
                context.writer.writeSuccess('Local mode: your tasks are the list in this browser.');
                return;
            }
            if (what === 'server') {
                await useServer(context, name);
                return;
            }
            throw new UsageError('usage: todo use [server [name] | local]');
        } catch (err) {
            fail(context, err, undefined);
        }
    }
}

// ---------------------------------------------------------------------------------------------- the verbs

class ServerVerbProcessor implements ICliCommandProcessor {
    acceptsRawInput = true;
    constructor(
        readonly command: string,
        readonly description: string,
        readonly parameters: ICliCommandParameterDescriptor[],
        readonly aliases?: string[],
        /** The verb it runs, when the name is another one (`delete` runs `rm`). */
        private readonly verb: Verb | 'push' = command as Verb | 'push',
    ) {}

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        if (this.verb === 'push') {
            // `push` also works in local mode when a server is named
            await runServerVerb('push', [this.command], command, context);
            return;
        }
        if (readMode(context.state).mode !== 'server') {
            needsServer(context, this.command);
            return;
        }
        await runServerVerb(this.verb, [this.command, ...(this.aliases ?? [])], command, context);
    }
}

/**
 * The commands that only exist with a server (`use`, `push`, `show`, `move`, `assign`, `comment`, `board`, `projects`), merged into
 * `todo` by the registry (`extendsProcessor`): the plugin's own six sub-commands stay as they were.
 */
export class CliTodoServerExtensionProcessor implements ICliCommandProcessor {
    command = 'todo';
    description = 'Manage your tasks from the terminal. Add, list, edit, complete, and remove TODO items.';
    author = DefaultLibraryAuthor;
    version = LIBRARY_VERSION;
    extendsProcessor = true;
    constructor(host: CliTodoCommandProcessor) {
        host.enableServerMode();
    }
    metadata?: CliProcessorMetadata = {
        module: 'productivity',
        icon: '📝',
        requiredCoreVersion: '>=3.0.0 <4.0.0',
        requiredCliVersion: '>=3.0.0 <4.0.0',
    };
    processors: ICliCommandProcessor[] = [
        new UseProcessor(),
        new ServerVerbProcessor(
            'push',
            'Copy the local list to a project on a server: todo push [--project KEY] [--server name] [--yes] [--remove-local] [--resend]',
            [
                param('project', 'The project key (default: your personal project, created when missing)', ['p']),
                param('server', 'The server (default: the server of server mode)'),
                flag('yes', 'Do not ask for confirmation'),
                flag('resend', 'Create the tasks that may already exist on the server (an earlier push may have created them)'),
                flag('remove-local', 'Remove the pushed tasks from the local list afterwards (asks again)'),
            ],
        ),
        new ServerVerbProcessor('show', 'One task with its fields, description and comments (server mode): todo show <ref>', [JSON_PARAM], ['get']),
        // The server's own `todo` has `delete` as an alias of `rm`; here it is a separate command so the local `rm` keeps its names
        new ServerVerbProcessor('delete', 'Delete a task (server mode, as "todo rm"): todo delete <ref> [--yes]', [flag('yes', 'Do not ask for confirmation'), JSON_PARAM], undefined, 'rm'),
        new ServerVerbProcessor('move', 'Move a task to a status of its project (server mode): todo move <ref> <status>', [JSON_PARAM]),
        new ServerVerbProcessor(
            'assign',
            'Add people to a task (server mode): todo assign <ref> @user [@user ...]',
            [flag('only', 'The people become the only assignees'), JSON_PARAM],
        ),
        new ServerVerbProcessor('comment', 'Add a comment (server mode; a @name in it mentions that person): todo comment <ref> "text"', [JSON_PARAM]),
        new ServerVerbProcessor(
            'board',
            'The columns of a project with their tasks (server mode): todo board [KEY]',
            [param('project', 'The project key (default: your only project)', ['p']), JSON_PARAM],
        ),
        new ServerVerbProcessor(
            'projects',
            'The projects you see: key, name, your role, open and all tasks (server mode)',
            [flag('archived', 'Include archived projects'), param('page', 'Page, from 1'), param('size', 'Rows per page (1-100)'), JSON_PARAM],
        ),
    ];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await context.executor.showHelp(command, context);
    }
}

