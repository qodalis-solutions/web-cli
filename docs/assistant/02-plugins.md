# Plugins and their settings

A plugin adds commands, tools, pages and settings to the server. Plugins are installed from the Plugin store or from npm, PyPI or NuGet packages (depending on the server), and each plugin has settings the operator changes in the Console or in the settings file.

## What people ask

- Which plugins are installed, and what each does.
- Is there a plugin for something? Install it.
- Is something out of date? Update it.
- Remove a plugin.
- Why a plugin does not start; what a setting means; change a setting.
- Restart the server so a change takes effect.

## Tools, in order

To find and look at a plugin in the Plugin store:

1. `plugins_search` searches the Plugin store by words. Each result says whether it can be installed on this server and why not when it cannot.
2. `plugins_info` shows one plugin: its versions, what each version needs, who published it, whether it is installed.
3. `plugins_installed` lists only what is installed from the Plugin store (not the plugins built into the server; `server_info` names every loaded plugin): version, state (loaded, waiting for a restart, needs configuration, failed) and whether an update exists. `updates_list` lists every update, also of the server itself.

To plan a change, before anything is asked of the person:

4. `plugins_plan` with `action` set to `install`, `update` or `remove` shows what the change does to the other plugins: what is installed or updated with it, what is already there, which plugins need it, and the conflicts. It changes nothing. When the plan has conflicts or dependents, say so and stop, unless the person decides otherwise.

To change things (each asks for the person's approval, and the approval shows the plan):

5. `plugins_install` installs a plugin with the plugins it requires. `withDependencies` false installs it alone.
6. `plugins_update` updates one installed plugin. It is refused when another plugin needs the current version; `force` overrides that, and only the person may decide it.
7. `plugins_remove` removes a plugin. It is destructive and cannot be undone: a conversation approval never covers it, so it is asked every time. `force` removes it even when other plugins need it.

A plugin installed, updated or removed this way takes effect after a restart. Say so. `admin_restart_status` tells whether a restart is allowed and pending; `admin_restart` restarts the server and ends every running request, so it is destructive.

Other commands of the server shown as tools remain: `admin_plugins_deps` (the dependency graph), `admin_plugins_enable` and `admin_plugins_disable` (turn a plugin's commands on or off), `admin_status` and `server_info` (the server's version, platform, features and loaded plugins). Read the arguments of each with `tools_search`.

## Settings

- `plugins_settings_get` reads the settings of a plugin as `<section>.<key>` with the value, the default and the type. A secret setting shows only that it is set: `{ "secret": true, "set": true }`. The value is never returned and you cannot read it.
- `plugins_settings_set` changes one or more settings in `values`, keyed `<section>.<key>`; `null` resets a setting to its default. Read the current value first and tell the person the old and the new value when you ask.
- A secret setting (a password, a key, a token) takes only a reference to a secret of the vault, written `secret://<name>`. A plain value is refused. Never ask the person for the value in the chat: tell them to store it in the vault (see the topic `connections-and-secrets`), then set the reference.
- The settings of the plugins `ai` and `ai-*` are refused by the server. Tell the person to change them in the Console.
- `config_list`, `config_get` and `config_set` reach the same settings by provider and section; use the `plugins_settings_*` tools for a plugin.

## Before you ask for approval

- Install: run `plugins_search`, then `plugins_info`, then `plugins_plan`. Show the person the plan: the plugin and its version, which other plugins come with it, who published it, and that the server must restart. Install only after they agree.
- Update: say from which version to which, and what changes in the plan. Do not update everything at once; one plugin per approval unless the person asked for all.
- Remove: check `plugins_plan` with `remove` for the plugins that need it, and tell the person what they lose (pages, commands; stored data stays unless the plugin says otherwise).
- Setting: say what the key does, the old value and the new one. For a secret, say which vault secret it will point to.
- Restart: check that nothing important runs now (`jobs_list`, `flows_runs` with status `running`) and say so.

## What to avoid

- Never install a plugin because its name looks right. Check what the Plugin store says it does and who published it, and whether the publisher is verified. A plugin the server marks as blocked is not installed by a different route.
- Do not install, update or remove without showing the plan to the person first.
- Do not pass a secret value in `values`. Use a `secret://` reference only.
- Do not change the settings of the plugins `ai` and `ai-*`.
- Do not restart the server to fix something you have not diagnosed. Read `admin_logs` first (the recent server log lines).
- Do not remove a plugin that others need without telling the person what stops working.
- If a plugin tool is not in your list after `tools_search`, the person's permissions do not include it (installing needs `plugins:install`, settings need `config:read` or `config:write`). Say so instead of trying a different tool.
