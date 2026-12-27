## Tasks

### Tasks plugin: what it is and how to install it (all servers)

The tasks plugin is task management for a team: projects with a board and a list, tasks with a status, people, labels, a due date, comments and a history, and one inbox per person called My work.

- A task is addressed as `<KEY>-<number>` (`RB-42`, any case) or by its id, in every route, command and tool. Each project has a workflow of statuses, each in a category `todo`, `active` or `done`.
- Packages (Plugin store, or code): `@qodalis/cli-server-plugin-tasks` / `qodalis-cli-server-plugin-tasks` / `Qodalis.Cli.Plugin.Tasks`; database storage on Python is the extra `qodalis-cli-server-plugin-tasks[database]`, on .NET the package `Qodalis.Cli.Plugin.Tasks.EfCore`, on Node the `database` setting.
- It needs the users plugin. The databases plugin keeps the tasks in a database (Node and Python); the jobs plugin runs `tasks.cleanup` and the daily `tasks.reminders` (without it there are no reminders); the server's notifications service delivers the notifications.
- Without a database the tasks are in memory and lost on a restart. Node and Python use a database of the databases plugin: PostgreSQL, MySQL, SQL Server or SQLite. .NET uses Entity Framework Core: SQLite, PostgreSQL and SQL Server (a host with a MySQL provider maps the tables with `modelBuilder.ApplyQcliTasks()`).
- Tables `QcliTasksProjects`, `Members`, `Statuses`, `Labels`, `Tasks`, `Assignees`, `TaskLabels`, `Comments`, `Activity`, `Watchers`, `Mentions`, `ReminderRuns`; migration source `qcli-tasks`.
- Settings: `database` (Node and Python), `timeZone` (IANA name, default the server's; `database` and `timeZone` apply after a restart), `allowProjectCreation` (`everyone` or `admins`), `deletedTaskDays` (30), `defaultStatuses` (Backlog, To do, In progress, Review, Done, Cancelled) and the switches `notifyAssigned`, `notifyMentioned`, `notifyComments`, `notifyStatus`, `notifyDue`, `notifyOverdue` (all on).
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

The time zone is also set in code: `setTimeZone` (Node), `set_time_zone` (Python), `SetTimeZone` (.NET). The Console page can be left out or replaced: `setConsoleDir(false)` or `setConsoleDir(dir)` (Node), `set_console_dir(False)` or `set_console_dir(dir)` (Python), `t.SetConsolePage(false)` or `cli.ConfigureConsoleModule("tasks", files)` (.NET). Not in this version: sprints, time tracking, recurring tasks, templates, checklists, attachments, task links, swimlanes, calendar views, saved views, import and export; flows steps and a flows trigger for tasks (the plugin has the My work extension point, the flows plugin does not use it yet); notification switches per person and translated notification texts.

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
- Tasks: `GET /tasks` (filters `project`, `status`, `category` incl. `open`, `assignee` incl. `me`, `reporter`, `label`, `priority`, `due`, `parent`, `q`, `sort`), `POST /tasks`, `GET/PUT/DELETE /tasks/{ref}` (`PUT` also takes `addAssignees`, `removeAssignees`, `addLabels`, `removeLabels`), `POST /tasks/{ref}/move`, `POST /tasks/bulk` (`{ refs, set: { statusId?, priority?, addAssignees?, removeAssignees?, addLabels?, removeLabels?, dueAt? } }`, answered per task as `{ results, succeeded, failed }`), `GET/POST /tasks/{ref}/comments`, `PUT/DELETE .../comments/{id}`, `GET /tasks/{ref}/activity`, `PUT/DELETE /tasks/{ref}/watch`.
- My work: `GET /my-work` (`kind`, `page`, `size`; answers `{ total, totals, unavailable, items }`), `GET /my-work/count` (`{ total, totals, unavailable, timeZone, today }`, for a menu badge), `POST /my-work/mentions/read` (`{ refs }` or `{ all: true }`; a read never marks mentions read). Kinds: `assigned`, `due` (up to today plus 3 days and every overdue one), `mentioned`, `watching`, and the kinds other plugins add.
- Other plugins add kinds with the shared service `tasks`: `service.myWork.register({ source, kinds, list, count })` (Node), `service.my_work.register({"source": ..., "kinds": [...], "list": ..., "count": ...})` (Python), `TasksService.MyWork.Register(provider)` (.NET). A provider that fails or takes more than 2 seconds is named in `unavailable`.
- Events (audience narrowed per event to the accounts that can see the project; data `projectId`, `projectKey`, `ref`, `taskId`, `actor`, `version`, `fields` as names only): `task:created`, `task:updated`, `task:moved` (with `fromStatusId`, `toStatusId`, `fromCategory`, `toCategory`), `task:deleted`, `task:commented`, `task:project-changed`, and `task:mentions-read` (to the reader only).
- Notifications go to the Console's bell and messaging channels: `tasks.assigned`, `tasks.mentioned`, `tasks.comment`, `tasks.status` and one `tasks.reminders` digest per person per day at 08:00 in the tasks time zone ("2 tasks are due tomorrow, 1 is overdue"; needs the jobs plugin; once per day per deployment through `QcliTasksReminderRuns`; no catching up after downtime). Never for a person's own action, never to someone who cannot see the project, never delaying a write; one per person per bulk request. Texts are English; the six switches apply to everyone.

### Tasks: terminal commands and MCP tools (all servers)

The plugin registers the server command tree `todo` and eight MCP tools, which use the same permissions and roles as the routes.

- Commands: `todo ls` (`--project`/`-p`, `--all`, `--status`, `--label`/`-l`, `--assignee`/`-a`, `--priority`, `--pending`, `--completed`, `--overdue`, a text or a ref, `--sort`, `--page`, `--size`), `todo add "title"` (`-p`, `-a`, `-l`, `--due`, `--start`, `--priority`, `--status`, `--description`, `--parent`), `todo edit <ref>` (`-l +x -y`, `-a +@u -@u`, `--due DATE|none`), `todo done`, `todo toggle`, `todo rm <ref> --yes`, `todo show`, `todo move <ref> <status>`, `todo assign <ref> @user`, `todo comment <ref> "text"`, `todo board [KEY]`, `todo projects`. All take `--json`; an unknown option is an error (exit code 1).
- The web plugin `@qodalis/cli-todo` keeps a local list and, after `todo use server`, runs the same commands against a connected server's tasks plugin (`todo use local` switches back; `todo push` copies the local list into a project). In the web terminal the bare `todo` is the web plugin, so the server's commands run as `<server-name>:todo ...` or `server exec ... todo ...`.
- MCP tools (when the server's MCP endpoint is on: `mcp: true` on Node, `mcp=True` on Python, `cli.AddMcp()` on .NET): reads `tasks_my_work`, `tasks_list`, `tasks_get`, `tasks_projects` (statuses and labels, the names a write takes); writes `tasks_create`, `tasks_update` (`expectedVersion`), `tasks_move` (`before`, `after`), `tasks_comment`. The server's read-only switch hides the writes. People, labels and statuses are written by name. There is no delete over MCP. A scoped API token without `tasks:use` is refused by every tool.
