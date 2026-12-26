# Tasks plugin: design of the first version

Date: 2026-12-26. Status: accepted (section 15); the Node plugin is being built first.
Issues: cli-server-node#102 (cli-server-dotnet#127, cli-server-python#107), web-cli#246.

## 1. What this is

A task management plugin for the three servers (`tasks`), a Console page, and the server mode of the terminal's
`todo` plugin. Projects with a board and a list, tasks with a status, people, comments and a history, and one
place per person, **My work**, that shows everything waiting on them.

The flows plugin already has "tasks": a step that pauses a run until a person decides. Those are not project
tasks and stay where they are (section 9). The two plugins meet in three places: My work, flow steps that act on
tasks, and a flow trigger on task events. **Flows does not depend on this plugin and this plugin does not depend
on flows.** Each declares the other as an optional dependency.

## 2. What the first version includes, and what it leaves out

Included:
- Projects: name, key, description, members with a role, archived.
- Tasks: title, description (markdown), status, priority, assignees, reporter, labels, due date, parent/subtasks.
- A workflow per project: an ordered list of statuses, each in a category (`todo`, `active`, `done`).
- Comments with mentions, and an activity history per task.
- Views: board (drag and drop), list (filters, bulk actions), My work, the task drawer.
- Commands (`todo …` on the server), MCP tools, events, notifications.
- The terminal `todo` plugin's server mode (web-cli#246).
- The meeting points with flows (section 9).

Left for later, each one its own piece: sprints and burndown, time tracking, recurring tasks, templates,
checklists, attachments, task links (blocks / relates), swimlanes and WIP limits, calendar and timeline, saved
views, reports, import and export, GitHub links, email-to-task, the public roadmap. Nothing in the model below
blocks them; where a later piece needs a column now, it is said.

## 3. Names

- Plugin id `tasks`; packages `@qodalis/cli-server-plugin-tasks`, `qodalis-cli-server-plugin-tasks`,
  `Qodalis.Cli.Plugin.Tasks`; Console module `@qodalis/console-module-tasks` (id `tasks`, page `/x/tasks`).
- The product word is **Tasks**. The flows plugin's waiting steps are called **Approvals** in every text a person
  reads from this release on (the tab, the page title, notifications). Identifiers keep their names: the
  permission `flows:tasks`, the routes `/flows/tasks`, the step type, the tables.
