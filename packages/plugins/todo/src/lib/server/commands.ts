import { CliForegroundColor, CliViewCell, CliViewStatus, ICliExecutionContext } from '@qodalis/cli-core';
import { clean, cleanLines } from './text';
import { Day, relativeDue } from './days';
import { serverToday } from './today';
import { UsageError } from './errors';
import { LineSpec, ParsedLine, signed, splitList } from './line';
import { BoardView, Page, ProjectView, Query, StatusView, TaskView } from './models';
import { firstOfCategory, keyOfRef, looseName, normalizeKey, normalizeRef, parsePriority, personName, pickStatus, toggleTarget, PRIORITIES } from './refs';
import { TasksApiError, TasksClient } from './tasks-client';

/**
 * The verbs of server mode. Each one calls the routes of the tasks plugin directly (not `/execute`),
 * with the same option names, defaults and status-name matching as the server's own `todo` commands.
 */

// ------------------------------------------------------------------------------------------------ option specs

const SHORT = { p: 'project', a: 'assignee', l: 'label', d: 'due' } as const;

export const LS_SPEC: LineSpec = {
    values: ['project', 'status', 'assignee', 'label', 'priority', 'q', 'sort', 'page', 'size', 'due'],
    lists: [],
    bools: ['all', 'pending', 'completed', 'overdue', 'json'],
    short: SHORT,
};
export const ADD_SPEC: LineSpec = { values: ['project', 'due', 'start', 'priority', 'status', 'description', 'parent'], lists: ['assignee', 'label'], bools: ['json'], short: SHORT };
export const EDIT_SPEC: LineSpec = { values: ['due', 'start', 'priority', 'status', 'description'], lists: ['assignee', 'label'], bools: ['json'], short: SHORT };
export const REF_SPEC: LineSpec = { values: [], lists: [], bools: ['json'], short: {} };
export const RM_SPEC: LineSpec = { values: [], lists: [], bools: ['json', 'yes'], short: {} };
export const ASSIGN_SPEC: LineSpec = { values: [], lists: [], bools: ['json', 'only'], short: {} };
export const BOARD_SPEC: LineSpec = { values: ['project'], lists: [], bools: ['json'], short: SHORT };
export const PROJECTS_SPEC: LineSpec = { values: ['page', 'size'], lists: [], bools: ['json', 'archived'], short: {} };

export interface Run {
    context: ICliExecutionContext;
    client: TasksClient;
    line: ParsedLine;
}

// ------------------------------------------------------------------------------------------------ output helpers


const PRIORITY_COLOR: Record<string, CliForegroundColor | undefined> = {
    urgent: CliForegroundColor.Red,
    high: CliForegroundColor.Yellow,
    medium: CliForegroundColor.Cyan,
};

const CATEGORY_COLOR: Record<string, CliForegroundColor> = {
    todo: CliForegroundColor.White,
    active: CliForegroundColor.Yellow,
    done: CliForegroundColor.Green,
};

const color = (context: ICliExecutionContext, text: string, c: CliForegroundColor | undefined): string =>
    c && text ? context.writer.wrapInColor(text, c) : text;

const people = (list: Array<{ name: string }>): string => list.map((p) => clean(p.name)).join(', ');

function json(run: Run, value: unknown): void {
    run.context.writer.writeJson(value);
    run.context.process.output(value);
}

function dueCell(task: Pick<TaskView, 'dueAt' | 'status'>, today?: Day): CliViewCell {
    const { text, overdue } = relativeDue(task.dueAt, task.status?.category === 'done', today);
    if (!text) return '';
    return overdue ? { text, status: 'error' } : text === 'today' ? { text, status: 'warning' } : text;
}

const CATEGORY_STATUS: Record<string, CliViewStatus> = { todo: 'pending', active: 'running', done: 'success' };
const PRIORITY_STATUS: Record<string, CliViewStatus> = { urgent: 'error', high: 'warning' };

