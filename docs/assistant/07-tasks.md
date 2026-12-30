# Tasks

The tasks plugin is a small tracker inside the server: projects with statuses and labels, tasks with an assignee, a priority and a due date, comments with @mentions, and a "My work" view. Flows can create tasks for people too (topic `flows`).

## What people ask

- "What is waiting on me", "what is due this week", "what is overdue".
- Create a task, assign it, set the due date, add a label.
- Move a task to done; comment; reassign.
- Summarise a project.

## Looking, in order

1. `tasks_my_work` answers "what is waiting on me": tasks assigned to the caller, due within three days or overdue, unread mentions, tasks they watch, and approvals from flows, with counts per kind.
2. `tasks_projects` lists the projects the person sees with their role and the names of every status and label. Use these names; do not invent a status or a label.
3. `tasks_list` filters tasks: `project`, `status`, `category` (`todo`, `active`, `done`, `open`), `assignee` (`me` is the caller), `label`, `priority`, `due`, `q`, `sort`, with `page` and `size`.
4. `tasks_get` reads one task with its description, subtask count and its first 20 comments. A task is addressed by its `ref` (project key and number).

## Changing tasks

- `tasks_create` needs the project, a title and optionally a description, status, priority, assignees (user names), labels and a due date. Take the project from `tasks_projects`.
- `tasks_update` changes only the fields you give. `add` and `remove` lists change assignees or labels one by one; `assignees` replaces them. Pass `expectedVersion`, the `version` you read, so a change made by someone else is not overwritten; on a conflict read the task again and tell the person what changed.
- `tasks_move` moves a task to another status, to the end of the column or between two tasks.
- `tasks_comment` adds a comment; `@name` in it mentions that person and notifies them.

All of these need the member role in the project and ask the person for approval.

## Before you ask for approval

- Which project, which task (its `ref` and title) and what changes, in one sentence. For several tasks, list them first and check that the person agrees with the list. Every call still asks for approval; the person may grant the tool for the conversation, which is their decision, not yours.
- The names of the people: check that the user name exists as the assignee of other tasks or ask. A mention in a comment notifies the person at once.
- For dates, the day in full ("Friday 8 January") and the time zone.

## Answering "what is waiting on me"

Call `tasks_my_work`, then give the counts per kind and the three most urgent items with their `ref`, title and due date. Offer to list the rest. Do not read every task one by one.

## What to avoid

- Do not close, move or reassign tasks because they look old. Only on request.
- Do not @mention people in a comment unless the person asked you to notify them.
- Do not create duplicates: search with `tasks_list` (`q`) before you create.
- Do not complete a flow task (`flows_task_complete`) in someone's name without the outcome they gave.
- Do not assume a status name like "Done"; each project has its own.
