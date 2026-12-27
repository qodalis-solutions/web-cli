import { CliForegroundColor, ICliExecutionContext, ICliStateStore } from '@qodalis/cli-core';
import { TodoItem, migrateTodoItem } from '../utilities';
import { localDayOfInstant } from './days';
import { UsageError, describeError } from './errors';
import { LineSpec, ParsedLine } from './line';
import { readPersonalKey, writePersonalKey } from './mode';
import { ProjectView, StatusView } from './models';
import { firstOfCategory, normalizeKey } from './refs';
import { TasksApiError, TasksClient, TasksNetworkError } from './tasks-client';

export const PUSH_SPEC: LineSpec = { values: ['project', 'server'], lists: [], bools: ['yes', 'remove-local'], short: { p: 'project' } };

/** The name of the personal project `todo push` creates. */
export const PERSONAL_NAME = 'Personal';

const KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

/**
 * The key of the caller's personal project: the user name in upper-case letters and digits, starting with a
 * letter, at most 8 characters (so a numeric suffix of two digits still fits the 10 of a key). Without a name: `PERSONAL`.
 */
export function personalKeyBase(userName: string | undefined): string {
    let base = String(userName ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 8);
    if (!base) return 'PERSONAL';
    if (base.length < 2) base = `${base}TASKS`.slice(0, 8);
    return base;
}

/** The keys to try in turn: the base, then with 2, 3 ... 99. */
export function* personalKeyCandidates(base: string): Generator<string> {
    yield base;
    for (let n = 2; n <= 99; n++) yield `${base}${n}`;
}

const todosOf = (state: ICliStateStore): TodoItem[] => ((state.getState() as Record<string, any>)['todos'] as TodoItem[] | undefined ?? []).map(migrateTodoItem);

async function markPushed(state: ICliStateStore, id: number, server: string, ref: string): Promise<void> {
    await state.update((s) => ({
        todos: ((s['todos'] as TodoItem[] | undefined) ?? []).map((t) => (t.id === id ? { ...migrateTodoItem(t), pushed: { server, ref, at: new Date().toISOString() } } : t)),
    }));
}

async function removeLocal(state: ICliStateStore, ids: number[]): Promise<void> {
    await state.update((s) => ({ todos: ((s['todos'] as TodoItem[] | undefined) ?? []).filter((t) => !ids.includes(t.id)) }));
}

interface Target {
    /** The project, when it exists. */
    project?: ProjectView;
    key: string;
    /** The personal project does not exist yet: it is created after the confirmation. */
    toCreate: boolean;
    /** The key the personal project's keys start from (the user name). */
    base?: string;
}

/** The project the tasks go to: `--project`, or the remembered personal project, one found by its name, or a key still free for a new one. */
async function resolveTarget(context: ICliExecutionContext, client: TasksClient, line: ParsedLine): Promise<Target> {
    if (line.values['project']) {
        const key = normalizeKey(line.values['project']);
        try {
            return { project: await client.getProject(key), key, toCreate: false };
        } catch (err) {
            if (err instanceof TasksApiError && err.isTaskNotFound) throw new UsageError(`Project ${key} was not found (or you cannot see it). "todo projects" lists yours.`);
            throw err;
        }
    }
    const server = client.serverName;
    const base = personalKeyBase(context.userSession?.user?.name);
    const remembered = readPersonalKey(context.state, server);
    if (remembered) {
        try {
            const project = await client.getProject(remembered);
            if (!project.archived) return { project, key: project.key, toCreate: false };
        } catch (err) {
            if (!(err instanceof TasksApiError && err.isTaskNotFound)) throw err;
        }
    }
    // One of the same name from an earlier push (the remembered key was lost)
    for (let page = 1; page <= 10; page++) {
        const found = await client.listProjects({ page, size: 100 });
        const mine = found.items.find((p) => p.name === PERSONAL_NAME && p.private && !p.archived && p.role === 'admin' && p.key.startsWith(base));
        if (mine) return { project: await client.getProject(mine.key), key: mine.key, toCreate: false };
        if (page * 100 >= found.total) break;
    }
    for (const key of personalKeyCandidates(base)) {
        try {
            await client.getProject(key);
        } catch (err) {
            if (err instanceof TasksApiError && err.isTaskNotFound) return { key, toCreate: true, base };
            throw err;
        }
    }
    throw new UsageError(`no free key for a personal project (tried ${base} to ${base}99): push with --project KEY`);
}

async function createPersonal(client: TasksClient, base: string, first: string): Promise<ProjectView> {
    let started = false;
    for (const key of personalKeyCandidates(base)) {
        // Keys before `first` were seen taken; one taken since is skipped by the 409
        if (!started && key !== first) continue;
        started = true;
        try {
            return await client.createProject({ key, name: PERSONAL_NAME, private: true, description: 'Tasks pushed from the terminal' });
        } catch (err) {
            if (err instanceof TasksApiError && err.code === 'key_taken') continue;
            throw err;
        }
    }
    throw new UsageError('no free key for a personal project: push with --project KEY');
}

const titleOf = (text: string): { title: string; description?: string } =>
    text.length <= 300 ? { title: text } : { title: `${text.slice(0, 299)}…`, description: text };

async function confirm(context: ICliExecutionContext, line: ParsedLine, question: string, usage: string): Promise<boolean> {
    if (line.bools.has('yes')) return true;
    if (!context.interactive) throw new UsageError(usage);
    return (await context.reader.readConfirm(question, false)) === true;
}

