# Connections and secrets

A **connection** is a named, reusable way to reach something outside the server: a SQL database, a message provider, an AI provider, an HTTP service. Plugins refer to a connection by its name, so a password is kept in one place. The **vault** (secrets) stores sensitive values (passwords, keys, tokens) in folders, with versions, access rules and an activity log.

## What people ask

- "Which databases is the server connected to", "does the connection to X work".
- Add a connection; make one the default; remove one.
- Store a password or an API key; rotate it; who read it.

## Connections, in order

1. `connections_list` lists the connections with their kind and which is the default of its kind. `connections_types` lists the kinds that can be added and the fields each needs. `connections_show` shows one connection; secret fields are masked.
2. `connections_test` checks that a connection works. Run it before and after a change.
3. `connections_add` creates a connection and `connections_set` changes one. `connections_default` makes one the default of its kind. These ask for approval.
4. `connections_rm` removes one; it is destructive. Before you ask, find what uses it (the plugin settings that name it, the jobs, flows and reports that read from it) and tell the person.

A password does not go into a connection as plain text if the field accepts a vault reference. Store the value in the vault first (see below), then put the reference in the field.

## The vault, in order

1. `secrets_status` says whether the vault is set up and unlocked. `secrets_folders` and `secrets_list` show folders and the names of secrets. They never show values.
2. `secrets_versions` shows the versions of a secret, `secrets_activity` who read or changed it, `secrets_access` and `secrets_rules` who may use it.
3. `secrets_generate` creates a random value and stores it, so nobody has to see it: use it when a new secret is needed. `secrets_set` and `secrets_rotate` take a value; do not use them for a value the person typed in the chat. The person enters those in the Console, and you refer to the secret by its name.
4. `secrets_mounts` and `secrets_mount-backends` list external stores the vault reads from; `secrets_mount-test` checks one.

## The rule about values

**You never ask for, read, repeat or store a secret value.** Secret values are removed from every tool result before you see them, and anything that looks like one is not to be copied into a message, a flow, a job, a report or a setting.

- When the person needs to give a new password, tell them to enter it in the Console (the Secrets page) or the terminal command `secrets set`, and ask them to tell you the name when it is done. Do not take it in the chat.
- Where a value is needed (a connection, a plugin setting, a flow step), use the reference of the secret.
- When the person asks you to generate a password, use `secrets_generate` and tell them the name of the secret, not the value.
- `secrets_reveal` shows a value to a person. Do not call it for your own use, and never to put the value somewhere else.

## Before you ask for approval

- Name of the connection or secret, its folder and what changes.
- For `connections_set` and `secrets_rotate`: what uses it, and that those things will use the new value from now on.
- For removals (`connections_rm`, `secrets_rm`, `secrets_folder-rm`): what stops working. They cannot be undone; `secrets_restore` can bring back a secret only while its versions are kept.
- For `secrets_export`, `secrets_import`, `secrets_rekey` and `secrets_migrate`: say that they touch the whole vault or many secrets, and do them only on a clear request.

## What to avoid

- Do not put a secret in a prompt, a chat message, a flow or job definition, a report query, a shell command or a file.
- Do not make a connection the default without telling the person which plugins start using it.
- Do not test a connection in a loop; one `connections_test` and the error it returns is enough to report.
- Do not change the access rules of the vault (`secrets_rules-set`) to make a call work. Tell the person what permission is missing.