const statusCell = (s: StatusView): CliViewCell => ({ text: clean(s.name), status: CATEGORY_STATUS[s.category] });
const priorityCell = (p: string): CliViewCell => (PRIORITY_STATUS[p] ? { text: clean(p), status: PRIORITY_STATUS[p] } : clean(p));

async function taskTable(run: Run, tasks: TaskView[], today?: Day, footer?: string): Promise<void> {
    await run.context.view.table(
        [
            'Ref',
            { header: 'Title', truncate: 'end' },
            'Status',
            'Priority',
            { header: 'Assignees', truncate: 'end', optional: true },
            { header: 'Labels', truncate: 'end', optional: true },
            'Due',
        ],
        tasks.map((t) => [
            clean(t.ref),
            clean(t.title),
            statusCell(t.status),
            priorityCell(clean(t.priority)),
            people(t.assignees),
            t.labels.map((l) => clean(l.name)).join(', '),
            dueCell(t, today),
        ]),
        { footer },
    );
}

// ------------------------------------------------------------------------------------------------ lookups

/** The key of the project a ref belongs to: from `RB-42`, else (an id) from the task. */
async function projectKeyOf(client: TasksClient, ref: string): Promise<string> {
    return keyOfRef(ref) ?? (await client.getTask(ref)).projectKey;
}

async function statusOf(client: TasksClient, key: string, text: string): Promise<StatusView> {
    const statuses = await client.listStatuses(key);
    const found = pickStatus(statuses, text);
    if (!found) throw new UsageError(`${clean(text)} is not a status of ${key} (${statuses.map((x) => clean(x.name)).join(', ')})`);
    return found;
}

async function labelIds(client: TasksClient, key: string, names: readonly string[]): Promise<string[]> {
    if (!names.length) return [];
    const labels = await client.listLabels(key);
    return names.map((n) => labels.find((l) => l.id === n || looseName(l.name) === looseName(n))?.id ?? n);
}

/** Without `-p`: the caller's only active project they can write to (role member or admin); with several or none, a clear message. */
export async function defaultProject(client: TasksClient): Promise<string> {
    const projects: ProjectView[] = [];
    for (let page = 1; page <= 10; page++) {
        const found = await client.listProjects({ page, size: 100 });
        projects.push(...found.items.filter((p) => !p.archived && (p.role === 'member' || p.role === 'admin')));
        if (page * 100 >= found.total) break;
    }
    if (projects.length === 1) return projects[0].key;
    throw new UsageError(projects.length ? `name the project with -p KEY (${projects.map((p) => clean(p.key)).join(', ')})` : 'there is no project to add the task to: create one first');
}

function priorityOf(text: string): string {
    const p = parsePriority(text);
    if (!p) throw new UsageError(`priority must be one of ${PRIORITIES.join(', ')}`);
    return p;
}

/**
 * `--due` is sent as typed: the server resolves the words (today, tomorrow, fri, +3d) in its tasks time zone and answers the day, and it
 * refuses what it does not know with a 400 that is shown as it is. Only the clear words become `null`.
 */
function dueTextOf(text: string, option = 'due'): string | null {
    const word = String(text ?? '').trim();
    if (!word) throw new UsageError(`--${option}: a date is empty`);
    return ['none', 'clear', '-'].includes(word.toLowerCase()) ? null : word;
}

const REF_PATTERN = /^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,9}$/;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

/** Whether a text from the server has the shape of a task ref or an id (completion offers nothing else). */
export const checkRefShape = (text: unknown): boolean => typeof text === 'string' && (REF_PATTERN.test(text) || ID_PATTERN.test(text));

/** Whether a text from the server has the shape of a project key. */
export const checkKeyShape = (text: unknown): boolean => typeof text === 'string' && KEY_PATTERN.test(text);

/** A task ref (`DEMO-12`, any case) or an id; anything else is refused before a request is made (a `.` or `..` would change the route). */
export function checkRef(text: string): string {
    const ref = normalizeRef(text);
    if (!REF_PATTERN.test(ref) && !ID_PATTERN.test(ref)) throw new UsageError(`${clean(text)} is not a task ref (like DEMO-12)`);
    return ref;
}

