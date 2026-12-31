# Reports

A report is a saved definition: parameters, datasets (queries against a data source) and blocks (tables, charts, text). People run it, export it (csv, json, html, svg, xlsx, pdf, png) or have it sent on a schedule. Reports come from code or files (read-only) or are made in the Console or through tools (origin `ui`, editable).

## What people ask

- "Show me last week's sign-ups as a table and a chart."
- "Send this report every Monday by email."
- Run a report with other dates; export it as PDF or Excel; change a column.
- Which reports exist.

## Looking, in order

1. `reports_list` (filter with `q` or `category`) finds reports; `reports_get` shows one definition with its parameters, datasets and blocks.
2. `reports_run` runs it and returns the status, the numbers and the first rows of each dataset. Pass `params` (a date range as a preset such as `last-7-days`, or `{ from, to }`) and `timeZone` (IANA; the default is UTC).
3. `reports_export` runs it and exports it in a format, and answers a signed download link that works without signing in: tell the person that the link opens the data for anyone who has it. A format only a worker makes (pdf, png) answers a run id; read it with `reports_run_status` until it is done.
4. `reports_runs` lists earlier runs; `reports_origins` shows where the report definitions come from.

## Making or changing a report, in order

1. `reports_providers` shows the kinds of data a dataset can read; `reports_sources` shows the sources the person may use, with the query language and what each supports. Take the source from this list.
2. `reports_schema` gives the tables and columns of a source. Use real table and column names from it.
3. Write the definition: `id`, `title`, `parameters`, `datasets`, `blocks`. For a report from the visual builder model, `reports_compile` turns the model into the query it runs (it only converts; nothing runs). An unknown data provider or source is answered with the valid names: use them.
4. `reports_preview` runs the definition without saving it (at most 200 rows per dataset). Read the result and check it against what the person asked; fix and preview again.
5. `reports_create` saves it as a UI report. To change one: `reports_get`, change the definition, `reports_update` with the full definition including the `version` you read. A stale version fails: read again and re-apply.
6. Run the saved report once with `reports_run` and show the person the result.
7. Stop. Add a schedule only when asked.

Smaller edits to the definition have their own tools (`reports_datasets_add`, `reports_blocks_add`, `reports_params_add` and the edit, move and remove ones); prefer the full update when you change several things.

## Schedules

`reports_schedules` lists the schedules of a report. `reports_schedule_create` adds one: a name, a `cron` of five fields, a `timeZone`, `params`, `formats` and a delivery (`kind: "messaging"`, a channel and recipients). `reports_schedule_update` changes one; `reports_schedule_delete` deletes one. Before you ask: the cron in plain words, the time zone, the recipients, the formats, and that the report will run on its own from then on. Create a schedule `enabled: false` first when the person wants to check it.

## Before you ask for approval

- The dataset queries only read. A report must never contain a query that changes data.
- Parameters have sensible defaults, so the report runs without input.
- The person has seen a preview or a run with real numbers.
- Recipients of a schedule are the ones the person named, not guessed.

## What to avoid

- Do not delete a report (`reports_delete`) or its schedules unless asked; it deletes its runs too and is destructive. A code report cannot be deleted.
- Do not run `reports_schedule_run` or `reports_schedules_run` to test a schedule that sends to real people.
- Do not put secret values or passwords in a query or a parameter.
- Do not export a report with personal data unless the person asked for that export.
