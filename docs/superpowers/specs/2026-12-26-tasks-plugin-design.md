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

## 17. Rules from the review of the Node commands, tools and notifications (2026-12-27)

These override the earlier sections where they differ.

- **A due date is a calendar day.** `dueAt` has no time of day in this version. It is stored and answered as
  `YYYY-MM-DDT00:00:00.000Z`, which names the day and is not an instant; the same day is shown to everyone,
  whatever their time zone. Every input (routes, bulk, commands, tools, flow steps) accepts `YYYY-MM-DD` or an
  ISO date-time and keeps only the date part exactly as written (`2026-12-30T23:15-08:00` is 30 December). The
  relative words of the commands (`today`, `tomorrow`, a weekday, `+3d`) are counted from today in the tasks
  time zone.
- **The tasks time zone** is the plugin option `timeZone` (an IANA name; default: the server's zone). "Today" for
  overdue, for the due filters, for My work and for the reminders is the calendar day in that zone, and the
  reminders job is registered with that zone. A task is **overdue** when its day is before today and its status
  category is not done; a task due today is not overdue. `due=today` is the day equal to today, `due=week` is
  today up to today plus 6 days.
- **Reads never write.** `GET /tasks/{ref}`, `tasks_get`, `todo show` and every internal lookup leave the
  person's unread mentions as they are. Mentions become read only through `POST /my-work/mentions/read`
  (`{ refs }` or `{ all: true }`); the Console's task drawer calls it for the task it opens. The answer's
  `marked` counts only the caller's rows that changed.
- **Notifications never fail or delay a write.** They are sent after the write is committed and answered,
  without being awaited; reading the watchers and the user directory happens inside that step; each
  notification is sent in its own guard, so one that fails does not stop the rest; failures are logged.
- **One notification per person per request.** A bulk request tells each person once ("ann assigned you 12
  tasks", with the first refs), not once per task.
- **Reminders are one digest per person per day**: "2 tasks are due tomorrow, 1 is overdue", key
  `tasks.reminders:<userId>:<day>`, linking to My work; the digest of an earlier day is resolved when the new
  one is sent or when nothing is left to say. A task counts as overdue in the digest for 7 days. A deleted task,
  a task in a done status, a project the person can no longer see, a disabled account and an account without
  `tasks:use` are left out.
- **The reminders run once per day per deployment.** Before sending, the job inserts the day into
  `QcliTasksReminderRuns` (`day` primary key, `startedAt`); the copy whose insert fails because the row exists
  skips the run. Rows older than 30 days are removed by the same job. After downtime the job runs at its next
  time and does not catch up on missed days.
- **Switches and language.** This version has one switch per kind for the whole plugin (settings
  `notifyAssigned`, `notifyMentioned`, `notifyComments`, `notifyStatus`, `notifyDue`, `notifyOverdue`) and
  English texts. Switches per person and the 11 languages come when the server's notifications service has
  preferences per person; section 10's sentence about them waits for that.
- **The server's notifications service** (core, all three servers) keeps at most 200 items per recipient and
  500 that are addressed to everyone, instead of 500 in total, so one busy source cannot push out the
  server's own notices; it saves its file after a short pause (250 ms) and off the request, several changes in
  one write. It is still kept per copy of the server; a shared store is a later item.
- **People.** `GET /people?project=` answers everyone who can see the project: for a project that is not
  private, every enabled account with `tasks:use` or `tasks:admin`; for a private one, its members and the
  accounts with `tasks:admin`. The same set may be assigned and mentioned.
- **Commands.** An unknown option is an error (`unknown option --asignee`, exit code 1), never ignored. Status
  names are matched the same way in every command and tool (ignoring case, spaces, dashes and underscores).
  Every status change made by a command or a tool publishes `task:moved` and bumps the version, as the routes
  do.
- **Console page.** The plugin declares the Console module `tasks` (`group: operations`, `order: 25`,
  `permission: tasks:use`, `widgets: []`, search `/list?q=`) and ships the built module in its package, as the
  flows plugin does.

## 18. Due words in the API (2026-12-27)

Found while building the terminal's server mode: only the server commands understood `tomorrow`, so a client
had to count the day in its own time zone, against section 17.

- **`dueAt` takes the same texts everywhere**: `POST /tasks`, `PUT /tasks/{ref}`, the bulk route, the MCP tools
  `tasks_create` / `tasks_update` and the commands. Besides `YYYY-MM-DD` and an ISO date-time it accepts, ignoring
  case and surrounding spaces: `today`, `tomorrow`, `yesterday`, a day of the week (`fri`, `friday`: the next
  one after today, so on a Friday it is in 7 days), and an offset `+3d`, `-2d`, `+2w` (up to 4 digits). Words
  are counted from today in the tasks time zone. The answer always carries the resolved day
  (`YYYY-MM-DDT00:00:00.000Z`). `null` clears the date; the words `none`, `clear` and `-` stay a command-line
  convenience and are not accepted by the API (400). Any other text is 400 `invalid_field` with the field
  `dueAt`.
- One function resolves the text in the service; the commands and tools pass the text through and no longer
  resolve it themselves. The shared vectors gain a section `dueTexts` (now, time zone, text, expected day or
  error).
- The terminal plugin sends what the person typed and shows the day the server answers.
- `GET /my-work/count` also answers `timeZone` (the tasks time zone, IANA name) and `today` (`YYYY-MM-DD`), so
  a client can label days ("today", "overdue") the way the server counts them.
- **`startAt` takes the same words as `dueAt`**, resolved the same way; the shared `dueTexts` cases apply to both.
- **The status filter matches names like the commands do.** `GET /tasks?status=`, the tool `tasks_list` and `todo ls --status`
  compare a status name with the commands' matcher: case is ignored, and spaces, dashes and underscores are one
  separator (`in-progress` and `IN_PROGRESS` find "In progress"; `inprogress` does not, as the `statusTargets`
  vectors say), in both stores, for one project or across projects. A status id still matches exactly.
- **Personal projects.** A client that keeps a "personal" project for someone (the terminal's `todo push`)
  must only reuse a project that is private and where the account is itself a member with the role admin;
  being an administrator of the plugin (`tasks:admin`) does not make another person's project one's own. The
  project answer therefore says how the caller got the role: `role` (as before) and `member` (true when the
  account or one of its groups is in the members list).

## 19. Flows and tasks together (2026-12-27)

Sections 8 and 9 stay; this section decides what they left open. Neither plugin depends on the other: each
finds the other's shared service when the server starts (in either mounting order) and does nothing when it
is absent.

- **Who registers what.** The tasks plugin registers the steps `tasks.create`, `tasks.update`, `tasks.move`,
  `tasks.comment`, `tasks.wait` and the trigger `trigger.task` through the flows plugin's step and trigger
  extension points (step group "Tasks"). The flows plugin registers the My work provider (`source: flows`,
  kind `approval`) with the tasks plugin.
- **Who a step acts as.** A step acts as the flow: a caller of kind `flow` with the flow's id, its name as the
  display name, and the permissions granted to the flow. Without `tasks:use` among them the step fails with
  `forbidden` (`requires tasks:use`). The flow sees a project only when it is a member (member kind `flow`,
  subject id = the flow id, role member or admin; a viewer flow can read and wait, not write). `tasks:admin`
  granted to a flow works as for an account. History, reporter and comment author show the flow ("Flow:
  <name>"); a task created by a step has `source: flows`, `sourceRef: <runId>`, and the drawer links to the
  run. Members of kind `flow` are added and removed by a project admin in the project's members list (the
  picker offers flows the person may read); deleting a flow removes its memberships.
- **Step failures.** Not found (or not visible to the flow), forbidden, invalid field and a version conflict
  that remains after one retry fail the step with the error code in the step's error, so the flow's own error
  handling (retry, error port) applies. `tasks.update` and `tasks.move` apply to the task's current version.
- **`tasks.wait`** does not poll: it waits on the task's events (`task:moved`, `task:updated`, `task:deleted`)
  with the flows plugin's event waits. Ports: `out` when the task reaches the status (name, by the one
  matcher) or the category asked for (default category `done`), at once when it is already there; `timeout`
  after the given time; `deleted` when the task is deleted. The output is the task.
- **`trigger.task`.** Config: `on` (one or more of `created`, `moved`, `commented`), `project` (key; required),
  for `moved` an optional `toStatus` (name) or `toCategory`. It fires only when the flow is a member of the
  project. The run's input is `{ event, task, comment? , actor }`, the task as a member sees it.
  **No self-triggering:** a change made by a step of a flow never starts a run of that same flow; changes made
  by other flows do, and a chain of flows started by task events stops at depth 5 (the event carries the depth;
  the sixth is dropped and logged).
- **Approvals in My work.** One item per waiting flow task the person may act on: `kind: approval`, `id` the
  flow task id, `title` the task's title, `subtitle` the flow name, `url` the Console's Approvals page for that
  task, `dueAt` its deadline when it has one, `source: flows`. The count is in `totals.approval` and in
  `total`. Acting on it happens in flows' own page and routes, unchanged. `GET /my-work/count` invalidates on
  the flows events that open or close a flow task.
- **Console.** The Tasks page shows the kind "Approvals" in My work when the provider answers; the flow builder
  shows the "Tasks" steps and trigger from the step catalog (project picker from `GET /projects`, status
  picker from the project's statuses); the project's members editor offers flows. Texts in 11 languages.
- **Order of work:** Node, then this section as shared vectors where it is pure (trigger filter, self-trigger
  and depth rule, wait resolution), then Python and .NET, then the Console.

### 19.1 Decided after the review of the Node integration (2026-12-28)

- **Run data is guarded.** The flows plugin gains a generic run-data guard: a plugin registers
  `canSeeRunData(caller, flow)`; when any guard says no, the run's input, step inputs and outputs, errors' data
  and logs are left out of every answer (routes, tools, commands, events, exports) and the answer says
  `dataHidden: true`; status, times and step names stay. The tasks plugin's guard: the caller must be able to
  see every private project the flow is a member of (or hold `tasks:admin`). `flows:admin` does not bypass it.
- **Publishing a flow that is a member of projects.** A version of such a flow can be published (or the flow
  enabled, or its granted permissions changed) only by someone whose role in each of those projects is at least
  the flow's role there, or who holds `tasks:admin`; otherwise 403 `forbidden` naming the projects the person
  can see ("and N they cannot see"). The same generic hook in flows (`canPublish(caller, flow)`), registered by
  tasks. Adding a flow as a member still needs project admin and read access to the flow.
- **A failing trigger never harms the others.** A plugin trigger's `accept` that throws (no `tasks:use`, not a
  member, anything else) starts nothing for that flow, is logged and shown on the flow as its last trigger
  error; the event batch goes on. Validation of a flow with `trigger.task` or a `tasks.*` step warns when
  `tasks:use` is not among its grants and when it is not a member of the project it names.
- **Everything a run does to tasks acts as the flow.** Commands (`todo …`) and MCP tools executed by a step of
  a run use the flow caller (membership, "Flow: <name>", depth + 1), like the `tasks.*` steps. Calls a flow
  makes over HTTP with a token of its own are that token's account and are not tracked; the README says so.
- **Limits.** A flow creates at most 100 tasks per run and 1,000 per hour (options `flowTasksPerRun`,
  `flowTasksPerHour`; 0 = no limit); beyond that the step fails with `limit_reached`.
- **No duplicates on a retry.** `sourceRef` is `<runId>:<nodeId>:<visit>`; `tasks.create` looks it up in the
  create transaction and answers the existing task (index on `(source, sourceRef)`); the other steps are
  idempotent by content (a comment carries the same key). The steps honour the abort signal. The drawer links
  to the run named by the first part.
- **Access lost while waiting.** A `tasks.wait` whose flow can no longer see the task (membership removed,
  grant revoked, project made private) fails with `forbidden`; `deleted` is only for a deleted task. Removing
  a flow's membership or deleting the flow clears its parked waits.
- **Cheap prefilter.** A plugin trigger declares a synchronous `matches(event, config)` used before a flow is
  counted or admitted (overlap, rate), so events of other projects never use up a flow's slots.
- **Subscribers.** Flows with a plugin trigger are listed in `GET /events/subscribers` like other event
  triggers.

### 19.2 Decided after the review of the ports (2026-12-28)

- **Only a step's own create is deduplicated.** The lookup by `sourceRef` runs only for `tasks.create`, whose
  key is `<runId>:<nodeId>:<visit>`. A task created by a command or a tool that a step runs gets
  `source: flows` and `sourceRef: <runId>` and is never looked up: two `todo add` in one run make two tasks.
  The lookup runs after the project row is locked in the create transaction, so two copies of the server
  retrying the same step make one task.
- **The publish guard covers every way of running something that was not published as it is.** `canPublish`
  is also asked of the person who starts a run of a named version other than the published one, a draft or
  debug run, a run with mocks or overrides, and a replay with changes. Starting the published version
  unchanged (manually, by a trigger, by a schedule) needs no more than today.
- **Guards in a command run by a step.** The guards judge the person who started or published, never the
  flow's own memberships; the three servers do the same.
- **Order in a plugin trigger:** the synchronous prefilter first, then the event-permission check, then
  admission (overlap, rate), then `accept`.
- **Ending a flow's parked waits** (flow deleted, membership removed, grant revoked) ends all of them, however
  many, in pages.
- **A flow identity can only be made by the flows engine.** The servers mark it in a way a host's own
  authentication adapter or a request cannot produce.
- **Stale flow memberships are pruned.** Memberships of kind `flow` whose flow was deleted while the tasks
  plugin was not listening are removed once after start-up, as soon as the flows plugin says it is ready (its
  names contract gains an explicit "ready"), and again by the daily cleanup. A membership is removed only when
  flows answered successfully and did not return that id (ids asked in pages of 200); when flows is absent,
  not ready within 30 s, or the lookup fails, nothing is removed and the next cleanup tries again. Removing
  follows the path of a live flow deletion (membership rows, parked waits, cache tags).
- **The menu shows the My work count.** The Console's sidebar shows a badge on the Tasks entry through a
  generic module hook (`menuBadge`), refreshed on `task:*` and `flow:task-*`.
- **A flow's last trigger error** is shown in the Console on the flow's row and page.
