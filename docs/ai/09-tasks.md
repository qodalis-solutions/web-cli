## Tasks

### Tasks plugin: what it is and how to install it (all servers)

The tasks plugin is task management for a team: projects with a board and a list, tasks with a status, people, labels, a due date, comments and a history, and one inbox per person called My work.

- A task is addressed as `<KEY>-<number>` (`RB-42`, any case) or by its id, in every route, command and tool. Each project has a workflow of statuses, each in a category `todo`, `active` or `done`.
- Packages (Plugin store, or code): `@qodalis/cli-server-plugin-tasks` / `qodalis-cli-server-plugin-tasks` / `Qodalis.Cli.Plugin.Tasks`; database storage on Python is the extra `qodalis-cli-server-plugin-tasks[database]`, on .NET the package `Qodalis.Cli.Plugin.Tasks.EfCore`, on Node the `database` setting.
- It needs the users plugin. The databases plugin keeps the tasks in a database (Node and Python); the jobs plugin runs `tasks.cleanup` and the daily `tasks.reminders` (without it there are no reminders); the server's notifications service delivers the notifications.
- Without a database the tasks are in memory and lost on a restart. Node and Python use a database of the databases plugin: PostgreSQL, MySQL, SQL Server or SQLite. .NET uses Entity Framework Core: SQLite, PostgreSQL and SQL Server (a host with a MySQL provider maps the tables with `modelBuilder.ApplyQcliTasks()`).
- Tables `QcliTasksProjects`, `Members`, `Statuses`, `Labels`, `Tasks`, `Assignees`, `TaskLabels`, `Comments`, `Activity`, `Watchers`, `Mentions`, `ReminderRuns`; migration source `qcli-tasks`.
- Settings: `flowTasksPerRun` (100) and `flowTasksPerHour` (1,000), 0 for no limit (tasks a flow may create), `database` (Node and Python), `timeZone` (IANA name, default the server's; `database` and `timeZone` apply after a restart), `allowProjectCreation` (`everyone` or `admins`), `deletedTaskDays` (30), `defaultStatuses` (Backlog, To do, In progress, Review, Done, Cancelled) and the switches `notifyAssigned`, `notifyMentioned`, `notifyComments`, `notifyStatus`, `notifyDue`, `notifyOverdue` (all on).
- API at `/api/v1/qcli/tasks`; permissions `tasks:use` and `tasks:admin`; Console page `/x/tasks` (module `tasks`, group Operations, served at `/qcli/modules/tasks`).

```typescript
import { createCliServer } from '@qodalis/cli-server-node';
import { CliTasksBuilder } from '@qodalis/cli-server-plugin-tasks';

const { mountPlugin } = createCliServer({ /* ... */ });
mountPlugin(new CliTasksBuilder().useDatabase(databasesPlugin, 'main').build());
// or from the plugin loader: builder.addPlugin(tasksEntry, { database: 'main' });
```

```python
from qodalis_cli import CliServerOptions, create_cli_server
from qodalis_cli_tasks import CliTasksBuilder

result = create_cli_server(CliServerOptions(...))
result.mount_plugin(
    CliTasksBuilder()
    .use_database(databases_plugin.databases, "main")  # or .use_memory()
    .set_scheduler(jobs_plugin.scheduler)
    .build()
)
```

```csharp
services.AddControllers().AddCli(cli =>
{
    cli.AddTasks();                                     // in memory (a notice in "Needs attention" says so)
    cli.AddTasksEfCore(o => o.UseSqlite("Data Source=tasks.db"));   // Qodalis.Cli.Plugin.Tasks.EfCore: a database
});
```

The time zone is also set in code: `setTimeZone` (Node), `set_time_zone` (Python), `SetTimeZone` (.NET). The Console page can be left out or replaced: `setConsoleDir(false)` or `setConsoleDir(dir)` (Node), `set_console_dir(False)` or `set_console_dir(dir)` (Python), `t.SetConsolePage(false)` or `cli.ConfigureConsoleModule("tasks", files)` (.NET). Not in this version: sprints, time tracking, recurring tasks, templates, checklists, attachments, task links, swimlanes, calendar views, saved views, import and export; notification switches per person and translated notification texts. Flows steps and a flows trigger for tasks are built (see the topics on flows and tasks below).

### Tasks: permissions and project roles (all servers)

Two permissions say whether an account may use the plugin and a role in each project says what it may do there.

- `tasks:use`: see projects that are not private (as a viewer), work in the projects it is a member of, be added to projects, create projects (becoming the admin; only `tasks:admin` when `allowProjectCreation` is `admins`). `tasks:admin`: admin in every project, private ones included, delete a project (with its key typed as `?confirm=`), implies `tasks:use`.
- Roles: `viewer` reads and watches; `member` also creates and changes tasks, moves them, comments and changes its own comments; `admin` also changes the project, members, statuses and labels, archives it, deletes tasks and deletes others' comments. A role comes from the person or a group; the best counts. A project that is not `private` is a viewer's for every `tasks:use` holder; a private one is for its members and `tasks:admin`.
- An account with neither permission gets 403 everywhere. A project, task or comment the caller may not see answers 404 `not_found`, the same body as one that does not exist. Too low a role is 403 `forbidden`. The one exception: creating a project with a key that exists is 409 `key_taken` whether or not the caller can see it.
- Every project answer has `role` (what the caller may do) and `member` (the account or one of its groups is in the members list). A client that wants "my own project" checks `member: true` and `role: 'admin'`.
- Assignees and mentions must be able to see the project (400 `invalid_field` otherwise); `GET /people?project=` says who can be named. A mention is checked when added.

### Tasks: projects, tasks, versions and due dates (all servers)

A project has a key (2 to 10 upper-case letters and digits, starting with a letter, unique on the server), members, an ordered workflow of statuses and labels; a task has a title, markdown description, status, priority, assignees, reporter, labels, `dueAt`, `startAt`, a parent (one level of subtasks) and a `version`.

- Priorities: `none`, `low`, `medium`, `high`, `urgent`. A project keeps at least one `todo` and one `done` status; deleting a status needs `moveTo`. `completedAt` is set when a task enters a `done` status and cleared when it leaves.
- Writes carry `expectedVersion`; a mismatch is 409 `conflict` with the current task. A board move (`POST /tasks/{ref}/move`, `{ statusId, before?, after? }`) and a bulk change need none. Every status change, by any route, command or tool, is a move: it raises the version and publishes `task:moved`.
- Limits: title 300 characters, description and comment 50,000, 20 statuses and 50 labels per project, 20 assignees and 10 labels per task, 200 refs per bulk call, pages of 20 (at most 100). Deleting a task is a soft delete kept `deletedTaskDays`, then removed by the cleanup job.
- A due date is a **calendar day**, stored and answered as `YYYY-MM-DDT00:00:00.000Z`. `dueAt` and `startAt` take `YYYY-MM-DD` or an ISO date-time (only the date part is kept for `dueAt`), `today`, `tomorrow`, `yesterday`, a weekday (`fri`: the next one after today), `+3d`, `-2d`, `+2w`, or `null` to clear; other text is 400 `invalid_field`. Words count from today in the tasks time zone. `startAt` keeps the time of an ISO date-time.
- Overdue means the day is before today (in the tasks time zone) and the status is not `done`. The list filter `due` takes `overdue`, `today`, `week` (today to today plus 6 days) or `none`.
- A status in a filter, command or tool is a name or an id; a name matches ignoring case, spaces, dashes and underscores (`in-progress` is "In progress", `inprogress` is not).

### Tasks: API, My work and events (all servers)

Routes under `/api/v1/qcli/tasks`; lists are `{ items, total }` with `page` and `size`.

- Projects: `GET/POST /projects` (`?archived=true|false|all`), `GET/PUT /projects/{key}`, `DELETE /projects/{key}?confirm={key}`, `POST /projects/{key}/archive|unarchive`, `GET/PUT /projects/{key}/members` (the whole list), `GET/POST /projects/{key}/statuses`, `PUT .../statuses/{id}`, `PUT .../statuses/order`, `DELETE .../statuses/{id}?moveTo=`, `GET/POST /projects/{key}/labels`, `PUT/DELETE .../labels/{id}`, `GET /projects/{key}/board` (each status with its first 50 tasks and total) and `GET .../board/{statusId}?page=`.
- Tasks: `GET /tasks` (filters `project`, `status`, `category` incl. `open`, `assignee` incl. `me`, `reporter`, `label`, `priority`, `due`, `parent`, `q`, `sort`), `POST /tasks`, `GET/PUT/DELETE /tasks/{ref}` (`PUT` also takes `addAssignees`, `removeAssignees`, `addLabels`, `removeLabels`), `POST /tasks/{ref}/move`, `POST /tasks/bulk` (`{ refs, set: { statusId?, priority?, addAssignees?, removeAssignees?, addLabels?, removeLabels?, dueAt? } }`, answered per task as `{ results, succeeded, failed }`; each item is applied to the task's current version with one retry on a version conflict, a second gives that item `conflict`, an unexpected error gives it `internal` and the others continue), `GET/POST /tasks/{ref}/comments`, `PUT/DELETE .../comments/{id}`, `GET /tasks/{ref}/activity`, `PUT/DELETE /tasks/{ref}/watch`.
- My work: `GET /my-work` (`kind`, `page`, `size`; answers `{ total, totals, unavailable, items }`), `GET /my-work/count` (`{ total, totals, unavailable, timeZone, today }`, for a menu badge), `POST /my-work/mentions/read` (`{ refs }` or `{ all: true }`; a read never marks mentions read). Kinds: `assigned`, `due` (up to today plus 3 days and every overdue one), `mentioned`, `watching`, `approval` (with the flows plugin: the flow tasks a person may act on, source `flows`, shown as Approvals) and the kinds other plugins add; a provider may name `invalidateOn` event types that drop the cached count.
- Other plugins add kinds with the shared service `tasks`: `service.myWork.register({ source, kinds, list, count })` (Node), `service.my_work.register({"source": ..., "kinds": [...], "list": ..., "count": ...})` (Python), `TasksService.MyWork.Register(provider)` (.NET). A provider that fails or takes more than 2 seconds is named in `unavailable`.
- Events (audience narrowed per event to the accounts that can see the project; data `projectId`, `projectKey`, `ref`, `taskId`, `actor`, `version`, `fields` as names only): `task:created`, `task:updated`, `task:moved` (with `fromStatusId`, `toStatusId`, `fromCategory`, `toCategory`), `task:deleted`, `task:commented`, `task:project-changed`, and `task:mentions-read` (to the reader only); `task:commented` also has `commentId` and `commentAction` (`added`, `edited`, `deleted`), never the text; a change made by a flow step has `actor: { id, name, flowId, runId }` and `hops` one deeper.
- Notifications go to the Console's bell and messaging channels: `tasks.assigned`, `tasks.mentioned`, `tasks.comment`, `tasks.status` and one `tasks.reminders` digest per person per day at 08:00 in the tasks time zone ("2 tasks are due tomorrow, 1 is overdue"; needs the jobs plugin; once per day per deployment through `QcliTasksReminderRuns`; no catching up after downtime). Never for a person's own action, never to someone who cannot see the project, never delaying a write; one per person per bulk request. Texts are English; the six switches apply to everyone.

### Tasks: terminal commands and MCP tools (all servers)

The plugin registers the server command tree `todo` and eight MCP tools, which use the same permissions and roles as the routes.

- Commands: `todo ls` (`--project`/`-p`, `--all`, `--status`, `--label`/`-l`, `--assignee`/`-a`, `--priority`, `--pending`, `--completed`, `--overdue`, a text or a ref, `--sort`, `--page`, `--size`), `todo add "title"` (`-p`, `-a`, `-l`, `--due`, `--start`, `--priority`, `--status`, `--description`, `--parent`), `todo edit <ref>` (`-l +x -y`, `-a +@u -@u`, `--due DATE|none`), `todo done`, `todo toggle`, `todo rm <ref> --yes`, `todo show`, `todo move <ref> <status>`, `todo assign <ref> @user`, `todo comment <ref> "text"`, `todo board [KEY]`, `todo projects`. All take `--json`; an unknown option is an error (exit code 1).
- The web plugin `@qodalis/cli-todo` keeps a local list and, after `todo use server`, runs the same commands against a connected server's tasks plugin (`todo use local` switches back; `todo push` copies the local list into a project). In the web terminal the bare `todo` is the web plugin, so the server's commands run as `<server-name>:todo ...` or `server exec ... todo ...`.
- MCP tools (when the server's MCP endpoint is on: `mcp: true` on Node, `mcp=True` on Python, `cli.AddMcp()` on .NET): reads `tasks_my_work`, `tasks_list`, `tasks_get`, `tasks_projects` (statuses and labels, the names a write takes); writes `tasks_create`, `tasks_update` (`expectedVersion`), `tasks_move` (`before`, `after`), `tasks_comment`. The server's read-only switch hides the writes. People, labels and statuses are written by name. There is no delete over MCP. A scoped API token without `tasks:use` is refused by every tool.

### Tasks and flows: the steps, the trigger and the flow as a project member (all servers)

With the flows plugin and the tasks plugin both mounted (either order; neither depends on the other, each does nothing without the other) the tasks plugin adds five steps and a trigger to flows, and flows adds approvals to My work.

- A flow acts as itself: a caller of kind `flow` with the permissions it was granted (without `tasks:use` a step fails `forbidden`, `requires tasks:use`) and it sees a project only when it is a **member of kind `flow`** (`PUT /projects/{key}/members` entry `{ kind: 'flow', subjectId: <flow id>, role }`; a project admin adds it, needs `flows:read` for the flow; the picker is `GET /api/v1/qcli/flows?q=`). Role `viewer` reads and waits, `member` writes, `admin` as a project admin; a project that is not private is not open to a flow; `tasks:admin` granted to a flow is admin everywhere. A deleted flow loses its memberships; memberships of flows deleted while tasks was not listening are pruned once after start-up (when flows says it is ready) and by the daily cleanup, only when flows answered and did not list the id.
- History, reporter and comment author read `Flow: <name>` (`Flow (deleted)` for a gone flow). A task made by a step has `source: flows`; `tasks.create` sets `sourceRef` to `<runId>:<nodeId>:<visit>`, a command or tool of a run sets the run id.
- Steps (group Tasks, `tasks:use` required, templates in every text, YAML settings under `with`): `tasks.create` (`project`*, `title`*, `description`, `status`, `priority`, `assignees`, `labels`, `due`, `start`, `parent`; output the task with `ref`, `id`, `status`, `sourceRef`), `tasks.update` (`ref`*, `title`, `description`, `priority`, `due`, `clearDue`, `start`, `clearStart`, `assignees`, `addAssignees`, `removeAssignees`, `addLabels`, `removeLabels`), `tasks.move` (`ref`*, `status`*), `tasks.comment` (`ref`*, `body`*), `tasks.wait` (`ref`*, `status` or `category`, not both, default `done`, `timeout`; ports `out`, `timeout`, `deleted`). People in `assignees` are account ids or user names. Error codes: `not_found` (also not visible to the flow), `forbidden`, `invalid_field`, `invalid_request`, `project_archived`, `conflict` (after one retry; `update` and `move` write on the current version), `limit_reached`, `config_error`, `aborted`.
- `tasks.wait` does not poll: it waits on `task:moved`, `task:updated` and `task:deleted` of the task (event waits in the flows store, surviving a restart and delivered by any copy). Already there: `out` at once. Timeout `250ms`, `30s`, `1.5h`, `2d`; default 7 days, longest 30. A flow that can no longer read the task (membership removed, `tasks:use` revoked, project made private) fails the step `forbidden`; `deleted` is only for a deleted task; removing a membership or deleting the flow ends its parked waits.
- `trigger.task`: `on` (`created`, `moved`, `commented`; a comment that was added), `project`*, `toStatus` or `toCategory` (with `moved`, not both); settings are read as written (a template is `invalid_field`), in YAML flat under `trigger:`. Run input `{ event, task, comment?, actor: { id, name, kind: 'user'|'flow', flowId?, runId? } }`. Fires only when the flow holds `tasks:use` (or `tasks:admin`) and is a member (`tasks:admin` is no membership) and can read the task. No self-trigger (a change by a step of the flow never starts that flow; another flow's does) and depth 5 (events carry `hops`; a step publishes one deeper; the sixth link is dropped and audited).

### Tasks and flows: limits, publishing, hidden run data and the last trigger error (all servers)

A flow does later and without a person what its memberships allow, so the plugins add rules around it.

- Limits: `flowTasksPerRun` (100) and `flowTasksPerHour` (1,000) tasks per flow, 0 = no limit; beyond that `tasks.create` fails `limit_reached` (429). A retried `tasks.create` makes its task once: the create looks up `(source flows, sourceRef <runId>:<nodeId>:<visit>)` inside the transaction, after locking the project row; comments carry the same key. Only a step's own create is deduplicated; two `todo add` run by one step make two tasks. Commands and MCP tools run by a step act as the flow (memberships, `Flow: <name>`, depth + 1); an HTTP call with a token of its own is that token's account.
- Publishing: a version of a flow that is a member of projects can be published, the flow enabled or its permissions changed (also a run of the draft, a debug run, a run with mocks or overrides, a numbered version other than the published one, a replay with changes) only by someone whose role in each of those projects is at least the flow's, or `tasks:admin`; else 403 `forbidden` naming the projects the person can see and how many they cannot. Starting the published version unchanged asks nothing more. A version granting `tasks:admin` needs a caller who holds it.
- Run data: for a flow that is a member of a private project, the run's input, step inputs and outputs, variables, logs and error texts (`[hidden]`) are left out of every answer (routes, tools, commands, stats, events, exports, replays) for a caller who cannot see every such project; the answer says `dataHidden: true`; status, times, node ids, step types and error codes stay. `tasks:admin` and members see it; `flows:admin` does not bypass it.
- Last trigger error: when a plugin trigger could not start a flow, `lastTriggerError: { message, at, code? }` (`forbidden`: not granted `tasks:use`, judged first; `not_member`: not a member of the project key in the flow's own settings; `error`) is on `GET /flows` and `GET /flows/{id}`; the Console marks the flow with a warning and a panel names the two usual causes (grant `tasks:use`; add the flow to the project's members). It is written at most once a minute, stored with the flow (it survives a restart and every copy shows it) and cleared by a publish and by a run the trigger starts. Validation warns `tasks_use_missing` and `not_a_member`; the warnings are in `issues` of create, save draft, restore, duplicate, get, validate, publish (`{ version, issues }`), import and the YAML check. A failing trigger never stops other flows.
- Approvals: one My work item per open flow task the person may act on (`kind: approval`, `id` the flow task id, `title`, `subtitle` the flow name, `url` the Flows page for it, `dueAt`, `state` `open` or `claimed`, `source: flows`); a task claimed by someone else leaves the others' list; counted in `totals.approval` and `total`; acting on it stays in the Flows page and routes.

### Tasks and flows: a follow-up flow as YAML (all servers)

This flow creates a follow-up in QA when a task is created in WEB, comments on the first task, waits until the follow-up is done and moves the first task to Done; the flow needs `tasks:use` and membership (role `member`) in WEB and QA.

```yaml
name: follow-up
title: Follow up in QA
description: When a task is created in WEB, make a follow-up in QA, comment on the first task, wait until the follow-up is done and move the first task to Done.
enabled: true
permissions: [tasks:use]
trigger:
  type: trigger.task
  on: [created]
  project: WEB
steps:
  - id: make
    type: tasks.create
    with:
      project: QA
      title: "Follow up: {{ trigger.input.task.title }}"
      description: "From {{ trigger.input.task.ref }}"
      priority: high
      due: "+3d"
  - id: note
    type: tasks.comment
    with:
      ref: "{{ trigger.input.task.ref }}"
      body: "Follow-up {{ steps.make.output.ref }} created"
  - id: hold
    type: tasks.wait
    with:
      ref: "{{ steps.make.output.ref }}"
      category: done
      timeout: 7d
    on_timeout: gave_up
    on_deleted: gave_up
  - id: close
    type: tasks.move
    with:
      ref: "{{ trigger.input.task.ref }}"
      status: Done
    next: end
  - id: gave_up
    type: fail
    message: the follow-up did not finish
```

A plugin step's ports other than `out` are written `on_<port>`; `enabled: true` publishes on import, so the importer needs `flows:publish` and every permission the flow lists. The Console menu entry of Tasks shows the My work total as a badge (the module hook `menuBadge`, see the Console topics).
