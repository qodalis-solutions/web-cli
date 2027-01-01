import { CliForegroundColor, ICliExecutionContext, ICliStateStore } from '@qodalis/cli-core';
import { TodoItem, migrateTodoItem } from '../utilities';
import { localDayOfInstant } from './days';
import { bumpCaches } from './epoch';
import { UsageError, describeError } from './errors';
import { Identity, identityOf } from './identity';
import { LineSpec, ParsedLine } from './line';
import { readPersonalKey, writePersonalKey } from './mode';
import { ProjectView, StatusView } from './models';
import { BUSY, withPushLock } from './push-lock';
import { firstOfCategory } from './refs';
import { TasksApiError, TasksClient, TasksNetworkError } from './tasks-client';
import { clean } from './text';
import { checkKey } from './commands';

export const PUSH_SPEC: LineSpec = { values: ['project', 'server'], lists: [], bools: ['yes', 'remove-local', 'resend'], short: { p: 'project' } };

/** The name of the personal project `todo push` creates. */
export const PERSONAL_NAME = 'Personal';

/**
 * The key of the caller's personal project: the server account's name in upper-case letters and digits, starting with a letter, at most 8
 * characters (so a numeric suffix of two digits still fits the 10 of a key). Without a name: `PERSONAL`.
 */