/** A project key, upper-cased; anything else is refused before a request is made. */
export function checkKey(text: string): string {
    const key = normalizeKey(text);
    if (!KEY_PATTERN.test(key)) throw new UsageError(`${clean(text)} is not a project key (2 to 10 letters or digits, starting with a letter)`);
    return key;
}

const refArg = (line: ParsedLine, usage: string): string => {
    const ref = line.positionals[0];
    if (!ref) throw new UsageError(`name the task: ${usage}`);
    return checkRef(ref);
};

/**
 * Changes a task on the version it reads. A change from someone else in between (409 with the task as it is now) is tried again on that
 * version, up to three times, as the server's own commands do; the changes are relative, so trying again is safe.
 */
async function updateLatest(client: TasksClient, ref: string, build: (task: TaskView) => Promise<Record<string, unknown>>): Promise<TaskView> {
    let task = await client.getTask(ref);
    for (let attempt = 1; ; attempt++) {
        const body = await build(task);
        try {
            return await client.updateTask(ref, { ...body, expectedVersion: task.version });
        } catch (err) {
            const current = err instanceof TasksApiError ? err.currentTask : undefined;
            if (!current || attempt >= 3) throw err;
            task = current;
        }
    }
}

// ------------------------------------------------------------------------------------------------ the verbs

/** The query of `ls`, as the server's command builds it: my open tasks by default, soonest due first. */
export function listQueryOf(line: ParsedLine): Query {
    const v = line.values;
    const b = line.bools;
    if (b.has('pending') && b.has('completed')) throw new UsageError('--pending and --completed exclude each other');
    const q: Query = {};
    if (v['project']) q['project'] = checkKey(v['project']);
    if (v['status']) q['status'] = v['status'];
    if (v['label']) q['label'] = v['label'];
    if (v['priority']) q['priority'] = v['priority'];
    const text = v['q'] || line.positionals.join(' ');
    if (text) q['q'] = text;
    if (v['assignee']) q['assignee'] = personName(v['assignee']);
    else if (!b.has('all')) q['assignee'] = 'me';
    if (b.has('completed')) q['category'] = 'done';
    else if (b.has('pending') || (!b.has('all') && !v['status'])) q['category'] = 'open';
    if (b.has('overdue')) q['due'] = 'overdue';
    else if (v['due']) q['due'] = v['due'];
    q['sort'] = v['sort'] || 'due';
    if (v['page']) q['page'] = v['page'];
    if (v['size']) q['size'] = v['size'];
    return q;
}

export async function ls(run: Run): Promise<void> {
    const { context, client, line } = run;
    const result = await client.listTasks(listQueryOf(line));
    if (line.bools.has('json')) return json(run, result);
    if (!result.items.length) {
        context.writer.writeInfo('No tasks.');
        return;
    }
    // Days are labelled from the server's today, read only when a task has one
    const today = result.items.some((t) => t.dueAt) ? await serverToday(client) : undefined;
    const size = Number(line.values['size']) > 0 ? Math.min(Number(line.values['size']), 100) : 20;
    const page = Number(line.values['page']) > 0 ? Number(line.values['page']) : 1;
    let footer = `${result.items.length} of ${result.total} tasks`;
    if (result.total > page * size) footer += ` (page ${page}; next: --page ${page + 1}, rows per page: --size N)`;
    await taskTable(run, result.items, today, footer);
    context.process.output(result.items);
}

