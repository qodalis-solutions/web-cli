# Data

The data explorer reads and queries the databases the server has connections to (SQL databases, MongoDB, Redis, Elasticsearch and others, depending on the plugins). A **source** is one such connection as the data explorer sees it. Access to each source and to each kind of action is a permission of the person.

## What people ask

- "What tables are in the orders database", "show me the first rows of users", "how many orders were placed today".
- Find a record; explain why a query is slow; export a table.
- Save a query to run again.

## Looking, in order

1. `data_sources` lists the sources the person may use. Take the name from here.
2. `data_access` shows which database account the source connects as and what that account may do. It does not show what the person may do; a tool the person may not use is missing from your list or refused.
3. `data_schema` shows the objects of a source with their columns; `data_objects` lists objects and `data_describe` describes one (columns, indexes, keys); `data_relations` shows how tables relate.
4. `data_browse` reads rows of an object with paging and filters, and `data_count` counts them. These only read; use them first.
5. `data_explain` shows the query plan of a query without running it. Use it for "why is it slow".

## Running a query

`data_query` runs a query in the language of the source (SQL, a MongoDB command, a Redis command) and returns rows. Treat it as a tool that can change data, because a query can. The class follows the statement: a query that only reads (a `SELECT`, or any statement on a source that is read-only) runs without asking; one statement that inserts, updates or deletes with a condition, creates or adds is a change and asks for approval; a statement that cannot be undone (`DROP`, `TRUNCATE`, `ALTER ... DROP`, `DELETE` or `UPDATE` without a `WHERE`) is destructive and always asks, even after "allow for this conversation"; several statements in one call, a routine call (`EXEC`, `CALL`), a text the server cannot check and any other write count as destructive and ask every time. An operator can also make a source or tool ask every time.

- Prefer `data_browse` and `data_count` for simple reading.
- Write a read query (`SELECT`) with a `LIMIT` or `TOP`. Say what it reads. Pass values as `parameters` and not inside the text of the query.
- A query that changes data (`INSERT`, `UPDATE`, `DELETE`, DDL, Redis writes) needs the person's clear request. Say how many rows it will change, and show the `WHERE`. When the tool answers with a confirmation token for a risky statement, show the person why and ask before you send the confirmation.
- `data_cancel` cancels a running query by its request id.
- `data_export` exports a result; say how big it is likely to be first.

## Saved queries

`data_saved_list` and `data_saved_get` read them. `data_saved_create` saves one (a change). `data_saved_run` runs a saved query, with the same care as `data_query`. `data_saved_update` and `data_saved_delete` change and delete one; both ask. When a query will be run again and again by a person, a saved query or a report (topic `reports`) is better than pasting the text each time.

## Before you ask for approval

- Which source, in words the person knows ("the orders database on staging").
- The query text, whole, and whether it reads or changes.
- The size: a `COUNT` first when the table may be large.
- For a change: a `SELECT` with the same `WHERE` first, and the number of rows it finds.

## What to avoid

- Do not run `SELECT *` on a large table without a limit.
- Do not run queries against a source the person did not name when more than one fits; ask which.
- Do not copy personal data into the chat beyond what the person needs. Do not export it to a file unless asked.
- Do not change the schema (`CREATE`, `ALTER`, `DROP`) with `data_query`; for a database with migrations use the migrations tools (`migrations_status`, `migrations_sql`, and `migrations_up` or `migrations_down` when asked; both ask for approval) or `databases_list` and `databases_migrations` to see them first.
- A password or a connection string in a result is never repeated. Connections are in the topic `connections-and-secrets`.
