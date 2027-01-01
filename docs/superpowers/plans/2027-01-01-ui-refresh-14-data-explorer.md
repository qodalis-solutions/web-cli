# UI refresh, part 14: data explorer fixes

**Goal:** fix what a review of `packages/plugins/data-explorer` found in its console and one-shot commands, and use the new controls where they clearly help.

**Source of requirements:** `.superpowers/sdd/2027-01-01-ui-refresh-14-data-explorer/review-findings.md` (I1–I8, M1–M14, each with file:line, trigger and fix). This plan says which findings are done, in what order, and rules on the open choices. Where this plan and the findings differ, this plan wins.

## Global constraints

- Only files under `packages/plugins/data-explorer`. If a fix needs something from `packages/cli` or `packages/core` that is not exported, do not export it: implement locally and report.
- Every finding fixed gets a spec written first and seen failing (`src/tests/workbench.spec.ts` for the console, `automation-*.spec.ts` for commands). Existing specs that pinned a behaviour now called a bug are changed, not deleted.
- Every string that came from a server or from a paste goes through the plugin's `sanitize` before it reaches the terminal or history.
- Flags, arguments, exit values and captured/piped output of the one-shot commands do not change, except I1 (a statement that did not run is reported as not run) and I8.
- Texts a person reads use the plugin's translation helper with an English default; add the new keys to the language packs the plugin's spec (`translations.spec.ts`) checks.
- Commit per task. No attribution lines.

## Task 1: results and safety (I1, I2, I8, M9, M10, M11)

- I1: result set type gains `error?: string`. Console: when a refused answer carries `results`, draw the finished sets and messages as a successful run would, then each set with `error` as one line `✕ Not run: <first line of statement>` (or the failure text for the statement that failed), then the error. Automation `writeSet`: the same line in place of `(empty result set)`.
- I2: sanitise in `executeQuery` before history and `lastQuery` (keep `\n`); the typed-input filter uses the same unsafe set (C0 except `\n`, DEL, C1, bidi controls).
- I8: `--format ndjson --stdout --output ndjson` emits objects. Other formats with `--stdout --output ndjson` keep emitting strings.
- M9: one classifier. `looksLikeWrite` is removed in favour of `classifyQuery`; the console asks before a write on a source without `capabilities`, as automation does.
- M10: a backslash before a quote makes `classifySql` return undecided (counts as a write).
- M11: missing `rows` is an empty list, a missing time is left out, `rowCount` is sanitised.

Commit: `data explorer: a failed script shows what ran, history is sanitised, one write classifier (#272)`

## Task 2: the console's editor (I4, I5, I6, I7, M1–M5, M8)

- One function computes the screen rows of the input from the terminal's columns and the visible width of each line (wide characters count 2, prompt included); every move, clear and redraw uses it. `onResize` redraws the whole input. One `leaveInput()` moves below the last row before anything is written after the input (run, discard, meta command, quit).
- I6: a tab becomes four spaces.
- I7: a statement is complete when its text with comments and string contents removed (`stripSql`) ends in `;` and no `BEGIN`/`CASE` … `END` block is open. A line starting with `/*` is a query. Alt+Enter runs whatever is typed. Non-SQL sources keep their current rule.
- M1: Ctrl+C on an empty prompt prints the dim hint `\q or Esc to quit` and stays. Esc with text clears the input; Esc on an empty prompt quits.
- M2: printable keys and Enter typed while a query runs are kept and replayed when it ends; Ctrl+C still cancels the run and drops what was kept.
- M3: the unsent draft comes back when history navigation returns past the newest entry.
- M4: each prompt's width is measured from the string drawn.
- M5: Ctrl+U, Ctrl+K, Ctrl+W, Ctrl+Left/Right (and Alt+B/Alt+F), Left at column 0 goes to the end of the previous line, Right at the end goes to the next line.
- M8: a meta command's argument is the text after the command name, spacing kept.

Commit: `data explorer: the console's editor handles long lines, resize, tabs and statement ends (#272)`

## Task 3: the new controls (I3, M6, M7, M12, M14 file name)

- I3: `\run <name>` of a saved query with parameters asks with `context.reader.readForm('Parameters of <name>', fields)` (one field per parameter; number parameters are number fields; the saved value is the default; required when there is no default) and runs with the answers; cancel runs nothing. `runQuery`/`executeQuery` take `parameters`. A `missing_parameter` error gets a hint naming `\run`. The console's own key handling must be off while the form is open and back after it.
- M6: `\use <template>` prints the description and prefills the template's query. `\use` with no name opens `readSelect` over the templates.
- M7: `\history` opens `readSearch('History', …)` over the entries, newest first, one line each; Enter prefills the choice, Esc returns to the prompt. `\run` with no name opens `readSearch('Saved query', …)` over the saved names and runs the choice as `\run <name>` does. When output is captured (not interactive), both keep printing the list.
- M12: text columns of the console's result table are `truncate: 'end'` with a sensible `minWidth`, so one long value no longer turns the table into records; `\format json` shows full values (already there).
- M14: the export file name from `filename*=UTF-8''…` is percent-decoded and stripped of path separators and control characters.

Not done (rulings): M13 tabs for several statements — the tabbed view keeps only the chosen tab in scrollback, and a query console must keep every result; the other M14 items.

Commit: `data explorer: parameters form for saved queries, search over history and saved queries, templates prefill (#272)`

## Task 4: notes

`CHANGELOG.md` bullet under the unreleased section; the plugin's help text and `docs/ai/*.md` where a changed meta command or key is described.

Commit: `data explorer: changelog and help for the console changes (#272)`

## Checks

`npx nx test data-explorer --skip-nx-cache`, `npx nx lint data-explorer --skip-nx-cache`, `npx nx build data-explorer`. One at a time.

## Review focus

1. A 150-character line on an 80-column terminal: Home, Backspace, Up, Enter each leave the screen right.
2. Ctrl+C during a running query with keys typed ahead: the run is cancelled, nothing typed ahead runs.
3. The parameters form cancelled: no query sent, prompt back, keys work.
4. `SELECT 1; -- note` runs; `CREATE PROCEDURE … BEGIN … END;` runs once, whole.
5. A saved query whose text holds ESC sequences cannot change the screen through `\run`, `\history` or Up.