export async function add(run: Run): Promise<void> {
    const { context, client, line } = run;
    const title = line.positionals.join(' ').trim();
    if (!title) throw new UsageError('give a title: todo add "title"');
    const v = line.values;
    const project = v['project'] ? checkKey(v['project']) : await defaultProject(client);
    const body: Record<string, unknown> = { project, title };
    if (v['description'] !== undefined) body['description'] = v['description'];
    if (v['priority']) body['priority'] = priorityOf(v['priority']);
    const assignees = splitList(line.lists['assignee']).map(personName);
    if (assignees.length) body['assignees'] = assignees;
    const labels = splitList(line.lists['label']);
    if (labels.length) body['labels'] = await labelIds(client, project, labels);
    if (v['status']) body['statusId'] = (await statusOf(client, project, v['status'])).id;
    if (v['due'] !== undefined) body['dueAt'] = dueTextOf(v['due']);
    if (v['start'] !== undefined) body['startAt'] = dueTextOf(v['start'], 'start');
    if (v['parent']) body['parentId'] = checkRef(v['parent']);
    const task = await client.createTask(body);
    if (line.bools.has('json')) return json(run, task);
    context.writer.writeSuccess(`Created ${clean(task.ref)}: ${clean(task.title)}${task.dueAt ? ` (due ${clean(task.dueAt.slice(0, 10))})` : ''}`);
    context.process.output(task);
}

export async function edit(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo edit <ref> ["new title"]');
    const title = line.positionals.slice(1).join(' ').trim();
    const labels = signed(line.lists['label']);
    const assignees = signed(line.lists['assignee'], true);
    const v = line.values;
    const priority = v['priority'] ? priorityOf(v['priority']) : undefined;
    const due = v['due'] !== undefined ? dueTextOf(v['due']) : undefined;
    const start = v['start'] !== undefined ? dueTextOf(v['start'], 'start') : undefined;
    const task = await updateLatest(client, ref, async (current) => {
        const body: Record<string, unknown> = {};
        if (title) body['title'] = title;
        if (v['description'] !== undefined) body['description'] = v['description'];
        if (priority) body['priority'] = priority;
        if (due !== undefined) body['dueAt'] = due;
        if (start !== undefined) body['startAt'] = start;
        if (assignees.add.length) body['addAssignees'] = assignees.add;
        if (assignees.remove.length) body['removeAssignees'] = assignees.remove;
        if (labels.add.length) body['addLabels'] = await labelIds(client, current.projectKey, labels.add);
        if (labels.remove.length) body['removeLabels'] = await labelIds(client, current.projectKey, labels.remove);
        if (v['status']) body['statusId'] = (await statusOf(client, current.projectKey, v['status'])).id;
        if (!Object.keys(body).length) throw new UsageError('nothing to change: give a title, --due, --priority, -l or -a');
        return body;
    });
    if (line.bools.has('json')) return json(run, task);
    context.writer.writeSuccess(`Updated ${clean(task.ref)}: ${clean(task.title)}`);
    context.process.output(task);
}

export async function done(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo done <ref>');
    const statuses = await client.listStatuses(await projectKeyOf(client, ref));
    const target = firstOfCategory(statuses, 'done');
    if (!target) throw new UsageError('the project has no done status');
    const task = await client.moveTask(ref, target.id);
    if (line.bools.has('json')) return json(run, task);
    context.writer.writeSuccess(`${clean(task.ref)} is done (${clean(task.status.name)})`);
    context.process.output(task);
}

export async function toggle(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo toggle <ref>');
    const current = await client.getTask(ref);
    const target = toggleTarget(await client.listStatuses(current.projectKey), current.status.category);
    if (!target) throw new UsageError('the project has no status to toggle to');
    const task = await client.moveTask(ref, target.id);
    if (line.bools.has('json')) return json(run, task);
    context.writer.writeSuccess(`${clean(task.ref)} is now ${clean(task.status.name)}`);
    context.process.output(task);
}

export async function move(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo move <ref> <status>');
    const status = line.positionals.slice(1).join(' ').trim();
    if (!status) throw new UsageError('name the status: todo move <ref> <status>');
    const target = await statusOf(client, await projectKeyOf(client, ref), status);
    const task = await client.moveTask(ref, target.id);
    if (line.bools.has('json')) return json(run, task);
    context.writer.writeSuccess(`${clean(task.ref)} moved to ${clean(task.status.name)}`);
    context.process.output(task);
}