- The terminal command stays `todo` (the existing plugin grows; web-cli#246).

## 4. Data model

Tables `QcliTasks*`, migration source `qcli-tasks`, through the databases plugin (required dependency; the users
plugin is required too). Ids are UUIDs. Every table has `createdAt`, `updatedAt`.

| Table | Columns |
|---|---|
| `QcliTasksProjects` | `id`, `key` (2-10 upper-case letters and digits, starts with a letter, unique), `name`, `description`, `private` (bool), `archivedAt`, `nextNumber` (int), `version` (int) |
| `QcliTasksMembers` | `projectId`, `kind` (`user` / `group`), `subjectId`, `role` (`viewer` / `member` / `admin`); unique per project, kind and subject |
| `QcliTasksStatuses` | `id`, `projectId`, `name`, `category` (`todo` / `active` / `done`), `position` (int), `color` |
| `QcliTasksLabels` | `id`, `projectId`, `name`, `color`; unique name per project |
| `QcliTasksTasks` | `id`, `projectId`, `number` (int, unique per project), `title`, `description`, `statusId`, `priority` (`none` / `low` / `medium` / `high` / `urgent`), `reporterId`, `parentId`, `dueAt`, `startAt`, `rank` (text), `completedAt`, `version` (int), `source` (text, null), `sourceRef` (text, null) |
| `QcliTasksAssignees` | `taskId`, `userId` |
| `QcliTasksTaskLabels` | `taskId`, `labelId` |
| `QcliTasksComments` | `id`, `taskId`, `authorId`, `body` (markdown), `editedAt`, `deletedAt` |
| `QcliTasksActivity` | `id`, `taskId`, `actorId`, `at`, `kind`, `field`, `from`, `to` (JSON text) |
| `QcliTasksWatchers` | `taskId`, `userId` |

Rules:
- A task is addressed as `<KEY>-<number>` (`RB-42`) everywhere a person sees it and in every route, command and
  tool; the UUID is accepted too. `number` comes from the project's `nextNumber` in the same transaction as the
  insert, so numbers are never reused and never skipped by a failed insert.
- A new project gets the statuses Backlog (`todo`), To do (`todo`), In progress (`active`), Review (`active`),
  Done (`done`), Cancelled (`done`).
- `completedAt` is set when a task enters a `done` status and cleared when it leaves. Deleting a status needs a
  status to move its tasks to. A project keeps at least one `todo` and one `done` status.
- `rank` orders tasks inside a status: a fractional index (a base-62 string; a move writes one row). When two
  moves produce the same rank, ties break by `id`; a rank longer than 64 characters triggers a renumbering of that
  column in one transaction.
- `version` is the optimistic lock: every write carries `expectedVersion`; a mismatch is 409 `conflict` with the
  current task in the answer. A board move is exempt (last move wins, section 7).
- Subtasks are one level deep in this version (`parentId` of a task that has no parent, same project).
- `source` / `sourceRef` say what created a task when it was not a person (`flows` and the run id): shown in the
  drawer as a link, never used for permission.
- Deleting a task is a soft delete kept 30 days (`deletedAt`), then removed by the plugin's cleanup; a project is
  archived, and deleted only by an administrator with its key typed as confirmation.
- Limits: title 300 characters, description and comment 50,000, 50 labels per project, 20 statuses, 20 assignees
  per task, 10 labels per task.

## 5. Permissions

- `tasks:use`: see and work in the projects the account is a member of, create a project (becoming its admin).
- `tasks:admin`: every project, including private ones, and the plugin's settings.
- Project roles on top: `viewer` reads; `member` creates and edits tasks and comments, edits its own comments;
  `admin` also manages members, statuses, labels, archives the project and deletes tasks and others' comments.
- A project that is not `private` is readable by every `tasks:use` holder (role `viewer`), and only members write.
- A project, task, comment or key the account may not see answers 404, never 403, in every route, command, tool,
  event and notification, so a key cannot be probed.
- Assignees and mentions must be able to see the project; naming someone who cannot is 400 `invalid_field`.

## 6. API

Base `/api/v1/qcli/tasks`. Lists are paginated as everywhere (`page`, `size`, answer `{ items, total }`), with
`q`, `sort` and the filters named. Errors use the servers' error shape.

| Route | What |
|---|---|
| `GET /projects`, `POST /projects`, `GET/PUT/DELETE /projects/{key}` | projects (`?archived=`); `POST /projects/{key}/archive`, `/unarchive` |
| `GET/PUT /projects/{key}/members` | members (the whole list is saved) |
| `GET/POST /projects/{key}/statuses`, `PUT/DELETE …/{id}` (`?moveTo=`), `PUT …/order` | the workflow |
| `GET/POST /projects/{key}/labels`, `PUT/DELETE …/{id}` | labels |
| `GET /projects/{key}/board` | the board: statuses in order, each with its first 50 tasks by rank and its total; `GET /projects/{key}/board/{statusId}?page=` for more |
| `GET /tasks` | the list across the projects the account sees: `project`, `status`, `category`, `assignee` (`me`), `reporter`, `label`, `priority`, `due` (`overdue`, `today`, `week`, `none`), `parent`, `q` |
| `POST /tasks`, `GET/PUT/DELETE /tasks/{ref}` | a task (`ref` is `RB-42` or the id) |
| `POST /tasks/{ref}/move` | `{ statusId, before?, after? }`: status and place on the board in one write |
| `POST /tasks/bulk` | `{ refs (at most 200), set: { statusId?, priority?, addAssignees?, removeAssignees?, addLabels?, removeLabels?, dueAt? } }`; answers per task |
| `GET/POST /tasks/{ref}/comments`, `PUT/DELETE …/{id}` | comments |
| `GET /tasks/{ref}/activity` | the history |
| `PUT/DELETE /tasks/{ref}/watch` | watch or stop watching |
| `GET /my-work` | section 8 |
| `GET /people?project=&q=` | who can be assigned or mentioned in a project (id, name), for pickers |

## 7. Live updates and concurrency

- Events on the server's bus, declared in the catalog, audience = the people who can see the project (a filter
  per recipient, as the flows events do; never the permission alone): `task:created`, `task:updated`,
  `task:moved`, `task:deleted`, `task:commented`, `task:project-changed`. Fields: `projectKey`, `ref`, `taskId`,
  `actor`, `version`, and for `updated` the changed field names, never the values.
