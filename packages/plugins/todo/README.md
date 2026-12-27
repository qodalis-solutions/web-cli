# @qodalis/cli-todo

Manage a task list with due dates in the Qodalis CLI.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-todo.svg)](https://www.npmjs.com/package/@qodalis/cli-todo)
[![license](https://img.shields.io/npm/l/@qodalis/cli-todo.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/cli-todo
```

Or install it at runtime in a running terminal:

```bash
pkg add todo
```

## Usage

Register `todoModule` with your terminal.

```typescript
import { todoModule } from '@qodalis/cli-todo';

// Angular (template)
// <cli [modules]="[todoModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(todoModule)];

// React
<Cli modules={[todoModule]} />

// Vue
<Cli :modules="[todoModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(todoModule);
```

Tasks are saved in the CLI state store, so they survive page reloads. The module also adds tab completion of task IDs for `edit`, `done`, `toggle` and `rm`.

The plugin has two modes. In **local mode** (the default) the list lives in this browser. In **server mode** the same commands work on the tasks plugin of a connected server (see [Server mode](#server-mode)). Switching is always your choice: `todo use server` or `todo use local`.

Server mode comes with the module (`todoModule`, or `pkg add todo`): it registers the plugin's own processor and `CliTodoServerExtensionProcessor`. A host that registers only `CliTodoCommandProcessor` gets the local plugin and nothing else (no `todo use`, no `todo push`; a stored mode is ignored). The server options below are read only in server mode: in local mode `todo add Call mom -a lot` saves "Call mom lot", as before. The mode and the server are kept per browser and shared by its tabs.

What differs in local mode from the plugin without server mode: `todo ls` accepts raw input (free words are still refused with "Command not found: todo ls <words>", exit -1, but the message is the plugin's own: no hint lines, quotes and flags dropped); the commands `use`, `push`, `show`, `delete`, `get`, `move`, `assign`, `comment`, `board` and `projects` exist and fail in local mode with exit 1 and a message naming `todo use server` (before: "Command not found", exit -1); `todo` help lists them; completion offers `server` and `local` after `todo use`. Nothing else changes (the state gets new keys only after server commands).

## Commands

`todo`. Running `todo` alone prints the help.

| Command | Aliases | Description |
|---|---|---|
| `todo ls` | `list` | List tasks with a done/total count |
| `todo add <text>` | | Add a task |
| `todo edit <id> [text]` | | Change a task's text, due date or both |
| `todo done <id>` | `complete` | Mark a task as done |
| `todo toggle <id>` | | Switch a task between done and pending |
| `todo rm <id>` | `remove` | Remove a task |

| Flag | Alias | Applies to | Default | Description |
|---|---|---|---|---|
| `--pending` | | `ls` | `false` | Show only pending tasks |
| `--completed` | | `ls` | `false` | Show only completed tasks |
| `--overdue` | | `ls` | `false` | Show only overdue tasks |
| `--due` | | `add`, `edit` | | Due date; `none` removes it (`edit` only) |
| `--all` | `-a` | `rm` | `false` | Remove every task (always asks for confirmation) |

Due dates: `today`, `tomorrow`, `yesterday`, a day name (`monday` to `sunday`, the next one after today), `next week` (7 days), `next month`, or `YYYY-MM-DD`. Overdue tasks are shown in red and completed tasks are struck through.

```bash
todo add Buy groceries
todo add Submit report --due=tomorrow
todo add Pay rent --due=2026-03-15
todo ls --pending
todo edit 3 Buy organic groceries
todo edit 3 --due="next week"
todo edit 3 --due=none
todo done 1
todo toggle 2
todo rm 3
todo rm --all
```

## Server mode

Needs a server that is connected to the terminal, has the tasks plugin and gives your account the permission `tasks:use`. Requests use the signed-in session of that server.

| Command | Description |
|---|---|
| `todo use` | Print the mode |
| `todo use server [name]` | Switch to server mode. Without a name: the only connected server, or a list to pick from (several). The server is checked first (the tasks plugin must be there and the account must have access); on failure the mode stays as it is |
| `todo use local` | Back to the local list |
| `todo push` | Copy the local list into a project (see below) |
| `todo ls [text]` | Your open tasks, soonest due first; free words search the title and description |
| `todo add <title>` | Add a task |
| `todo edit <ref> [title]` | Change a task |
| `todo done <ref>` | Move a task to the first `done` status of its project |
| `todo toggle <ref>` | Done to the first `todo` status, anything else to done |
| `todo rm <ref>` | Delete a task (asks; `--yes` skips) |
| `todo show <ref>` | The task with its description and comments |
| `todo move <ref> <status>` | Move a task to a status (name matched ignoring case, spaces, dashes and underscores) |
| `todo assign <ref> @user ...` | Add assignees (`--only` replaces them) |
| `todo comment <ref> <text>` | Add a comment (`@name` mentions a person) |
| `todo board [KEY]` | The columns of a project with their counts, side by side when the terminal is wide |
| `todo projects` | Your projects (`--archived` includes archived ones) |

`show`, `move`, `assign`, `comment`, `board` and `projects` exist only in server mode; in local mode they fail and name `todo use server`.

| Option | Applies to | Description |
|---|---|---|
| `-p`, `--project KEY` | `ls`, `add`, `board`, `push` | The project (without it, `add` and `board` use your only project) |
| `-a`, `--assignee @user` | `ls`, `add`, `edit` | Filter (`ls`, default me) or assign. `edit`: `-a +@ann -@bob` |
| `-l`, `--label name` | `ls`, `add`, `edit` | Filter or label. Repeat or separate with commas; `edit`: `-l +ui -bug` |
| `--status name` | `ls`, `add`, `edit` | A status of the project |
| `--priority` | `ls`, `add`, `edit` | `none`, `low`, `medium`, `high`, `urgent` (also `p1`..`p4`, `0`..`4`) |
| `--due` | `ls`, `add`, `edit` | `add`/`edit`: a day (see below). `ls`: `overdue`, `today`, `week` or `none` |
| `--all` | `ls` | Every task of the projects you see, not only yours and the open ones |
| `--pending`, `--completed`, `--overdue` | `ls` | Open tasks, done tasks, open tasks past their day |
| `--page N`, `--size N` | `ls`, `projects` | Paging; the output says "N of TOTAL" |
| `--json` | all | Print the answer as JSON |
| `--yes` | `rm`, `push` | Do not ask |

An unknown option is an error (exit code 1). Tasks are addressed by ref (`DEMO-12`, any case).

**Due dates are calendar days.** In server mode `--due` is sent exactly as typed and the server resolves it in its tasks time zone: `today`, `tomorrow`, `yesterday`, a day name (`fri`, the next one after today), `+3d`, `-2d`, `+2w`, `YYYY-MM-DD` or an ISO date-time; `none`, `clear` or `-` (in `edit`) remove the date. What the server does not understand is shown as its own error. The output shows the day the server answered, and dates are labelled relative to the server's today (`today`, `tomorrow`, `in 3 days`, `yesterday (overdue)`); a task due today is not overdue and a done task never is. Against an older server that does not report its day, the terminal's own day is used. `--start` works the same way. In local mode the plugin keeps resolving the words itself (`next week`, `next month` too).

When the server cannot be reached (offline, signed out, no access, no tasks plugin, server error) the command fails with exit code 1 and a message that names `todo use local`. It never falls back to the local list.

### Push

`todo push [--project KEY] [--server name] [--yes] [--remove-local] [--resend]` copies the local list into a project of the server.

- **Who you are** is what the server says (`GET /sessions/current`, else the name from `/auth/me`), not the terminal's own user. The server account decides the personal project and the assignee: each pushed task is assigned to that account, so the pushed list shows in `todo ls`. If the server accepts no assignee there, the task is copied unassigned and the push says so.
- **Without `--project`** the push uses your personal project: a private project named `Personal` whose key comes from the account's name (upper-case letters and digits, accents dropped, a number added when the key exists). It is remembered per server and account and **read from the server before every push**: it is used only if it is private, not archived, and **its members list has an entry for your account itself (a user entry with your id) with the role admin**. A role you have as an administrator of the plugin, a membership through a group and the project's `member` flag do not count. If the check fails a new project is created; a project is never found by its name, and a key that exists is a clash. If the server does not say which account is signed in (no id), there is no personal project: push with `--project KEY`. `--project KEY` is used as asked and the server decides access.
- It lists the tasks and asks for confirmation (`--yes` skips). Completed local tasks go to the project's first `done` status, the others to its first `todo` status; due days are kept. Each copied task is marked with its ref, the server account and a fingerprint of the task, so a second push copies nothing twice.
- **One push at a time**: the whole run, questions included, holds a lock (Web Locks in the browsers that have them, so a closed tab never blocks anything; otherwise a mark in the state, stale after 2 minutes). A second push says another push is running. The local list is read again after every question, so tasks another tab pushed meanwhile are not copied.
- **A lost answer.** A task is marked "sent" before its request. If a later push finds it still marked (for this server and account, under 10 minutes old; other marks are ignored), it reads the project's tasks: exactly one match (same title, made by your account, created from the mark on, not claimed by another local task) is adopted; no match means the request never arrived, so the task is created again. With several matches, a single match that another local task claims, or a list that cannot be read, nothing is created: the task stays unpushed and is reported as "may already exist on the server"; `--resend` creates it anyway. A task the server refuses stays unpushed and is reported (exit code 1).
- The local list is never changed by the push itself. `--remove-local` shows what it will remove and removes **only the tasks that are unchanged since the push (text, done state and due day), that still exist on the server, and whose server task no other local task claims**; the others are kept and listed with the reason. It asks for confirmation; `--yes` answers it.

Tab completion in server mode offers the refs of your open tasks and project keys (kept for 30 seconds per server session, dropped by this plugin's own writes). Tab waits at most 1.5 seconds for the server; a request that fails or is slower is aborted and offers nothing.

Out of scope for now: sprints, time tracking (`timer`, `log`).

## Configuration

Set with `configure set todo.<key> <value>` or the interactive `configure` menu.

| Key | Default | Description |
|---|---|---|
| `showCompletedFirst` | `false` | List completed tasks before pending ones in `todo ls` |
| `confirmBeforeDelete` | `false` | Ask for confirmation before `todo rm <id>` |

## Documentation

https://cli.qodalis.com/docs/plugins/todo

## License

MIT