export async function assign(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo assign <ref> @user');
    const names = line.positionals.slice(1).flatMap((p) => p.split(',')).map(personName).filter(Boolean);
    if (!names.length) throw new UsageError('name who: todo assign <ref> @user');
    const only = line.bools.has('only');
    const task = await updateLatest(client, ref, async () => (only ? { assignees: names } : { addAssignees: names }));
    if (line.bools.has('json')) return json(run, task);
    const sorted = task.assignees.map((p) => clean(p.name)).sort((a, b) => a.localeCompare(b)).join(', ');
    context.writer.writeSuccess(`${clean(task.ref)} is assigned to ${sorted || 'nobody'}`);
    context.process.output(task);
}

export async function comment(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo comment <ref> "text"');
    const text = line.positionals.slice(1).join(' ').trim();
    if (!text) throw new UsageError('give the comment: todo comment <ref> "text"');
    const created = await client.addComment(ref, text);
    if (line.bools.has('json')) return json(run, created);
    context.writer.writeSuccess(`Commented on ${ref}`);
    context.process.output(created);
}

export async function rm(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo rm <ref>');
    if (!line.bools.has('yes')) {
        if (!context.interactive) throw new UsageError(`this deletes ${ref}: add --yes to confirm`);
        const confirmed = await context.reader.readConfirm(`Delete ${ref}? (kept 30 days on the server, then removed)`, false);
        if (!confirmed) {
            context.writer.writeInfo('Cancelled.');
            return;
        }
    }
    const task = await client.getTask(ref);
    await client.deleteTask(ref, task.version);
    if (line.bools.has('json')) return json(run, { deleted: ref });
    context.writer.writeSuccess(`${clean(ref)} is deleted.`);
}

export async function show(run: Run): Promise<void> {
    const { context, client, line } = run;
    const ref = refArg(line, 'todo show <ref>');
    const task = await client.getTask(ref);
    const comments = await client.listComments(task.ref, 20);
    if (line.bools.has('json')) return json(run, { ...task, comments });
    const { writer } = context;
    writer.writeln(writer.wrapInColor(`${clean(task.ref)}  ${clean(task.title)}`, CliForegroundColor.Cyan));
    const due = relativeDue(task.dueAt, task.status.category === 'done', task.dueAt ? await serverToday(client) : undefined);
    await context.view.keyValue({
        Project: clean(task.projectKey),
        Status: statusCell(task.status),
        Priority: priorityCell(task.priority),
        Assignees: people(task.assignees),
        Reporter: task.reporter ? clean(task.reporter.name) : '',
        Labels: task.labels.map((l) => clean(l.name)).join(', '),
        Due: task.dueAt ? `${clean(task.dueAt.slice(0, 10))} (${due.text})` : '',
        Parent: clean(task.parentRef),
        Subtasks: clean(task.subtaskCount),
        Watching: task.watching ? 'yes' : 'no',
        Created: clean(task.createdAt?.slice(0, 16).replace('T', ' ')),
        Updated: clean(task.updatedAt?.slice(0, 16).replace('T', ' ')),
    });
    if (task.description) {
        writer.writeln();
        for (const l of cleanLines(task.description)) writer.writeln(l);
    }
    if (comments.items.length) {
        writer.writeln();
        await context.view.table(
            ['Author', 'When', { header: 'Comment', truncate: 'end' }],
            comments.items.map((c) => [
                clean(c.author.name),
                clean(String(c.createdAt).slice(0, 16).replace('T', ' ')),
                c.body === null ? '(deleted)' : clean(c.body.replace(/\s+/g, ' ')).slice(0, 120),
            ]),
            { footer: comments.total > comments.items.length ? `${comments.items.length} of ${comments.total} comments` : undefined },
        );
    }
    context.process.output({ ...task, comments });
}