- The Console board and list listen and re-read what changed; a card being dragged is not replaced under the
  pointer.
- A move reads the neighbours' ranks at write time; if `before` or `after` no longer exist in that status the task
  goes to the end. Two people moving the same card: the later write wins and both boards converge on the event.
- Lists and the board are cached through the server cache (`getOrCreate`, tag `tasks:project:<id>`, 10 s) and
  invalidated by the plugin's own writes, per the one caching rule.

## 8. My work

One inbox per person, owned by this plugin, open to other plugins.

- `GET /my-work?kind=&page=&size=` answers items `{ kind, id, title, subtitle, url, dueAt, priority, state,
  source, createdAt }`, newest and most urgent first; counts per kind in `totals`.
- Kinds of this plugin: `assigned` (open tasks assigned to me), `due` (due within 3 days or overdue),
  `mentioned` (unread mentions), `watching`.
- **Providers.** A plugin registers a My work provider with the tasks plugin's shared service
  (`tasks.myWork.register({ source, kinds, list(user, query), count(user) })`). The flows plugin registers one
  when the tasks plugin is mounted: kind `approval`, one item per waiting flow task the person may act on, linking
  to the Approvals page. A provider that fails or takes more than 2 s is left out of the answer and named in
  `unavailable`; the rest still answers.
- The Console shows My work as the first tab of the Tasks page and as a count on the menu item. Without the tasks
  plugin, flows keeps its own Approvals tab exactly as today.

## 9. Flows

Without the tasks plugin none of this exists and flows behaves as today.

- **Steps** (registered by the tasks plugin through the flows plugin's step extension point, so they appear in the
  builder only when both are mounted): `tasks.create` (project, title, description, assignees, labels, priority,
  due; output the task ref and id; sets `source: flows`, `sourceRef: <runId>`), `tasks.update` (ref, fields),
  `tasks.move` (ref, status by name), `tasks.comment` (ref, body), `tasks.wait` (ref, until status name or
  category `done`, timeout port). All take templates. A flow needs `tasks:use` among its granted permissions, and
  the step acts as the flow's service identity, which must be a member of the project (a project admin adds the
  flow as a member of kind `flow`, shown in the members list; this adds the member kind `flow` to section 4).
- **Trigger** `trigger.task` on `task:created`, `task:moved` (to a status or category) or `task:commented`, with a
  project filter; the run's input is the task (fields a member may see).
- **Approvals in My work**: section 8.
- The flows plugin's own waiting step, its store, routes and permission do not change.

## 10. Notifications

Through the notifications service, to the Console bell and the person's messaging channels: assigned to you,
mentioned, a comment on a task you watch or are assigned to, status changed on a watched task, due tomorrow,
overdue (the last two from one daily job at 08:00 in the server's time zone, registered with the jobs plugin when
it is mounted). A person never gets a notification for their own action. Each kind can be turned off per person
in their notification settings. Texts in the 11 languages.

## 11. Terminal, commands and MCP

- The server registers the command tree `todo` (so `server exec`, scripts and agents use the same verbs):
  `todo ls` (my open tasks; `--project`, `--all`, `--status`, `--label`, `--assignee`, `--pending`, `--completed`,
  `--overdue`), `add`, `edit`, `done`, `toggle`, `rm`, `show`, `move`, `assign`, `comment`, `board`, `projects`.
  All take `--json` and `--yes`; output v2 (tables, key-values).
- The web plugin `@qodalis/cli-todo` (web-cli#246): local mode unchanged; `todo use server|local`; in server mode
  the same commands call the routes above; `todo push` moves the local list into a personal project; local tasks
  are never deleted silently; tab completion for keys and project names.
- MCP tools: `tasks_my_work`, `tasks_list`, `tasks_get`, `tasks_create`, `tasks_update`, `tasks_move`,
  `tasks_comment`, `tasks_projects`. They follow the same permissions and the read-only switch.

## 12. Console page

Module `tasks`, built with the kit, the Console's tokens and the shared form components (Save is disabled while
the form is invalid; every list has a pager kept in the URL).

