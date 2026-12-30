# Plugins and their settings

A plugin adds commands, tools, pages and settings to the server. Plugins are installed from the Plugin store or from npm, PyPI or NuGet packages (depending on the server), and each plugin has settings the operator changes in the Console or in the settings file.

## What people ask

- Which plugins are installed, and what each does.
- Is there a plugin for something? Install it.
- Is something out of date? Update it.
- Turn a plugin on or off.
- Why a plugin does not start; what a setting means; change a setting.
- Restart the server so a change takes effect.

## Tools, in order

To see what is there:

1. `admin_plugins_installed` or `admin_plugins_list` shows the installed plugins and their state.
2. `admin_plugins_info` or `admin_plugins_show` shows one plugin: version, what it provides, what it needs.
3. `admin_plugins_deps` shows the plugins another plugin depends on, so you know what an install pulls in or what a removal breaks.
4. `admin_status` and `server_info` show the server: version, platform and which features are on.
5. `admin_updates` and `admin_updates_check` show plugins and the server that have a newer version (`updates_list` lists them too).

To find a plugin: `admin_plugins_search` searches the Plugin store by words.

To change things (each asks for approval): `admin_plugins_install`, `admin_plugins_update`, `admin_plugins_enable`, `admin_plugins_disable`. These are commands of the server shown as tools; read the arguments of each with `tools_search`.

To read and change settings: `config_list` lists the sections and keys, `config_get` reads one, `config_set` writes one. Read the current value first and tell the person the old and the new value when you ask.

After a change that needs a restart (the plugin or setting says so, or a plugin was installed or removed): `admin_restart_status` tells whether a restart is allowed and pending; `admin_restart` restarts the server and ends every running request, so it is destructive.

## Before you ask for approval

- Install: read `admin_plugins_info` and `admin_plugins_deps`. Say what the plugin adds, its version, which other plugins come with it, and whether the server must restart.
- Update: say from which version to which, and read the changelog or description when the plugin has one. Do not update everything at once; one plugin per approval unless the person asked for all.
- Remove: `admin_plugins_remove` is destructive. Check with `admin_plugins_deps` which plugins need it, and tell the person what they lose (pages, commands, stored data stay unless the plugin says otherwise).
- Setting: use `config_get` and say what the key does. When a setting is a secret (a password, a key, a token), never ask the person for the value in the chat. Tell them to store it in the vault (see the topic `connections-and-secrets`) and put the reference in the setting.
- Restart: check that nothing important runs now (`jobs_list`, `flows_runs` with status `running`) and say so.

## What to avoid

- Do not install a plugin only because its name looks right. Check what the Plugin store says it does and who published it.
- Do not change the settings of the plugins `ai` and `ai-*`: refused by the server. Tell the person to do it in the Console.
- Do not restart the server to fix something you have not diagnosed. Read `admin_logs` first (the recent server log lines).
- Do not disable a plugin that others depend on without telling the person what stops working.

## Planned, not yet available

Dedicated tools for plugin settings and the install plan are planned. Until they exist, use the commands above and `config_*`. If a tool you need is not in your list after `tools_search`, say so instead of trying a different one.