export async function projects(run: Run): Promise<void> {
    const { context, client, line } = run;
    const query: Query = { size: line.values['size'] || 100 };
    if (line.bools.has('archived')) query['archived'] = 'all';
    if (line.values['page']) query['page'] = line.values['page'];
    const result: Page<ProjectView> = await client.listProjects(query);
    if (line.bools.has('json')) return json(run, result);
    if (!result.items.length) {
        context.writer.writeInfo('No projects.');
        return;
    }
    await context.view.table(
        [
            'Key',
            { header: 'Name', truncate: 'end' },
            { header: 'Role', optional: true },
            { header: 'Open', align: 'right' },
            { header: 'Tasks', align: 'right' },
            { header: 'Visibility', optional: true },
            'State',
        ],
        result.items.map((p) => [
            clean(p.key),
            clean(p.name),
            clean(p.role),
            clean(p.openCount ?? 0),
            clean(p.taskCount ?? 0),
            p.private ? 'private' : 'public',
            p.archived ? { text: 'archived', status: 'off' as const } : { text: 'active', status: 'success' as const },
        ]),
        { footer: `${result.items.length} of ${result.total} projects` },
    );
    context.process.output(result.items);
}

// ------------------------------------------------------------------------------------------------ the board

const truncate = (text: string, width: number): string => (text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text);

function terminalColumns(context: ICliExecutionContext): number {
    const cols = (context.terminal as { cols?: number } | undefined)?.cols;
    return typeof cols === 'number' && cols > 0 ? cols : 80;
}

/** The columns of a board side by side when each gets at least this many characters. */
const MIN_COLUMN_WIDTH = 20;
const GAP = 2;

export function boardLines(context: ICliExecutionContext, board: BoardView): string[] {
    const columns = board.statuses;
    const lines: string[] = [];
    const width = Math.floor((terminalColumns(context) - GAP * (columns.length - 1)) / Math.max(1, columns.length));
    const cellOf = (t: TaskView, w: number, pad = true): string => {
        const text = truncate(`${clean(t.ref)} ${clean(t.title)}`, w);
        return color(context, pad ? text.padEnd(w) : text, PRIORITY_COLOR[t.priority]);
    };
    if (columns.length > 0 && width >= MIN_COLUMN_WIDTH) {
        const heads = columns.map((c) => color(context, truncate(`${clean(c.name)} (${c.total})`, width).padEnd(width), CATEGORY_COLOR[c.category]));
        lines.push(heads.join(' '.repeat(GAP)));
        lines.push(columns.map(() => '─'.repeat(width)).join(' '.repeat(GAP)));
        const rows = Math.max(0, ...columns.map((c) => c.items.length));
        for (let i = 0; i < rows; i++) {
            lines.push(columns.map((c) => (c.items[i] ? cellOf(c.items[i], width) : ' '.repeat(width))).join(' '.repeat(GAP)));
        }
        const more = columns.map((c) => (c.total > c.items.length ? `+${c.total - c.items.length} more`.padEnd(width) : ' '.repeat(width)));
        if (columns.some((c) => c.total > c.items.length)) lines.push(more.join(' '.repeat(GAP)));
        return lines;
    }
    const full = Math.max(MIN_COLUMN_WIDTH, terminalColumns(context) - 2);
    for (const c of columns) {
        lines.push(color(context, `${clean(c.name)} (${c.total})`, CATEGORY_COLOR[c.category]));
        if (!c.items.length) lines.push('  -');
        for (const t of c.items) lines.push(`  ${cellOf(t, full, false)}`);
        if (c.total > c.items.length) lines.push(`  +${c.total - c.items.length} more`);
    }
    return lines;
}

export async function board(run: Run): Promise<void> {
    const { context, client, line } = run;
    const typed = line.positionals[0] ?? line.values['project'];
    const key = typed ? checkKey(typed) : await defaultProject(client);
    const result = await client.board(key);
    if (line.bools.has('json')) return json(run, result);
    context.writer.writeln(color(context, `${clean(result.project.key)}  ${clean(result.project.name)}`, CliForegroundColor.Cyan));
    for (const l of boardLines(context, result)) context.writer.writeln(l);
    context.process.output(result);
}

export const VERBS = { ls, add, edit, done, toggle, rm, show, move, assign, comment, board, projects } as const;
export type Verb = keyof typeof VERBS;