- Tabs: **My work**, **Board**, **List**, **Projects**.
- Board: a project picker kept in the URL, columns per status with a count, cards (key, title, priority,
  assignees, labels, due in relative words, subtask count), drag between and inside columns with the keyboard
  too (a card can be moved with a menu: status and position), "Load more" per column, quick add at the top of a
  column.
- List: the filters of `GET /tasks` in the URL, columns the person can sort, row selection with a bulk bar.
- Task drawer (its own URL, `?task=RB-42`): title and description editable in place (the shared markdown editor),
  fields on the right, subtasks, comments with mentions, history, a link to what created it.
- Projects: the list, and per project the settings (members, statuses with drag to reorder, labels, archive).
- Empty states say what to do next; a project nobody may write to shows why.
- The flows module's tab label becomes Approvals (section 3).

## 13. Health, settings, storage of large texts

- Health: nothing of its own; its database is listed by the databases plugin.
- Settings (plugin options and the Console's plugin settings): `allowProjectCreation` (`everyone` with
  `tasks:use`, or `admins`), `deletedTaskDays` (30), `defaultStatuses` (the list of section 4).
- Descriptions and comments are stored as written; the Console renders markdown through the shared sanitising
  renderer, never as HTML from the server.

## 14. Order of work

1. This spec reviewed; then the Node plugin with shared JSON vectors (ranks, key and number allocation,
   permission matrix, the move rules, the My work merge), reviewed independently before the ports.
2. Python and .NET ports judged by the vectors.
3. The Console module.
4. The `todo` server mode in web-cli.
5. The flows meeting points (steps, trigger, My work provider, the Approvals wording) on all three servers.
6. Docs pages and the AI guide; `qd init` needs no change.

Each of 1-5 ends with a whole-suite run and a live check on the three demos. The work goes on its own branch
after `feature/flows` is released, since step 5 builds on released flows code.

## 15. Decided (2026-12-26)

1. The flows waiting step is called **Approvals** in every text a person reads; identifiers keep their names.
2. Every `tasks:use` holder may create projects; the setting `allowProjectCreation: admins` restricts it.
3. A project that is not private is readable by every `tasks:use` holder and writable by its members.
4. Subtasks are one level deep in the first version.

The build starts on the branch `feature/tasks`, stacked on `feature/flows` and rebased onto `develop` once flows
is released. Steps 1-4 of section 14 do not need flows; step 5 does.

## 16. Rules from the review of the Node core (2026-12-26)

- **Model additions.** `QcliTasksTasks.deletedAt`; a table `QcliTasksMentions` (`id`, `taskId`, `commentId` null,
  `userId`, `byId`, `at`, `readAt`) behind My work's `mentioned`.
- **403 and 404.** An account with neither `tasks:use` nor `tasks:admin` gets 403 from every route. For an account
  with one of them, anything it cannot see is 404. One exception, unavoidable while keys are unique on the
  server: creating a project with a key that exists answers 409 `key_taken` whether or not the caller can see
  that project.
- **Every status change is a move.** Whatever changes a task's status (the move route, a PUT with `statusId`,
  bulk, a status deleted with `moveTo`) publishes `task:moved` with `fromStatusId`, `toStatusId`, `fromCategory`,
  `toCategory`, and bumps the task's `version`; a change of a status's category publishes `task:moved` for no
  task (the board re-reads on `task:project-changed`) but still sets or clears `completedAt` and bumps versions.
- **Writes check the status inside their transaction.** A task written into a status that was deleted meanwhile
  is refused with 409 `conflict`; no task ever points at a status that does not exist, on either store.
- **Ranks are planned inside the write transaction**; a tie after a concurrent renumbering is retried once, never
  a 500. Ranks compare ordinally (binary collation on every dialect, ordinal string comparison in code).
- **Mentions are checked when added.** Only the mentions an edit adds must be able to see the project; a mention
  already in the text stays valid when that person later loses access (and they get no further notifications).
- **Bulk** applies each change to the task's current version (no `expectedVersion`), each task checked and
  answered on its own.
- **Cache tags.** Lists across projects carry the one tag `tasks:lists`, dropped by any task write; boards and
  per-project lists carry `tasks:project:<id>`. The key includes the asking account.
- **The user directory** is read through the server cache (30 s, dropped on the users plugin's user and group
  events), never once per row.
- **Unknown body fields** are ignored, as in the other plugins.
- **Vectors** include rank pairs across the upper/lower-case boundary.
