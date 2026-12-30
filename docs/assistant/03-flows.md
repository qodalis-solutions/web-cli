# Flows

A flow is an automation the server runs: one trigger (by hand, an event, a schedule or a webhook) and steps that run commands, call HTTP APIs, publish events, send notifications, wait, branch, loop and ask people. Runs are durable: retries, waits and history survive a restart.

A flow has a **draft** (what is edited) and **published versions** (a run uses the version that was published when it started). Triggers start runs only for a flow that is published and enabled.

## What people ask

- "Every morning, send me the failed jobs", "when an event arrives, call this API", "ask a manager to approve, then continue".
- Show my flows; why did a run fail; run it again; stop it.
- Change a step of an existing flow.

## Writing a flow, in order

1. `flows_list` (filter with `q`) to see whether a similar flow exists. To change one, read it with `flows_export` (YAML) or `flows_get` (the draft and its `draftRevision`).
2. `flows_schema` gives the JSON Schema of a flow written as YAML, with the settings of every step type available now. `flows_steps` lists the step types with their config schema, ports and the permissions they need. Read both before you write; step types differ between servers and plugins.
3. Write the flow as YAML.
4. `flows_check_yaml` with the text. It returns `errors` with line, column, code and message and saves nothing. Fix the YAML and check again until `errors` is empty.
5. `flows_save_draft` with the `yaml` (or a `definition`) and the `name`, which must be the same as the name in the YAML. Ignore the sentence in the tool's description that goes on to publishing: you stop after the draft. For an existing flow pass `expectedRevision`, the `draftRevision` you loaded; if it fails with a conflict, read the flow again and re-apply your change.
6. Test the draft: `flows_run` with `draft: true`, an `input` and `wait: true`. This is a real run, not a simulation: its steps send messages, call APIs and change data. Tell the person what it will do before you ask, and use test input. Read the run with `flows_run_get`; when it failed or is stuck, `flows_run_explain` says why.
7. Stop here and show the person the YAML and the test result.

**Never publish without being asked.** `flows_publish` makes the draft a version that can run, and `flows_set_enabled` makes its triggers live. Do each only when the person says so. When the flow lists permissions, the publisher must hold all of them; tell the person which.

## Running and looking after flows

- `flows_runs` lists runs (filter by `flow` and `status`); `flows_stats` shows the health over 1h, 24h or 7d.
- `flows_run_trace` and `flows_run_explain` are for failed runs. `flows_run_retry` retries from the failed step; `flows_run_cancel` cancels an unfinished run.
- `flows_run`, with or without `draft`, is a real run. Without `draft` it runs the published version. Either way it may send messages or change data: say what it will do before you ask.
- `flows_tasks` lists the tasks a flow created for people; `flows_task_complete` completes one with an outcome. Complete a task for a person only when they told you which outcome.
- Custom actions (step types made without code): `flows_actions_list`, `flows_action_get`, `flows_action_test`, `flows_action_save`.

## Before you ask for approval

- Which trigger starts it, and how often. A schedule that fires every minute is almost never what the person wants.
- Which steps change things outside the server (HTTP calls other than GET, messages, commands) and which permissions the flow needs. Give the flow only the permissions its steps need.
- That the YAML passed `flows_check_yaml` and the draft ran once with test input.
- For `flows_import` (many flows, all or none; a flow with `enabled: true` is published at once): prefer `flows_save_draft` for one flow at a time.

## What to avoid

- Do not publish or enable because the flow "looks done". Ask.
- Do not delete a flow (`flows_delete`) or prune runs (`flows_runs_prune`) unless asked; both are destructive.
- A flow made from files or code (origin `code`) cannot be edited; `flows_duplicate` makes an editable copy.
- Do not put secret values in a flow. Use a vault reference or a connection (topic `connections-and-secrets`).
- Do not use a flow for one command on a schedule: that is a job (topic `jobs`).
