# UI refresh, part 13: the built-in commands and plugins use the new controls

**Goal:** every place in the engine's own commands and in the plugins that still asks with a bare `readLine` loop uses the control made for it (part 11), where that makes the command better. No new control, no new option of a control.

**Spec:** issue #272; controls are described in `2027-01-01-ui-refresh-11-controls.md` (D0–D3). The API is `packages/core/src/lib/interfaces/input-reader.ts`: read it first and use only what it declares.

## Global constraints

- A command's flags, arguments, non-interactive path and results do not change. Only what the person sees while being asked changes.
- Every prompt still returns to the caller on cancel (`null`) exactly as before: same "cancelled"/"Aborted" message, same exit.
- Validation moves into the control (`validate`, `validateOnType` where the check is cheap and synchronous) and the hand-written "ask again" loops go away. The error texts stay the same strings (translated ones keep their keys).
- Texts a person reads go through the plugin's translation helper where the file already uses one; new keys get an English default and are added to the ten language packs only if that plugin's other keys are there.
- Login prompts (`login`, boot login, `su`, `passwd`'s current password) keep `Username:` / `Password:` as they are.
- Size: `pnpm size` must pass; `core` stays under 79,900 B. Nothing eager may import a lazy input mode.
- Specs model the real terminal: use `packages/cli/src/tests/press-key.ts` helpers where a spec types into a control; existing specs that answered line prompts are updated to answer the control, not deleted.
- Do not touch: `packages/cli/src/lib/view/*`, `packages/cli/src/lib/input/**`, `packages/cli/src/lib/services/cli-input-reader.ts`, `packages/panel`, the three wrappers, `apps/*`. If a control lacks something a task needs, do not add it: keep the old prompt for that site and report it.
- Never touch ports 4311, 4312, 8047. Never `pkill`; kill only your own Karma/Chrome by PID.

## Task 1: users plugin

Files: `packages/plugins/users/src/lib/module/first-run.ts`, `module/password-change.ts`, `processors/base.ts` (+ callers), specs in `packages/plugins/users/src/tests`.

- `first-run.ts`: one `readForm('Create the first account', fields, { submitLabel: 'Create' })` with `username` (required, same pattern and message), `email` (required, same pattern and message), `fullName` (optional), `password` (password field, the policy check as its validator), `confirm` (password field, "Passwords do not match." when it differs — only if a form field validator can see the other values; otherwise keep password and confirm as two `readPassword` calls after the form), `home` (optional; placeholder/hint says it defaults to `/home/<username>`; empty means the default). A failed creation prints the error and opens the form again, as the loop does now. Look at how `cli-add-user-command-processor.ts` builds its form and share what can be shared.
- `base.ts` `readValidated`: `readLine(prompt, { validate })`; drop the attempt loop when the control itself keeps the person on the prompt. An async `check` stays supported (if the control's validator is synchronous only, keep the loop for the async callers and use the control for the synchronous ones).
- `base.ts` `readNewPassword` and `password-change.ts`: new password with the policy as validator, retype with a validator that compares. Same final messages on cancel.

## Task 2: server-jobs and server plugins

- `packages/plugins/server-jobs/src/lib/processors/cli-jobs-command-processor.ts`, `server jobs edit`: the chain of "Press Enter to keep current value" line prompts becomes one `readForm('Edit job "<name>"', fields)` whose fields start from the job's current values, with the same per-field checks as validators and a select/confirm field where the value is one of a fixed set or a boolean. The review of changes and `Apply changes?` after it stay. Every value a server supplied still goes through `stripControlChars`.
- `packages/plugins/server/src/lib/linked/cli-server-link-processors.ts`: the remaining line prompts (username, name for this server, line ~260–290) take `validate` instead of a loop, where there is a loop. Nothing else.

## Task 3: the engine's own commands

- `packages/cli/src/lib/processors/configure/cli-configure-command-processor.ts`: `string` options ask with `default: currentValue` and the option's `validator` as `validate` (no `[current]` in the prompt text, no second validation error printed after the control accepted the value); `number` options pass `min`/`max` when the option declares them and use `slider: true` when both are declared and the range is at most 100 steps; `select` starts on the current value if the control has a default/initial option.
- `packages/cli/src/lib/processors/theme/cli-theme-command-processor.ts` (theme import, line ~530): the "paste JSON, empty line ends" loop becomes `readText('Theme JSON', { submit: 'ctrl-enter' })`. Check with a spec that a multi-line paste arrives whole.
- `packages/cli/src/lib/processors/system/cli-packages-command-processor.ts`: `pkg add` with no name — only if the processor already has a function that lists or searches available packages — opens `readSearch('Package', source)` and installs the chosen one; otherwise leave it and report.

## Task 4: sweep and notes

- Grep `reader.readLine(` across `packages` (not tests, not `input/`): for every remaining site write one line in the report — kept, and why.
- `CHANGELOG.md`: one bullet under the unreleased 3.7 section's controls part.
- `docs/ai/*.md` only if a changed command is described there by its prompts.

## Checks (focused, light)

`npx nx test users --skip-nx-cache`, `npx nx test server-jobs --skip-nx-cache`, `npx nx test server --skip-nx-cache`, `npx nx test cli --skip-nx-cache`, lint of the four projects with `--skip-nx-cache`, `npx nx build cli`, `pnpm size`. One suite at a time.

## Review focus

1. Cancel in the middle of a form leaves nothing created and prints the old cancel message once.
2. A password never appears in the answered row or in a validation message.
3. First run with the creation failing (duplicate name) shows the error and a fresh form, not a frozen prompt.
4. `configure` with a validator that rejects: the value is not stored and the person stays on the prompt.
5. A pasted theme JSON with newlines is one answer.