/**
 * `todo push`: copies the local list into a project of the server. Local tasks are never deleted by the push itself;
 * `--remove-local` removes the ones that are on the server, after a second confirmation.
 */
export async function push(context: ICliExecutionContext, client: TasksClient, line: ParsedLine): Promise<void> {
    const { writer } = context;
    const server = client.serverName;
    const all = todosOf(context.state);
    const pending = all.filter((t) => t.pushed?.server !== server);
    const removeLocalToo = line.bools.has('remove-local');
    let failed = 0;

    if (!all.length) {
        writer.writeInfo('The local list is empty: nothing to push.');
        return;
    }

    if (pending.length) {
        const target = await resolveTarget(context, client, line);
        const doneTarget = (target.project?.statuses && firstOfCategory(target.project.statuses, 'done'))?.name ?? 'the first done status';
        const todoTarget = (target.project?.statuses && firstOfCategory(target.project.statuses, 'todo'))?.name ?? 'the first todo status';
        const where = target.toCreate
            ? `a new private project "${PERSONAL_NAME}" (key ${target.key})`
            : `${target.key} (${target.project?.name})`;
        writer.writeln(writer.wrapInColor(`Copy ${pending.length} local task${pending.length === 1 ? '' : 's'} to ${where} on ${server}:`, CliForegroundColor.Cyan));
        writer.writeTable(
            ['#', 'Task', 'Goes to', 'Due'],
            pending.map((t) => [String(t.id), t.text.length > 60 ? `${t.text.slice(0, 59)}…` : t.text, t.completed ? doneTarget : todoTarget, localDayOfInstant(t.dueDate) ?? '']),
        );
        if (!(await confirm(context, line, `Copy ${pending.length} task${pending.length === 1 ? '' : 's'} to ${target.key}?`, `this copies ${pending.length} tasks to ${server}: add --yes to confirm`))) {
            writer.writeInfo('Cancelled.');
            return;
        }

        let project = target.project;
        if (target.toCreate) {
            project = await createPersonal(client, target.base ?? target.key, target.key);
            await writePersonalKey(context.state, server, project.key);
            writer.writeSuccess(`Created the private project "${PERSONAL_NAME}" (${project.key}).`);
        } else if (!line.values['project'] && project) {
            await writePersonalKey(context.state, server, project.key);
        }
        const statuses: StatusView[] = project!.statuses ?? (await client.listStatuses(project!.key));
        const todoStatus = firstOfCategory(statuses, 'todo');
        const doneStatus = firstOfCategory(statuses, 'done');

        const problems: string[] = [];
        let pushed = 0;
        let unassigned = 0;
        // Pushed tasks are the caller's own: assigned to them, so they are in "todo ls"
        const me = context.userSession?.user?.name;
        for (const [index, task] of pending.entries()) {
            const status = task.completed ? doneStatus : todoStatus;
            if (!status) {
                failed++;
                problems.push(`#${task.id} ${task.text}: the project has no ${task.completed ? 'done' : 'todo'} status`);
                continue;
            }
            const day = localDayOfInstant(task.dueDate);
            try {
                const body = { project: project!.key, ...titleOf(task.text), statusId: status.id, ...(day ? { dueAt: day } : {}) };
                let created;
                try {
                    created = await client.createTask(me ? { ...body, assignees: [me] } : body);
                } catch (err) {
                    // The server does not know the signed-in name as an account that can see the project: copy the task unassigned
                    if (!(me && err instanceof TasksApiError && err.status === 400 && err.field === 'assignees')) throw err;
                    created = await client.createTask(body);
                    unassigned++;
                }
                await markPushed(context.state, task.id, server, created.ref);
                pushed++;
            } catch (err) {
                failed++;
                problems.push(`#${task.id} ${task.text}: ${describeError(err, server)}`);
                if (err instanceof TasksNetworkError || (err instanceof TasksApiError && (err.status === 401 || err.status === 403 || err.status >= 500))) {
                    const rest = pending.length - index - 1;
                    if (rest > 0) problems.push(`${rest} more not tried`);
                    failed += rest;
                    break;
                }
            }
        }
        if (pushed) {
            writer.writeSuccess(`Pushed ${pushed} of ${pending.length} to ${project!.key}.`);
            if (unassigned) writer.writeWarning(`${unassigned} task${unassigned === 1 ? '' : 's'} could not be assigned to you (the server does not know "${me}" there): see them with todo ls --all --project ${project!.key}`);
        }
        for (const p of problems) writer.writeError(`Not pushed: ${p}`);
    } else {
        writer.writeInfo(`Nothing to push: every local task is already on ${server}.`);
    }

    if (removeLocalToo) {
        const removable = todosOf(context.state).filter((t) => t.pushed?.server === server);
        if (!removable.length) {
            writer.writeInfo('No pushed task to remove from the local list.');
        } else if (await confirm(context, line, `Remove ${removable.length} pushed task${removable.length === 1 ? '' : 's'} from the local list?`, `this removes ${removable.length} tasks from the local list: add --yes to confirm`)) {
            await removeLocal(context.state, removable.map((t) => t.id));
            writer.writeSuccess(`Removed ${removable.length} task${removable.length === 1 ? '' : 's'} from the local list.`);
        } else {
            writer.writeInfo('The local list is unchanged.');
        }
    }

    if (failed) context.process.exit(1, { silent: true });
}
