# Commands

Everything the server can do from the terminal is a command: `flows run`, `jobs list`, `cache clear`, `docker ps` and so on. Every command is also a tool for you, named after the command path with underscores: the command `flows runs list` is the tool `flows_runs_list`, and `cache clear` is `cache_clear`. The person's permissions and the audit log are the same as when they type the command in the Console terminal.

## What people ask

- "Clear the cache", "show the Docker containers", "what is the status of the server", "list the notifications".
- "Which commands are there for X?"

## Finding the right tool

1. Think of the area and call `tools_search` with its name and a verb ("cache clear", "docker containers", "events"). It returns names and descriptions (the arguments are in the tool once it is in your list), and adds the tools to your list for the next step.
2. Read the description and the schema. Pass only arguments the schema lists, with the types it gives.
3. Prefer a dedicated tool over a command when both exist: `flows_list` and `jobs_list` give structured results, and the plugin tools of an area (topics `flows`, `jobs`, `reports`, `data`, `tasks`, `messaging`) are written for you.

## Examples of areas with command tools

- Server: `server_info`, `admin_status`, `admin_logs`, `admin_clients`, `notifications_list`, `attention`.
- Cache and events: `cache_stats`, `cache_keys`, `cache_get`, `cache_clear`; `events_stats`, `events_list`, `events_types`, `events_publish`, `events_replay`.
- Databases and migrations: `databases_list`, `databases_stats`, `migrations_status`, `migrations_up`.
- Docker: `docker_ps`, `docker_logs`, `docker_stats`, `docker_inspect`, `docker_restart`, `docker_stacks`.
- Content, weather and others: `content_stats`, `weather_current`, `weather_forecast`, `http_get`, `http_post`.
- Files on the server: `fs_list`, `fs_stat`, `fs_read`, `fs_mkdir`, `fs_write`, `fs_delete`.

These are examples; the list depends on the plugins installed, so use `tools_search` and not this list.

## Classes

Each tool has a class that decides whether the person is asked: reading tools run at once (unless the operator set them to ask), changing tools ask, destructive tools ask and a conversation-wide grant never covers them. As a rule: `list`, `show`, `get`, `stats`, `status`, `logs` read; `create`, `set`, `add`, `start`, `enable` change; `rm`, `delete`, `prune`, `kill`, `stop`, `restart`, `down`, `purge` destroy or interrupt something. When unsure, call it as a change and say what it does.

## Before you ask for approval

- The exact command and arguments in words ("remove the container `web-2` and its anonymous volume").
- What it affects: how many items, which environment, whether it can be undone.
- For a restart or a stop of a service people use right now: who will notice.

## What to avoid

- Do not use `http_get` or `http_post` to reach addresses inside the server's network on a guess. Ask which address and why.
- Do not call a tool with arguments you invented to see what happens.
- Do not run several destructive commands in one turn on one approval; each needs its own.
- Do not use the shell (topic `shell`) for something a command or tool already does.
- Do not run commands that change the settings of the assistant (`config_set` on the plugins `ai` and `ai-*`); the server refuses them.