export function personalKeyBase(userName: string | undefined): string {
    let base = String(userName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 8);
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

/** What a pushed task looked like: if the local task differs later, it was changed after the push. */
export const fingerprintOf = (t: Pick<TodoItem, 'text' | 'completed' | 'dueDate'>): string => JSON.stringify([t.text, !!t.completed, localDayOfInstant(t.dueDate) ?? '']);

const mine = (t: TodoItem, server: string, account: string): boolean => t.pushed?.server === server && (t.pushed.account ?? '') === account;

async function patchTodo(state: ICliStateStore, id: number, change: (t: TodoItem) => TodoItem): Promise<void> {
    await state.update((s) => ({ todos: ((s['todos'] as TodoItem[] | undefined) ?? []).map((t) => (t.id === id ? change(migrateTodoItem(t)) : t)) }));
}

async function removeLocal(state: ICliStateStore, shown: TodoItem[]): Promise<void> {
    const same = (t: TodoItem) => shown.some((x) => x.id === t.id && x.pushed?.ref === t.pushed?.ref && fingerprintOf(x) === fingerprintOf(t));
    await state.update((s) => ({ todos: ((s['todos'] as TodoItem[] | undefined) ?? []).filter((t) => !same(migrateTodoItem(t))) }));
}

interface Target {
    /** The project, when it exists. */
    project?: ProjectView;
    key: string;
    /** The personal project does not exist yet: it is created after the confirmation. */
    toCreate: boolean;
    /** The key the personal project's keys start from (the server account's name). */
    base?: string;
}

const isNotFound = (err: unknown): boolean => err instanceof TasksApiError && err.isTaskNotFound;

/**
 * Whether a project is the caller's own personal project: private, not archived, and the members list has an entry for the account ITSELF
 * (kind user, its id) with the role admin. A role from `tasks:admin`, a membership through a group and the project answer's `member` flag
 * (which counts groups and any role) do not count: the members list is always read.
 */
async function isOwnPersonal(client: TasksClient, project: ProjectView, identity: Identity): Promise<boolean> {
    if (!project.private || project.archived || !identity.id) return false;
    const members = await client.getMembers(project.key);
    return members.some((m) => m.kind === 'user' && m.subjectId === identity.id && m.role === 'admin');
}

/** The project the tasks go to: `--project` as asked, or the verified personal project, or a free key for a new one. Never a project found by its name. */
async function resolveTarget(context: ICliExecutionContext, client: TasksClient, line: ParsedLine, identity: Identity | undefined): Promise<Target> {
    if (line.values['project']) {
        const key = checkKey(line.values['project']);
        try {
            return { project: await client.getProject(key), key, toCreate: false };
        } catch (err) {
            if (isNotFound(err)) throw new UsageError(`Project ${key} was not found (or you cannot see it). "todo projects" lists yours.`);
            throw err;
        }
    }
    if (!identity?.id) {
        throw new UsageError(`The server "${client.serverName}" does not say which account is signed in, so there is no personal project to choose: push with --project KEY.`);
    }
    const server = client.serverName;
    const remembered = readPersonalKey(context.state, server, identity.id);
    if (remembered) {
        try {
            const project = await client.getProject(remembered);
            if (await isOwnPersonal(client, project, identity)) return { project, key: project.key, toCreate: false };
        } catch (err) {
            if (!isNotFound(err)) throw err;
        }
        // It is gone, or not (any more) the account's own: forget it
        await writePersonalKey(context.state, server, identity.id, undefined);
    }
    const base = personalKeyBase(identity.name);
    for (const key of personalKeyCandidates(base)) {
        try {
            // A key that exists is a clash, whoever owns the project: only a project this push creates is the account's own
            await client.getProject(key);
        } catch (err) {
            if (isNotFound(err)) return { key, toCreate: true, base };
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

/** How long after the mark a sent task can still be adopted, and the window after it in which the server task must have been created. */
const ADOPT_MS = 10 * 60_000;

type Held = { reason: string };

/**
 * A task that was sent and whose answer was lost, found again on the server. Adopted only when the mark is for this server and account, is
 * younger than 10 minutes, and exactly one server task matches (same title, made by the account, created from the mark on) that no other local
 * task claims. `undefined`: no usable mark, or nothing on the server matches (the list was read): create it; a {@link Held}: several match, the only
 * one is another local task's, or the list could not be read: it may exist, do not create it (`--resend` does).
 */
async function findSent(
    client: TasksClient,
    project: string,
    task: TodoItem,
    identity: Identity | undefined,
    claimed: Set<string>,
): Promise<string | Held | undefined> {
    const mark = task.sent;
    if (!mark || mark.server !== client.serverName || (mark.account ?? '') !== (identity?.id ?? '')) return undefined;
    const may = { reason: 'may already exist on the server (an earlier push may have created it): todo push --resend creates it anyway' };
    // A mark for this server and account that is older than 10 minutes is ignored, as if the task had never been sent
    const age = Date.now() - Date.parse(mark.at);
    if (!identity?.id || !(age >= -SKEW_MS) || age > ADOPT_MS) return undefined;
    const since = Date.parse(mark.at) - SKEW_MS;
    const { title } = titleOf(task.text);
    let found;
    try {
        found = await client.listTasks({ project, q: title.slice(0, 200), size: 100 });
    } catch {
        // The project's list could not be read: it is not known whether the task exists
        return may;
    }
    const matching = found.items.filter(
        (t) => t.title === title && t.reporter?.id === identity.id && Date.parse(t.createdAt) >= since && Date.parse(t.createdAt) <= Date.parse(mark.at) + ADOPT_MS,
    );
    const free = matching.filter((t) => !claimed.has(t.ref));
    if (free.length === 1) return free[0].ref;
    // Nothing matches: the request never arrived, create it. Several, or the only one is another local task's: ambiguous
    return matching.length === 0 ? undefined : may;
}

/** Clock skew between the terminal and the server that a "created after the mark" test tolerates. */
const SKEW_MS = 2 * 60_000;

/**
 * `todo push`: copies the local list into a project of the server. The whole run (finding the project, the confirmation, the copying and the
 * removal) holds the push lock, and the local list is read again after every prompt. Local tasks are never deleted by the push itself;
 * `--remove-local` removes the ones that are on the server and unchanged since, after showing what it will remove.
 */
export async function push(context: ICliExecutionContext, client: TasksClient, line: ParsedLine): Promise<void> {
    const { writer } = context;
    const server = client.serverName;
    if (!todosOf(context.state).length) {
        writer.writeInfo('The local list is empty: nothing to push.');
        return;
    }
    const identity = await identityOf(client);
    const account = identity?.id ?? '';
    const outcome = await withPushLock(context.state, `${server}|${account}`, () => pushLocked(context, client, line, identity));
    if (outcome === BUSY) throw new UsageError('another push is running (in this or another tab): wait for it, then run todo push again.');
    if (outcome) context.process.exit(1, { silent: true });
}

/** Runs under the push lock; true when something failed. */
async function pushLocked(context: ICliExecutionContext, client: TasksClient, line: ParsedLine, identity: Identity | undefined): Promise<boolean> {
    const { writer } = context;
    const server = client.serverName;
    const account = identity?.id ?? '';
    const removeLocalToo = line.bools.has('remove-local');
    const resend = line.bools.has('resend');
    let failed = 0;
    const pendingOf = (list: TodoItem[]) => list.filter((t) => !mine(t, server, account));
    const pending = pendingOf(todosOf(context.state));

    if (pending.length) {
        const target = await resolveTarget(context, client, line, identity);
        const doneTarget = clean((target.project?.statuses && firstOfCategory(target.project.statuses, 'done'))?.name ?? 'the first done status');
        const todoTarget = clean((target.project?.statuses && firstOfCategory(target.project.statuses, 'todo'))?.name ?? 'the first todo status');
        const where = target.toCreate
            ? `a new private project "${PERSONAL_NAME}" (key ${clean(target.key)})`
            : `${clean(target.key)} (${clean(target.project?.name)})`;
        writer.writeln(writer.wrapInColor(`Copy ${pending.length} local task${pending.length === 1 ? '' : 's'} to ${where} on ${clean(server)}:`, CliForegroundColor.Cyan));
        await context.view.table(
            [{ header: '#', align: 'right' }, { header: 'Task', truncate: 'end' }, 'Goes to', 'Due'],
            pending.map((t) => [String(t.id), clean(t.text.length > 60 ? `${t.text.slice(0, 59)}…` : t.text), t.completed ? doneTarget : todoTarget, localDayOfInstant(t.dueDate) ?? '']),
        );
        if (!(await confirm(context, line, `Copy ${pending.length} task${pending.length === 1 ? '' : 's'} to ${clean(target.key)}?`, `this copies ${pending.length} tasks to ${clean(server)}: add --yes to confirm`))) {
            writer.writeInfo('Cancelled.');
            return false;
        }

        // The list may have changed while the question was open (another tab): what is pending now decides
        const work = pendingOf(todosOf(context.state));
        if (!work.length) {
            writer.writeInfo('Nothing left to push: another push copied them meanwhile.');
        } else {
            let project = target.project;
            if (target.toCreate) {
                project = await createPersonal(client, target.base ?? target.key, target.key);
                await writePersonalKey(context.state, server, account, project.key);
                writer.writeSuccess(`Created the private project "${PERSONAL_NAME}" (${clean(project.key)}).`);
            } else if (!line.values['project'] && project) {
                await writePersonalKey(context.state, server, account, project.key);
            }
            const statuses: StatusView[] = project!.statuses ?? (await client.listStatuses(project!.key));
            const todoStatus = firstOfCategory(statuses, 'todo');
            const doneStatus = firstOfCategory(statuses, 'done');
            // Refs that a local task already stands for: a lost answer is never adopted onto one of them
            const claimed = new Set(todosOf(context.state).filter((t) => t.pushed?.server === server).map((t) => t.pushed!.ref));

            const problems: string[] = [];
            let pushed = 0;
            let unassigned = 0;
            for (const [index, task] of work.entries()) {
                const status = task.completed ? doneStatus : todoStatus;
                if (!status) {
                    failed++;
                    problems.push(`#${task.id} ${clean(task.text)}: the project has no ${task.completed ? 'done' : 'todo'} status`);
                    continue;
                }
                const day = localDayOfInstant(task.dueDate);
                const fp = fingerprintOf(task);
                const markPushed = (ref: string) =>
                    patchTodo(context.state, task.id, (t) => ({ ...t, sent: undefined, pushed: { server, account, ref, at: new Date().toISOString(), fp } }));
                try {
                    // An earlier push sent it and lost the answer: it may be on the server already
                    const found = resend ? undefined : await findSent(client, project!.key, task, identity, claimed);
                    if (typeof found === 'string') {
                        claimed.add(found);
                        await markPushed(found);
                        pushed++;
                        continue;
                    }
                    if (found) {
                        failed++;
                        problems.push(`#${task.id} ${clean(task.text)}: ${found.reason}`);
                        continue;
                    }
                    await patchTodo(context.state, task.id, (t) => ({ ...t, sent: { server, account, at: new Date().toISOString() } }));
                    const body = { project: project!.key, ...titleOf(task.text), statusId: status.id, ...(day ? { dueAt: day } : {}) };
                    let created;
                    try {
                        created = await client.createTask(identity?.id ? { ...body, assignees: [identity.id] } : body);
                    } catch (err) {
                        // The server does not accept the account as an assignee of this project: copy the task unassigned
                        if (!(identity?.id && err instanceof TasksApiError && err.status === 400 && err.field === 'assignees')) throw err;
                        created = await client.createTask(body);
                        unassigned++;
                    }
                    claimed.add(created.ref);
                    await markPushed(created.ref);
                    pushed++;
                } catch (err) {
                    failed++;
                    problems.push(`#${task.id} ${clean(task.text)}: ${describeError(err, server)}`);
                    const lost = err instanceof TasksNetworkError;
                    // A refusal by the server means the task is not there; a lost connection means it may be
                    if (!lost) await patchTodo(context.state, task.id, (t) => ({ ...t, sent: undefined }));
                    if (lost || (err instanceof TasksApiError && (err.status === 401 || err.status === 403 || err.status >= 500))) {
                        const rest = work.length - index - 1;
                        if (rest > 0) problems.push(`${rest} more not tried`);
                        failed += rest;
                        break;
                    }
                }
            }
            bumpCaches();
            if (pushed) writer.writeSuccess(`Pushed ${pushed} of ${work.length} to ${clean(project!.key)}.`);
            if (unassigned) writer.writeWarning(`${unassigned} task${unassigned === 1 ? '' : 's'} could not be assigned to you (the server does not accept your account there): see them with todo ls --all --project ${clean(project!.key)}`);
            for (const p of problems) writer.writeError(`Not pushed: ${clean(p)}`);
        }
    } else {
        writer.writeInfo(`Nothing to push: every local task is already on ${clean(server)}.`);
    }

    if (removeLocalToo) await removeLocalTasks(context, client, line, server, account);
    return failed > 0;
}

/**
 * `--remove-local`: removes from the local list the tasks that are on the server and unchanged since the push. A task changed locally since, or
 * that the server no longer has (or cannot be asked about), is kept and listed. What will be removed is always shown; `--yes` answers the question.
 */
async function removeLocalTasks(context: ICliExecutionContext, client: TasksClient, line: ParsedLine, server: string, account: string): Promise<void> {
    const { writer } = context;
    const candidates = todosOf(context.state).filter((t) => mine(t, server, account));
    if (!candidates.length) {
        writer.writeInfo('No pushed task to remove from the local list.');
        return;
    }
    const removable: TodoItem[] = [];
    const kept: string[] = [];
    const claims = new Map<string, number>();
    for (const t of candidates) claims.set(t.pushed!.ref, (claims.get(t.pushed!.ref) ?? 0) + 1);
    for (const t of candidates) {
        const label = `#${t.id} ${clean(t.text)}`;
        if ((claims.get(t.pushed!.ref) ?? 0) > 1) {
            kept.push(`${label}: ${clean(t.pushed!.ref)} is claimed by more than one local task`);
            continue;
        }
        if (t.pushed?.fp !== undefined && t.pushed.fp !== fingerprintOf(t)) {
            kept.push(`${label}: changed since the push`);
            continue;
        }
        try {
            await client.getTask(t.pushed!.ref);
            removable.push(t);
        } catch (err) {
            if (isNotFound(err)) kept.push(`${label}: no longer on the server (${clean(t.pushed!.ref)})`);
            else kept.push(`${label}: could not be checked on the server (${describeError(err, server).replace(/\. Run "todo use local".*$/, '')})`);
        }
    }
    if (kept.length) {
        writer.writeWarning(`Kept in the local list (${kept.length}):`);
        for (const k of kept) writer.writeWarning(`  ${clean(k)}`);
    }
    if (!removable.length) {
        writer.writeInfo('No task can be removed from the local list.');
        return;
    }
    writer.writeln(writer.wrapInColor(`Remove ${removable.length} task${removable.length === 1 ? '' : 's'} from the local list (they are on ${clean(server)} and unchanged):`, CliForegroundColor.Cyan));
    await context.view.table([{ header: '#', align: 'right' }, { header: 'Task', truncate: 'end' }, 'On the server'], removable.map((t) => [String(t.id), clean(t.text.length > 60 ? `${t.text.slice(0, 59)}…` : t.text), clean(t.pushed!.ref)]));
    if (await confirm(context, line, `Remove ${removable.length} task${removable.length === 1 ? '' : 's'} from the local list?`, `this removes ${removable.length} tasks from the local list: add --yes to confirm`)) {
        // Only what was shown: a task re-added under the same id meanwhile is another task
        await removeLocal(context.state, removable);
        writer.writeSuccess(`Removed ${removable.length} task${removable.length === 1 ? '' : 's'} from the local list.`);
    } else {
        writer.writeInfo('The local list is unchanged.');
    }
}
