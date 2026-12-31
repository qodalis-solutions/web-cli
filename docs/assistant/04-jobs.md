# Jobs

A job runs something on a schedule or when an event arrives: a command, an HTTP request or a flow. The server keeps the history of every run. Jobs can come from code or files (read-only) or be defined at runtime (editable; every save is a version).

Use a job for one thing that recurs. Use a flow (topic `flows`) when there are several steps, branches, waits or approvals.

## What people ask

- "Run this command every night", "call this URL every five minutes", "run the flow when an event arrives".
- Which jobs exist, which are failing, when did one last run.
- Pause a job, run it now, stop a running one.

## Looking, in order

1. `jobs_list` shows jobs with their state and next run; `jobs_get` shows one; `jobs_history` shows the runs of one job and their output; without a job it lists the runs of every job (each has `jobId` and `jobName`), and `status` (`failed`, `completed`, `running`, `cancelled`, or timed out) filters them. "What failed lately?" is one call: `jobs_history` with `status: failed`.
2. `jobs_definitions_list` shows the jobs defined at runtime and `jobs_definitions_get` (with `yaml: true`) one definition and its revision. `jobs_definitions_versions` shows its earlier versions.

## Creating a job, in order

1. `jobs_definitions_schema` gives the schema of a job written as YAML and the kinds a job may run on this server (`command`, `http`, `flow` and the flow step types) with their settings. Read it first.
2. Write the YAML for one job. Put `enabled: false` in it: jobs are enabled by default, and a new job should not run until the person has seen it.
3. `jobs_definitions_check_yaml` returns the jobs it reads and the problems with line and column; nothing is saved. Repeat until there are none.
4. `jobs_definitions_save` with `yaml`. To change an existing job pass `expectedRevision`, the revision you read.
5. `jobs_definitions_test` runs the job once now, outside its schedule and history, and returns the run and its log. It does what the job does for real, so say what that is first.
6. Show the YAML and the test result. Enable the job only when the person asks (save it again with `enabled: true`, or use `jobs_resume` for a paused one).

## Controlling jobs

- `jobs_trigger` runs a job now as part of its normal history. `jobs_pause` and `jobs_resume` stop and restart its schedule.
- `jobs_cancel` cancels the run in progress (or queued) and keeps the schedule: the next run still happens. `jobs_stop` stops the job itself: its schedule ends until it is resumed, and its runs are cancelled. Both are destructive; to stop a run that hangs, use `jobs_cancel`.
- `jobs_definitions_delete` deletes a definition (the history stays); `jobs_delete_runs` deletes history. Both are destructive; do them only when asked.
- `jobs_definitions_export` and `jobs_definitions_import` move definitions between servers; import replaces by name.

## Before you ask for approval

- The schedule in plain words ("every day at 02:00 UTC"), and its time zone. Cron has five fields; the server's time zone may not be the person's.
- What a run does and what happens if two runs overlap or one is late.
- For a command job: the exact command line. Prefer a built-in command to a shell command.
- A timeout and what happens on failure; whether the person wants a notification (a flow can send one).

## What to avoid

- Do not enable a new job before it was tested and approved.
- Do not trigger a job to "see what happens" when it sends messages, deletes data or calls someone else's API.
- Do not edit a job that comes from a file or code (origin `file` or `code`); change the file, or ask the person.
- Do not store passwords in the job definition. Use a connection or a vault reference.
