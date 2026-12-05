# Docker plugin: design and contract

Issues: cli-server-node#90, cli-server-python#95, cli-server-dotnet#115.

A server plugin that manages Docker containers, images, compose stacks, volumes and networks through the Docker
Engine API, from the Qodalis Console (a page) and from the terminal (commands), in the three servers. This file is the
contract: the three servers and the Console module must match it. The Node implementation is the reference for
anything this file leaves open (exact command output, wording); its fixtures and expected transcripts are copied by
the Python and .NET ports.

## 1. Packages and identity

| | |
|---|---|
| Plugin id | `docker` |
| Node | `@qodalis/cli-server-plugin-docker` (`cli-server-node/plugins/docker`) |
| Python | `qodalis-cli-server-plugin-docker` (`cli-server-python/plugins/docker`, package `qodalis_cli_docker`) |
| .NET | `Qodalis.Cli.Plugin.Docker` (`cli-server-dotnet/plugins/docker`) |
| Console module | `@qodalis/console-module-docker` (`qodalis-console/modules/docker`) |
| Title, icon | `Docker` (the same in every language), `🐳` |
| Console page | id `docker`, group `operations`, order 20, permission `docker:read`, widgets `['overview']` |
| REST prefix | `/api/v1/qcli/docker` |
| WebSocket | `/ws/v1/qcli/docker/exec` (also `/ws/qcli/docker/exec`) |
| Load order | default (50) |

Engine client: Node `dockerode`, Python `aiodocker` (or `docker` when aiodocker cannot do a part), .NET
`Docker.DotNet`. A plain HTTP client against the Engine API is fine where the library gets in the way.

The plugin is opt-in: no server enables it by default and the demo servers enable it only when the environment
variable `QCLI_DOCKER_ENDPOINT` is set (its value is the endpoint).

## 2. Settings (config provider `docker`, section `settings`)

| Key | Type | Default | Meaning |
|---|---|---|---|
| `endpoint` | string, required | none | The default host: `unix:///var/run/docker.sock`, `tcp://host:2375`, `tcp://host:2376` (TLS when a certificate is set or the port is 2376), `https://host:2376`. No default on purpose: the socket is root-equivalent, so the host states it. Without it the plugin reports "needs configuration". |
| `tlsCa`, `tlsCert`, `tlsKey` | string | none | Paths of PEM files for the default host |
| `tlsVerify` | boolean | true | Verify the engine's certificate |
| `hosts` | json | `{}` | More hosts: `{ "<name>": { "endpoint": "...", "tlsCa": "...", "tlsCert": "...", "tlsKey": "...", "tlsVerify": true } }`. Names match `^[a-z0-9][a-z0-9-]{0,31}$`; `local` is reserved for the default host. Invalid entries are dropped and logged. |
| `readOnly` | boolean | false | Refuse every change (see 6) |
| `hide` | string[] | `[]` | Containers nobody sees |
| `protect` | string[] | `[]` | Containers that can be read but not changed |
| `timeoutSeconds` | number (1-120) | 15 | Timeout of one Engine API call (not of streams, pulls or exec) |
| `composeRoots` | string[] | `[]` | Folders whose compose files may be shown (see `GET /stacks/:name`). Empty: no compose file is ever read. |
| `allowUnprotected` | boolean | false | Serve callers that are not signed in (a server without the users plugin's protection). Off: see section 6. |

A pattern of `hide`/`protect` is a container name with `*` wildcards (`postgres*`, case-sensitive, matched against
the name without the leading `/`) or `label:<key>` / `label:<key>=<value>`. Settings are read on each call (no
restart needed) except hosts and TLS, which apply to new connections.

The default host is named `local`. Every route takes `?host=<name>` and every command `--host <name>`; an unknown
name is 404 / `Error: unknown Docker host: <name>`.

## 3. Permissions

| Permission | Description (catalog text) |
|---|---|
| `docker:read` | See Docker containers, images, stacks, volumes, networks, logs and stats |
| `docker:manage` | Start, stop and restart containers and stacks, pull images |
| `docker:exec` | Run commands inside containers |
| `docker:admin` | Remove containers and images, prune, create and remove volumes and networks |

Group `Docker`. The route gate maps GET to `read` and other methods to `write` by the longest declared path, so the
routes are laid out by permission:

| Path | read | write |
|---|---|---|
| `/api/v1/qcli/docker` | `docker:read` | `docker:manage` |
| `/api/v1/qcli/docker/exec` | `docker:exec` | `docker:exec` |
| `/api/v1/qcli/docker/admin` | `docker:admin` | `docker:admin` |

The WebSocket needs `docker:exec` (checked by the plugin where the server has no table for it).

Commands: the root `docker` needs `docker:read`; each sub-command adds the permission of its row in section 5.

## 4. REST API

All answers are JSON. Errors are `{ "error": "<text>" }`:

- 400 invalid input (`Error` text says what), an ambiguous container reference
- 403 `the Docker plugin is read-only` (any change while `readOnly`)
- 404 unknown host, container, image, volume, network, stack, operation
- 409 `container <name> is protected` (a change to a protected container), or the engine's own conflict message
- 502 `cannot reach Docker at <host name>: <message>` (connection refused, timeout, TLS failure)
- other engine errors: the engine's status and `message`

A container reference (`:id`) is a full id, an id prefix of at least 3 characters or a name. More than one match is
400 `more than one container matches <ref>`. Hidden containers do not exist for any route or command (404, left out
of lists, counts and stacks). Ids of other objects follow the engine's rules.

### Shapes

```
Host        { name, endpoint, default, reachable, error?, version?, containers?, running? }
            endpoint is shown without credentials or key paths
Container   { id, shortId (12 chars), name, image, imageId, state, status, health, createdAt,
              ports: [{ ip?, private, public?, type }], stack, service, labels, protected }
            state: created|running|paused|restarting|removing|exited|dead
            status: the engine's text ("Up 2 hours"); health: healthy|unhealthy|starting|null
            stack/service: labels com.docker.compose.project / .service, or null
ContainerDetail = Container + { command: string[], env: string[], mounts: [{ type, source, destination, rw }],
              networks: [{ name, ip, gateway, mac }], restartPolicy, startedAt, finishedAt, exitCode,
              restartCount, platform }
            env values whose name contains password, passwd, secret, token, key, credential or auth
            (any case) are replaced by "••••••"
LogLine     { stream: "stdout"|"stderr", time?, text }
Stats       { id, name, cpuPercent, memoryBytes, memoryLimitBytes, memoryPercent, netRxBytes, netTxBytes,
              blockReadBytes, blockWriteBytes, pids }
Image       { id, shortId, tags: string[], sizeBytes, createdAt, containers, dangling }
Stack       { name, state: running|partial|stopped, containers, running, services: string[],
              workingDir, configFiles: string[] }
Volume      { name, driver, mountpoint, createdAt, labels, stack, inUse }
Network     { id, shortId, name, driver, scope, internal, createdAt, subnets: string[], containers,
              stack, builtin }                      builtin: bridge, host, none
Operation   { id, kind: "pull"|"stack-pull", title, state: running|done|failed, startedAt, finishedAt?,
              progress: { current, total }|null, message?, error?, user?, host }
Event       { time, type, action, id, name, attributes }
```

Times are ISO 8601 UTC (`2026-12-04T10:15:00Z`, whole seconds; log lines keep the engine's fraction), `null` when the
engine sends its zero time. Sizes are bytes.

### Read (`docker:read`)

| Route | Answer |
|---|---|
| `GET /hosts` | `{ hosts: Host[], readOnly }` (each host is probed with a 3 s timeout, in parallel) |
| `GET /info` | `{ host, version, apiVersion, os, kernel, arch, cpus, memoryBytes, name, storageDriver, rootDir, containers: { total, running, paused, stopped }, images }` |
| `GET /df` | `{ host, images: U, containers: U, volumes: U, buildCache: U }`, `U = { count, sizeBytes, reclaimableBytes }` |
| `GET /events?since=<seconds, default 3600, 1-86400>&limit=<default 200, 1-1000>` | `{ host, events: Event[] }` newest first |
| `GET /containers?all=<true|false, default true>&stack=<name>` | `{ host, containers: Container[] }` sorted by name |
| `GET /containers/:id` | `{ host, container: ContainerDetail }` |
| `GET /containers/:id/logs?tail=<default 100, 1-2000>&since=<ISO time>&timestamps=<bool, default true>` | `{ host, lines: LogLine[] }` oldest first; a TTY container's lines are all `stdout`; a line longer than 16 KB is cut and ends with `…` |
| `GET /stats?ids=<comma list, default every running container>` | `{ host, at, stats: Stats[] }` (two engine samples per container, at most 10 containers at a time; ids are resolved against one container list and de-duplicated; more than 100 ids is 400 `too many ids (100 at most)`) |
| `GET /images` | `{ host, images: Image[] }` newest first |
| `GET /stacks` | `{ host, stacks: Stack[] }` sorted by name |
| `GET /stacks/:name` | `{ host, stack: Stack, containers: Container[], composeFile: { path, content }|null }` |
| `GET /volumes`, `GET /volumes/:name` | `{ host, volumes: Volume[] }`, `{ host, volume: Volume }` |
| `GET /networks`, `GET /networks/:id` | `{ host, networks: Network[] }`, `{ host, network: Network, containers: [{ id, name, ip }] }` |
| `GET /operations`, `GET /operations/:id` | `{ operations: Operation[] }` (the last 50, newest first), `{ operation }` |

`composeFile` is the first of the stack's `com.docker.compose.project.config_files`, or `null`. The label is written
by whoever created the container (an image can carry it), so it is never trusted: the file is read only when the
host is a unix socket, the path is absolute and ends in `.yml` or `.yaml`, its real path (symlinks resolved) lies
under the real path of one of `composeRoots`, and it is a regular file of at most 256 KB (checked on the open file,
reading at most that many bytes). Anything else is `null`, without an error.

### Manage (`docker:manage`)

| Route | Answer |
|---|---|
| `POST /containers/:id/start|stop|restart|kill|pause|unpause` | `{ ok: true, container: Container }`. An action that is already true (start a running container) is `ok`. |
| `POST /images/pull` body `{ image }` | 202 `{ operation: Operation }`; the pull runs in the background |
| `POST /stacks/:name/start|stop|restart` | `{ ok, results: [{ container, ok, error? }] }` (protected containers are reported with the 409 text and the others still run; `ok` is false when any failed) |
| `POST /stacks/:name/pull` | 202 `{ operation }` (pulls each distinct image of the stack) |

An image without a tag gets `:latest`. At most 5 operations run at once (one more is 409 `too many operations are
running (5 at most)`); an operation whose engine stream ends without a result, or is silent for 120 s, fails. A running operation publishes `docker:operation` on the event bus (data: the
Operation, audience: `docker:read`) on each state change and at most once a second while progress changes.

The Engine API has no compose: `stacks start|stop|restart|pull` work on the stack's existing containers through the
Engine API on any host. Creating and updating a stack from a compose file (`up`), and `down` of a stack whose file
is known, run the `docker compose` CLI on the server's machine: section 12.

### Exec (`docker:exec`)

`POST /exec/:id` body `{ command: string[], user?, workdir?, timeoutSeconds? (default 30, 1-300) }` →
`{ exitCode, stdout, stderr, truncated }` (each stream capped at 1 MB; on timeout the answer is 504
`{ error: "the command did not finish in <n> s" }`; the Engine API cannot kill an exec, so the process may keep
running in the container, which the docs say). The exit code is read once the engine reports the exec as no longer
running (polled for up to 2 s).

`WS /ws/v1/qcli/docker/exec?host=&container=&cmd=&user=&cols=&rows=&ticket=`: an interactive session with a TTY.
`cmd` defaults to a shell: `/bin/sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'`. The message
protocol is the one of `/ws/v1/qcli/shell` in the same server (input, resize, output, exit), so a client written for
the shell socket works. Closing the socket ends the exec. A browser cannot read the status of a refused upgrade, so once the caller is
authenticated and has `docker:exec` the server accepts the socket, and any refusal after that (unknown host or
container, a protected container, read-only mode, a container that is not running, an unreachable engine) is sent as
one `{ "type": "error", "message": "<the REST error text>" }` message followed by a normal close (1000). Missing
sign-in or permission close as the shell socket does (its codes).

### Admin (`docker:admin`)

| Route | Answer |
|---|---|
| `DELETE /admin/containers/:id?force=<bool>&volumes=<bool>` | `{ ok: true }` |
| `POST /admin/containers/prune` | `{ removed: string[], reclaimedBytes }` (hidden and protected containers are never pruned: the plugin removes the stopped ones itself, one by one) |
| `DELETE /admin/images/:id?force=<bool>` | `{ ok: true, untagged: string[], deleted: string[] }` |
| `POST /admin/images/prune` body `{ all?: bool }` | `{ removed: string[], reclaimedBytes }` (`all`: every unused image, not only dangling) |
| `POST /admin/volumes` body `{ name, driver?, labels? }` | 201 `{ volume }` |
| `DELETE /admin/volumes/:name?force=<bool>` | `{ ok: true }` |
| `POST /admin/volumes/prune` | `{ removed, reclaimedBytes }` |
| `POST /admin/networks` body `{ name, driver? (bridge), internal?, subnet? }` | 201 `{ network }` |
| `DELETE /admin/networks/:id` | `{ ok: true }` (a builtin network: 409 `<name> is a built-in network`) |
| `POST /admin/networks/prune` | `{ removed }` (the plugin removes the unused custom networks itself and leaves those a hidden or protected container is attached to, running or not) |
| `POST /admin/stacks/:name/down` | `{ ok, removedContainers: string[], removedNetworks: string[], errors: string[] }` (stops and removes the stack's containers, then the networks labelled with the project; a stack with a protected container, running or not, is refused whole with 409; when the stack has hidden containers they and the stack's networks are left alone) |

## 5. Commands

Root `docker` (prints the hosts and a short summary of the default host, then the sub-commands). Every command takes
`--host <name>` and, where it prints data, `--json` (one text block: the REST answer's JSON, indented by 2).
Destructive commands confirm with flag `yes` (`--yes`, `-y`) as the aws plugin does. Output v2 throughout (typed
tables with status tones, key-value panels, progress); the conventions of `cli-server-node/docs/output-v2-commands.md`
apply (errors start with `Error: `, exit code 1).

| Command | Permission | Notes |
|---|---|---|
| `docker hosts` | read | table: name, endpoint, state, version, containers |
| `docker ps [--all] [--stack <name>]` | read | running containers unless `--all`; table: name, image, state (status tone), status, health, ports, stack |
| `docker inspect <container>` | read | panels: container, ports, mounts, networks, environment |
| `docker logs <container> [--tail <n>] [--since <10m|2h|ISO>] [--timestamps] [--follow]` | read | `--follow` streams until aborted (stream route only) |
| `docker stats [container] [--watch]` | read | table; `--watch` refreshes the same block (by id) every 2 s until aborted |
| `docker start|stop|restart|kill|pause|unpause <container...>` | manage | one line per container; exit 1 if any failed |
| `docker rm <container...> [--force] [--volumes] [--yes]` | admin | confirms |
| `docker exec <container> <command...> [--user <u>] [--workdir <dir>] [--timeout <s>]` | exec | prints stdout, then stderr as a warning-toned block; the command's exit code is the exit code |
| `docker exec <container>` (no command), or `docker exec -it <container> [command...]` (`--interactive`/`-i`, `--tty`/`-t`, `-it`) | exec | opens an interactive session in the terminal (section 11) on the exec WebSocket; the default command is the shell of section 4 |
| `docker images` | read | table: repository:tag, id, size (bytes), created, used by |
| `docker pull <image>` | manage | progress block until done |
| `docker rmi <image...> [--force] [--yes]` | admin | confirms |
| `docker images prune [--all] [--yes]` | admin | confirms |
| `docker stacks` | read | table: name, state, containers, services |
| `docker stacks show <name>` | read | containers table, then the compose file as a code block when available |
| `docker stacks start|stop|restart|pull <name>` | manage | |
| `docker stacks up <name> [--file <path>] [--pull]` | admin | section 12; progress block with the compose output until done |
| `docker stacks down <name> [--volumes] [--yes]` | admin | confirms; section 12 |
| `docker stacks rm <name> [--yes]` | admin | removes the compose file of a stack that is down; confirms |
| `docker compose ...` | | `compose` is an alias of `stacks` (`docker compose up shop`) |
| `docker volumes` / `volumes inspect <name>` | read | |
| `docker volumes create <name> [--driver <d>]` / `rm <name...> [--force] [--yes]` / `prune [--yes]` | admin | rm and prune confirm |
| `docker networks` / `networks inspect <name>` | read | |
| `docker networks create <name> [--driver <d>] [--internal] [--subnet <cidr>]` / `rm <name...> [--yes]` / `prune [--yes]` | admin | rm and prune confirm |
| `docker system info` / `system df` | read | key-value panel / table with reclaimable sizes |
| `docker system events [--since <1h>] [--follow]` | read | table; `--follow` streams |

Commands and routes share one service: a command never calls the REST route, both call the same functions, so the
rules of sections 2, 4 and 6 hold for both.

## 6. Security rules (routes, commands, WebSocket and MCP tools alike)

- Sign-in: the socket is root-equivalent, so unless `allowUnprotected` is on, a call without a signed-in caller
  (a server that is not protected) is refused everywhere: routes 403 `the Docker plugin needs a protected server
  (sign-in); see its allowUnprotected setting`, commands the same text after `Error: `, MCP tools the same error,
  the WebSocket closes 4401 `login required`.
- A signed-in caller always needs the permission, also on a server that is not protected (a users plugin without
  `protectServer`): a plugin socket with a `permission` refuses a principal that lacks it (4403), whatever the
  server's protection.
- With `allowUnprotected`, a call without a signed-in caller that changes something (any non-GET route, and the exec
  socket) is refused when it carries an `Origin` header whose host is not the request's own host: 403 /
  close 4403 `cross-site requests are refused`. A browser page on another site can then not drive the plugin.
- The `log` and `message` of a `stack-up` operation go to a caller without a principal only when `allowUnprotected`
  is on.
- `readOnly`: every change is refused (403 / `Error: the Docker plugin is read-only`), including exec.
- Hidden containers do not exist. Protected containers: any change (actions, rm, exec, prune, stack actions on them)
  is refused with 409 / `Error: container <name> is protected`; reads work.
- Every change is recorded in the audit log when the server has one: event `docker.<object>.<action>`
  (`docker.container.restart`, `docker.image.pull`, `docker.exec.run`, `docker.exec.session`, `docker.stack.down`,
  `docker.volume.create`, `docker.containers.prune`, ...), `username`/`actor` the caller, `target`
  `docker:<host>/<kind>/<name>`, `details` a short sentence, `properties` `{ host, ... }`. The command of an exec
  is recorded; its output is not. Failures are recorded with `properties.error`, and so are changes refused by
  read-only mode or protection.
- Hidden containers also stay out of events: an event of another type that names a hidden container in its
  attributes is dropped.
- An open exec session ends (close 4401 `permission removed`) when its user loses `docker:exec`, as the shell
  socket does. Its `exit` message carries the exec's real exit code.
- A plugin socket cannot take the server's own paths (events, shell, logs).
- Error texts never contain file-system paths of TLS files: a TLS file that cannot be read is `cannot read the TLS
  files of <host>`.
- Nothing the plugin answers contains TLS key paths' contents, registry credentials or unmasked secret-like env values.
- Reads never require more than `docker:read`; the Console hides what the viewer cannot do, the server enforces it.

## 7. MCP tools

Besides the tools generated from the commands, a provider `docker` with structured tools (JSON results, the REST
shapes): `docker_list_containers` (all?, stack?, host?), `docker_inspect_container`, `docker_logs` (tail, since),
`docker_stats`, `docker_list_images`, `docker_list_stacks`, `docker_system_info` (read-only hint, `docker:read`);
`docker_start`, `docker_stop`, `docker_restart` (`docker:manage`); `docker_exec` (`docker:exec`, destructive hint).
No remove or prune tools.

## 8. Console page

One page with tabs: Containers, Stacks, Images, Volumes, Networks, System. A host picker when there is more than one
host; an unreachable host shows the 502 text and a retry button. Actions the viewer lacks the permission for, and
every change when `readOnly`, are not shown.

- Containers: table (name, image, state badge, status, health, ports, stack, CPU and memory from `/stats`, refreshed
  every 5 s while the tab is visible), a search field, a "show stopped" switch, row actions (start, stop, restart,
  pause/unpause, kill, remove with a confirm). A container opens a detail view: summary, ports, mounts, networks,
  environment; Logs (tail, follow by polling `since`, wrap, copy); Stats (CPU and memory line charts built from the
  polled samples); Exec (an xterm terminal on the WebSocket, with `docker:exec` only) and a one-off "Run command".
- Stacks: list with state; a stack shows its containers, the compose file, and start/stop/restart/pull/down.
- Images: table, pull (a field and the operation's progress, updated from `docker:operation` events with polling of
  `/operations/:id` as the fallback), remove, prune.
- Volumes, Networks: table, create, remove, prune.
- System: info, disk usage with reclaimable sizes, recent events.
- Overview card: running/total containers of the default host and the number of unhealthy ones, linking to the page.
- Translated into the Console's 11 languages.

## 9. Core changes this needs

- **Node**: a plugin can register WebSocket endpoints: `sockets: [{ path, permission?, handle(ws, request, auth) }]`
  on the mountable result, attached by the server next to its own sockets with the same origin and ticket checks
  (both the versioned and the unversioned path). `CliPluginContext.audit` (the server's audit sink, a no-op without
  one) so a store-installed plugin can record actions.
- **Python**: `context.audit` likewise. The WebSocket is added in `on_mount`.
- **.NET**: the WebSocket through a controller action or a startup filter; audit through `IAuditStore` from DI.
- **Console kit**: a helper that opens a ticketed WebSocket from a module (`openSocket(path, params)`), as the app's
  own client does.

## 10. Tests and fixtures

A fake Engine API (an HTTP server on a loopback port speaking the routes the plugin calls, fed from JSON fixtures)
is part of the Node plugin's tests: `cli-server-node/plugins/docker/fixtures/engine/*.json`. The transcripts of the
commands against it are in `fixtures/expected/*.jsonl` (the `/execute` answers for output version 2 and 1). The
Python and .NET ports copy both folders and must produce the same answers byte for byte (ids, times and sizes come
from the fixtures, so nothing varies). REST answers for the fixtures are in `fixtures/expected/rest/*.json`, compared
as parsed JSON. Beyond the transcripts: permissions per route and command, read-only, hide and protect, unknown and
unreachable hosts, the audit entries, the MCP tools, the WebSocket (with a fake exec stream) and the settings.

## 11. Interactive sessions from a server command (output v2 addition)

`docker exec` in the web terminal must open a live connection to the container, like `ssh` does to the server's
shell. A server command cannot hold a terminal itself, so output v2 gets one more block that asks the client to open
a session on one of the server's WebSockets. It is generic (any plugin with a shell-protocol socket can use it).

- **Request**: `/execute` and `/execute/stream` bodies carry `sessions: true` when the client can open sessions
  (web CLI 2.12.0 and newer, in an interactive terminal). Capabilities add `sessions: true`.
- **Block**: `{ "type": "session", "path": "/ws/v1/qcli/docker/exec", "params": { "host": "local", "container": "web" }, "title": "web" }`.
  `path` is a path on the same server starting with `/ws/`; `params` are string values added to the query; `title`
  is optional, shown by the client when the session starts and ends.
- **Server API**: Node `out.session(path, params?, { title })`, Python `out.session(path, params=None, title=None)`,
  .NET `out.Session(path, parameters, title)`; `out.sessions` / `out.Sessions` tells whether the caller can open
  one. Without `sessions: true` (older clients, `/execute` from scripts, MCP) the call throws
  `CliSessionUnavailableError` / `CliSessionUnavailableException`, which the executor turns into the error
  `This command opens an interactive session (<title>). Run it in a web CLI terminal, version 2.12 or newer`
  (without ` (<title>)` when there is no title), exit code 1, exactly as an unavailable prompt is handled.
  A command writes at most one session block, as its last block, and returns 0.
- **Downgrade to v1** (`downgradeOutput`): `[{ "type": "text", "value": "Interactive session: <title>" }]`, or
  `Interactive session` without a title.
- **Client**: after rendering the blocks before it, the client opens `path` with `params` plus `cols` and `rows`
  through the connection's ticketed WebSocket URL, and runs the same interactive session as `ssh` (the shell
  protocol: sends `stdin` and `resize`, reads `ready`, `stdout`, `stderr`, `exit`, `error`; the same close codes).
  It refuses a `path` that does not start with `/ws/` or contains `://`, `..` or a line break. When the session ends
  the prompt returns. In a non-interactive context the client prints the downgrade text.
- The exec WebSocket speaks exactly the shell socket's messages: `ready` (`{ type, shell, os }`, `shell` is the
  command, `os` is `linux`) once the exec started, `stdout` for the TTY's output, `exit` with the exec's exit code,
  `error` with a message; it reads `stdin` and `resize`.
- `params` named `cols` or `rows` are ignored (the client's terminal size wins). An `error` message before `ready`
  ends the session without entering it; the client prints the message.

## 12. Compose

Stacks can be created, updated and removed from their compose file. This runs the `docker compose` CLI on the
machine the server runs on (the Engine API cannot do it), so it needs that CLI there and the files under
`composeRoots`.

### Settings

| Key | Type | Default | Meaning |
|---|---|---|---|
| `composeCommand` | string | `docker compose` | The compose CLI: words split like a shell line, run without a shell. `docker-compose` works too. |
| `composeRoots` | string[] | `[]` | (section 2) The only folders compose files are read from, written to and run from. Empty: no compose feature works. |
| `composeTimeoutSeconds` | number (10-3600) | 900 | Time limit of one `up`; `down` has 120 s |
| `composeHosts` | string[] | `["local"]` | The hosts compose may change. Compose reads `env_file`, build contexts, file secrets and includes from the server's disk and sends them to the engine, so a remote engine's admin could read server files: other hosts are off unless listed. A host not listed: 409 `compose is not enabled for host <name>` (and `GET /compose?host=` says so in `error`). |
| `composeEnv` | string[] | `[]` | Names of the server's environment variables the compose CLI may see (for `${VAR}` in compose files). Nothing else of the server's environment is passed. |

### The compose file of a stack

The file of stack `<name>` is the first of:
1. the stack's `com.docker.compose.project.config_files` label, when it passes the rule of `GET /stacks/:name`
   (absolute, `.yml`/`.yaml`, real path under a root, regular file, at most 256 KB);
2. `<root>/<name>/compose.yaml`, `compose.yml`, `docker-compose.yml`, `docker-compose.yaml`, in the order of
   `composeRoots`, same checks.

A folder directly under a root that holds one of those four files and whose name is a valid stack name
(`^[a-z0-9][a-z0-9_-]{0,62}$`) is a stack even without containers: it is listed with state `down`, 0 containers.
Only the roots' immediate sub-folders are looked at (at most 200 per root).

`Stack` gains `composeFile: string|null` (the path of the file found by the rule above) and its `state` gains
`down`. `GET /stacks/:name` works for a `down` stack (no containers) and still answers `composeFile: { path, content }`.

`GET /compose` (`docker:read`) → `{ available, version, roots: string[], error? }`: whether the CLI answers
(`<composeCommand> version --short`, 5 s, cached for 60 s). `available` is false with `error`
`the docker compose CLI was not found on this server` when it cannot be started, and false with `error`
`no composeRoots are set` when the roots are empty.

### Changes (all `docker:admin`, refused in read-only mode)

| Route | Answer |
|---|---|
| `PUT /admin/stacks/:name/compose` body `{ content }` | `{ stack: Stack, composeFile: { path, content } }`. Writes the stack's file: the existing one (rule above), or for a new stack `<first root>/<name>/compose.yaml` (the folder is created). The content (at most 256 KB) is checked first with `<composeCommand> -f <temp file in the same folder> config --quiet`; a failure is 400 with compose's message (first 2000 characters) and nothing is changed. Written through a temp file and a rename. An invalid name is 400 `invalid stack name`. |
| `POST /admin/stacks/:name/up` body `{ pull?: bool, file?: string }` | 202 `{ operation }` (kind `stack-up`). Runs `<composeCommand> -p <name> -f <file> up -d --remove-orphans` (plus `--pull always` with `pull`) in the file's folder. `file` (a path that must pass the rule's checks) is only for a stack that has no file by the rule. No file: 400 `stack <name> has no compose file under composeRoots`. |
| `POST /admin/stacks/:name/down` body `{ volumes?: bool }` | When the stack has a file: `<composeCommand> -p <name> -f <file> down` (plus `--volumes`), 120 s (504 `compose down did not finish in 120 s`), answer as before (`removedContainers` and `removedNetworks` from the lists before and after). Without a file: the Engine API way of section 4. |
| `DELETE /admin/stacks/:name/compose` | `{ ok: true }`. Removes the file (not the folder) of a stack that is `down`; a stack with containers is 409 `stack <name> still has containers`. |

- `up` and compose `down` are refused with 409 when the stack has a protected container (`container <name> is
  protected`) or a hidden one (`stack <name> has containers this plugin may not change`).
- The CLI is started without a shell, with the arguments above (`--project-name=<name>`, `--file=<real path>`), and
  always with the host's connection as docker's global flags, the default socket included, so the server's own
  docker context or `DOCKER_HOST` can never pick another engine (`--host`, and `--tlsverify --tlscacert --tlscert --tlskey` when
  set; for `docker-compose` the same through `DOCKER_HOST`/`DOCKER_TLS_VERIFY` cannot carry separate files, so a TLS
  host with `docker-compose` is 400 `compose on a TLS host needs "docker compose"`), and a minimal environment:
  `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR` of the server, the variables named in `composeEnv` (never one starting
  with `DOCKER_` or `COMPOSE_`), plus `COMPOSE_INTERACTIVE_NO_CLI=1`, `COMPOSE_MENU=false`, `NO_COLOR=1`. Its output
  is never interpreted, only shown. The path that was checked (the real path) is the path given to the CLI and its
  folder is the working folder. Running compose processes are killed when the server stops.
- Compose output can quote values (`.env` entries, interpolated variables, build output): `log` and `message` of a
  `stack-up` operation are given only to callers with `docker:admin` (`GET /operations`, `GET /operations/:id` and
  the `docker:operation` event, which is published twice: the full operation for `docker:admin`, and for
  `docker:read` with `log: []` and no `message`). The audit entry of a failed write or `up` records `compose exited
  with code <n>`, never compose's text.
- A stack folder must be a real folder directly under a root (not a symbolic link) for discovery, `up`, `down`,
  write and delete alike. Roots that are not absolute paths are ignored. A stack whose containers are all hidden is
  not listed, also when its folder exists. A replaced file keeps its permissions (a new one is 0644).
- Compose `down`, a write and a delete are refused with 409 `stack <name> is already being updated` while an `up`
  of that stack runs. `--volumes` (`volumes: true`) on a stack without a compose file is 400 `volumes needs a
  compose file`. At most 5 compose processes run at once besides the operations (more wait); concurrent
  `GET /compose` share one version check.
- `Operation` gains `log: string[]`: the last 200 lines of the CLI's output (stdout and stderr merged, ANSI codes
  stripped, lines cut at 2000 characters); `message` is the last line. Exit code 0 is `done`, anything else `failed`
  with `error` `compose exited with code <n>`; the time limit kills the process (`failed`, `compose did not finish
  in <n> s`). `stack-up` counts towards the 5 running operations, and one stack has at most one running `up`
  (409 `stack <name> is already being updated`).
- Audit: `docker.stack.up`, `docker.stack.down`, `docker.stack.compose.write`, `docker.stack.compose.remove`
  (the file's content is not recorded).
- Without the CLI or roots every route of this section is 409 with the `error` text of `GET /compose`.
- `stacks up` in the terminal: `docker stacks up <name>` (alias `docker compose up <name>`) shows the operation as
  a progress block whose label is the last output line, then the log as a code block when it failed. `--file <path>`
  and `--pull` as the route. There is no command that writes a compose file from the terminal; files are put under
  the roots on the server or written from the Console.
- MCP: no compose tools.

### Console

Stacks tab: a banner with the `GET /compose` error when compose is not available (linking to the settings when the
viewer may open them). With `docker:admin`: "New stack" (name and a YAML editor, monospace textarea; Save, and Save
and deploy), and on a stack with a file: Edit (the same editor), Deploy (up, with a "pull images" switch), Down (a
"remove volumes" switch in the confirm), Delete file (only when down). A running `stack-up` shows its log, updated
from `docker:operation` events with polling as the fallback. Stacks that are `down` are listed with that state.
- The folders under `composeRoots` belong to the hosts in `composeHosts`: for any other host no root file is used
  and no `down` stack is listed (its stacks work the Engine API way).

## 13. Creating and editing containers

Containers can be created (the `docker run` / `docker create` of the CLI) and edited. Docker cannot change most of a
container's configuration in place, so an edit recreates the container under the same name with the new
configuration (keeping its volumes), except for the few settings the engine updates in place. Everything here is
`docker:admin` (a new container can mount host folders and gets the engine's power), refused in read-only mode, and
recorded in the audit log.

### Settings

| Key | Type | Default | Meaning |
|---|---|---|---|
| `bindMounts` | string[] | `[]` | Host folders a created or edited container may bind-mount: absolute paths; a bind source must be one of them or lie under one, compared as text after normalizing (`.`, `..`, repeated and trailing `/` removed; a source with `..` left after normalizing is refused). The folders are on the engine's machine, so the server cannot resolve links there; the docs say to list only folders whose content the admins control. Empty: bind mounts are refused (400 `bind mounts are not allowed (see the bindMounts setting)`); outside the list: 400 `bind mount <source> is outside the allowed folders`. |
| `allowPrivileged` | boolean | false | Allow the settings that give a container power over the host: `privileged`, `capAdd`, `devices`, `securityOpt`, `networkMode` `host`, `pidMode` `host`, `ipcMode` `host`, `usernsMode` `host`, `cgroupnsMode` `host`. Off: a spec that sets one is 400 `<field> needs the allowPrivileged setting`. |

An edit keeps a value the container already has without the setting (an existing privileged container stays
privileged when its spec is sent back unchanged); only a change that adds or widens one of them is checked. The same
holds for `bindMounts`: a bind mount the container already has (same source and destination) is kept without the
check; a new or changed source is checked.

### ContainerSpec

The configuration a person writes; every field but `image` is optional on create. Unknown fields are 400
`unknown field <name>`. Limits are 400 with the text in brackets.

```
ContainerSpec {
  name?: string                 ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$ (missing on create: the engine picks one)
  image: string                 1-255 characters, no whitespace; without a tag ":latest"
  command?: string[]            replaces the image's CMD; missing: the image's
  entrypoint?: string[]         replaces the image's ENTRYPOINT; [""] clears it; missing: the image's
  workdir?: string              absolute
  user?: string                 user[:group]
  hostname?: string, domainname?: string
  env?: string[]                "NAME=value"; NAME ^[A-Za-z_][A-Za-z0-9_.-]*$ (200 at most)
  labels?: { [key]: string }    keys starting with com.docker.compose. are 400 `labels com.docker.compose.* are reserved` (100 at most)
  tty?: bool, openStdin?: bool
  ports?: [{ private: 1-65535, public?: 0-65535 (0 or missing: a free port), ip?: IP literal, type?: "tcp"|"udp"|"sctp" (tcp) }]  (100 at most)
  publishAll?: bool             every EXPOSEd port on a free host port
  mounts?: [{ type: "volume"|"bind"|"tmpfs", source?, destination (absolute), readOnly?: bool,
              tmpfsSizeBytes?: integer (tmpfs) }]  (50 at most)
           volume: source a volume name (the engine creates a missing one), or missing for a new anonymous volume
           bind: source an absolute host path allowed by bindMounts
           tmpfs: no source
  networkMode?: string          "bridge" (default), "none", "host", "container:<container>", or a network name
  networks?: [{ name, aliases?: string[], ipv4Address?: string, ipv6Address?: string }]
           the networks to attach (the first one is used at create, the others are connected before start);
           with networkMode "host", "none" or "container:*": 400 `networks cannot be set with network mode <mode>`
  dns?: string[], dnsSearch?: string[], dnsOptions?: string[], extraHosts?: string[] ("host:ip")
  restartPolicy?: "no"|"always"|"unless-stopped"|"on-failure" (no), maxRetries?: 0-100 (on-failure only)
  memoryBytes?: integer (0: no limit; else at least 6291456 [memory must be at least 6 MB]),
  memoryReservationBytes?: integer, memorySwapBytes?: integer (-1: unlimited),
  cpus?: number (0: no limit; 0.01-1024), cpuShares?: integer, cpusetCpus?: string,
  pidsLimit?: integer (0 or -1: no limit), shmSizeBytes?: integer,
  ulimits?: [{ name, soft, hard }]
  healthcheck?: { test: string[] (["NONE"] disables; ["CMD", ...] or ["CMD-SHELL", "<line>"]),
                  intervalSeconds?, timeoutSeconds?, startPeriodSeconds?, retries? }
  stopSignal?: string, stopTimeoutSeconds?: integer 0-3600
  init?: bool, readOnlyRootfs?: bool, autoRemove?: bool
  logDriver?: string, logOptions?: { [key]: string }
  sysctls?: { [key]: string }
  capAdd?: string[], capDrop?: string[], privileged?: bool, devices?: [{ host, container?, permissions? ("rwm") }],
  securityOpt?: string[], pidMode?: string, ipcMode?: string, usernsMode?: string, cgroupnsMode?: string
  platform?: string             create only ("linux/arm64"); an edit keeps the container's platform
}
```

Engine mapping: `POST /containers/create?name=&platform=` with `Config` (Image, Cmd, Entrypoint, WorkingDir, User,
Hostname, Domainname, Env, Labels, Tty, OpenStdin, AttachStdin false, ExposedPorts, Healthcheck in nanoseconds,
StopSignal, StopTimeout) and `HostConfig` (PortBindings, PublishAllPorts, Mounts, NetworkMode, Dns, DnsSearch,
DnsOptions, ExtraHosts, RestartPolicy, Memory, MemoryReservation, MemorySwap, NanoCpus = cpus × 10⁹, CpuShares,
CpusetCpus, PidsLimit, ShmSize, Ulimits, Init, ReadonlyRootfs, AutoRemove, LogConfig, Sysctls, CapAdd, CapDrop,
Privileged, Devices, SecurityOpt, PidMode, IpcMode, UsernsMode, CgroupnsMode), and `NetworkingConfig` for the first
network. Nothing else is sent.

`GET /admin/containers/:id/spec` → `{ host, spec: ContainerSpec, stack: string|null, editable: bool, reason?: string }`:
the container's configuration as a spec (only the fields that differ from the image's defaults or the engine's
defaults are set, so the spec is what a person would have written: `command`/`entrypoint`/`workdir`/`user`/
`healthcheck` are left out when they equal the image's, env entries that come from the image unchanged are left
out). Secret-like env values (the rule of `ContainerDetail`) are `"••••••"`; sending `NAME=••••••` back keeps the
container's value (a name the container does not have: 400 `env <NAME> has no value to keep`). Anonymous volumes
come back with their volume name as `source`, so an edit keeps their data. `editable` is false with `reason`:
`container <name> is protected`, `container <name> belongs to stack <stack>; change the stack's compose file`
(a container with the label `com.docker.compose.project`).

### Routes (`docker:admin`)

| Route | Answer |
|---|---|
| `POST /admin/containers` body `{ spec: ContainerSpec, start?: bool (true), pull?: "missing"|"always"|"never" ("missing") }` | 202 `{ operation }` kind `container-create` |
| `PUT /admin/containers/:id` body `{ spec: ContainerSpec, pull?: (as create, "missing") }` | 202 `{ operation }` kind `container-update` |
| `GET /admin/containers/:id/spec` | above |

Checked before the operation starts (the answer is the error, no operation): the spec's fields and limits (400), the
settings rules (400), a `name` that a hidden or protected pattern would match, or labels a `label:` pattern of `hide`
or `protect` would match (409 `container <name> would be hidden or protected`), an existing container with the new
name other than the one edited (409 `a container named <name> already exists`), an unknown `networks[].name` (404
`no such network: <name>`). An edit is also refused for a hidden (404), protected (409) or stack (409, the `reason`
text) container.

`Operation` gains kinds `container-create` and `container-update` and `result?: { container: Container }` (set when
the container exists at the end, also on a failed start). `message` names the step (`pulling <image>`,
`creating <name>`, `stopping <name>`, `starting <name>`, `removing the old container`); a pull reports progress as
`pull` does. These count towards the 5 running operations, and one container name has at most one running create or
update (409 `container <name> is already being updated`).

Create: pull as asked (`never` with the image missing: failed `image <image> is not on host <host>`), create, connect
the other networks, start when `start`. A failed start leaves the created container (as `docker run` does): the
operation fails with the engine's message and carries `result`.

Edit:
1. When only `restartPolicy`, `maxRetries`, `memoryBytes`, `memoryReservationBytes`, `memorySwapBytes`, `cpus`,
   `cpuShares`, `cpusetCpus` and `pidsLimit` differ from the current spec: the engine's
   `POST /containers/{id}/update`, no restart (`message` `updated in place`).
The spec of an edit is the whole desired state of the fields ContainerSpec has: a field left out means the image's or
the engine's default (a limit is removed, `command` is the image's), exactly as on a create, and `0`, `""`, `false`
or `[]` sent explicitly mean the same. Only settings ContainerSpec cannot express are kept from the container.

2. Otherwise the container is recreated: pull as asked; create the new container as `<name>-next-<6 hex>` from the
   current container's full configuration with the spec's fields applied (settings the spec does not express, set by
   another tool, are kept); connect its other networks; stop the old one (its stop timeout) when running; rename the
   old one `<name>-old-<6 hex>`, the new one `<name>`; start the new one when the old one was running; remove the old
   one (without its volumes). A failure after the old container was stopped or renamed puts it back: remove the new
   container, rename the old one back, start it when it was running; the operation fails with the first error and
   says the old container was restored (`error` `<engine message>; the old container was restored`). The id changes;
   `result` has the new container.
3. A rename (a new `name`) is an edit like any other.

Audit: `docker.container.create`, `docker.container.update` (properties `{ host, image, recreated: bool }`, the spec
is not recorded since env values can be secrets).

### Rules found in review

- **autoRemove:** a container with `AutoRemove` is removed by the engine when it stops, so it cannot be recreated
  safely: an edit that needs a recreate is 409 `container <name> removes itself when stopped (autoRemove); it cannot
  be recreated`. In-place updates still work.
- **`container:<x>` modes** (`networkMode`, `pidMode`, `ipcMode`): `<x>` is resolved like any container reference
  (404 hidden or unknown, 409 protected). When `<x>` is privileged or uses a host network, pid, ipc, userns or
  cgroupns mode, the mode needs `allowPrivileged` (400 `<field> needs the allowPrivileged setting`).
- **Volumes:** a `volume` mount whose source is used by a hidden container is 404 `no such volume: <source>`; one used
  by a protected container may only be mounted read-only (409 `volume <source> belongs to protected container
  <name>`).
- **Privileged containers on an edit:** when the container already has any field `allowPrivileged` gates, an edit
  that changes `image`, `command`, `entrypoint` or `user` needs the setting too (it would otherwise run a new program
  with the kept powers).
- **Masked values on a create:** `NAME=••••••` on a create is 400 `env <NAME> has no value to keep`.
- **Spec read:** `hostname` and `domainname` are left out when `networkMode` is `host` or `container:*` (the engine
  refuses them together).
- **The name lock:** while a create or update holds a name, every change to the containers it works on (the old
  one, the new one, the `-next-`/`-old-` names: actions, rm, exec, rename, stack actions) is 409 `container <name> is
  being updated`. A step that fails after the swap (reading the new container back) restores the old one like any
  other failure. A paused container is paused again after the recreate or the restore. A server that stops in the
  middle of a recreate leaves the `-next-`/`-old-` containers for a person to remove (the docs say so).
- **Limits on values read back:** `stopTimeoutSeconds` accepts 0 to 2147483647. Command durations accept Go's
  compound form (`1m30s`, `1h2m`).

### Compose follows the same rules

`bindMounts`, `allowPrivileged`, hide/protect and the rules above would mean nothing if a compose file could ask for
the same things, so compose is checked too. Before a write (`PUT /admin/stacks/:name/compose`, after the
`config --quiet` check) and before every `up`, the plugin runs `<composeCommand> -p <name> -f <file> config
--format json` (same environment and flags as `up`) and checks each service of the result:

- `privileged`, `cap_add`, `devices`, `security_opt`, `network_mode`/`pid`/`ipc`/`userns_mode`/`cgroup` `host`:
  `allowPrivileged` (400 `service <service>: <field> needs the allowPrivileged setting`);
- `network_mode`/`pid`/`ipc` `container:<x>`: the rule above; `service:<s>` within the stack is fine;
- `volumes` of type `bind`: the source must be under `bindMounts` or under the stack's own folder (`<root>/<name>`;
  compose resolves relative sources there) (400 `service <service>: bind mount <source> is outside the allowed
  folders`); type `volume`: the volume rule above, for external volumes and named volumes that already exist;
- `container_name` and `labels`: the hide/protect rule (409 `service <service>: container <name> would be hidden or
  protected`);
- `volumes_from: container:<x>`: resolved like a container reference (404/409).

A refused write changes nothing; a refused `up` starts no process (400/409, no operation). An existing stack whose
file breaks a rule can still be stopped, started and taken down, not deployed. The Console shows the error on the
editor.

### Rules found in the second review

- **A network named `host`** (in `networks`, or a compose network whose `name` is `host` or the host network's id) is
  networkMode `host`: it needs `allowPrivileged`.
- **`container:` chains** are followed (at most 5 steps): a mode pointing at a container whose own mode is
  `container:<y>` is checked against `<y>` too, and the powers of the last target count as the container's own
  (also for the edit rule below).
- **Editing a privileged container:** when the container already has any power `allowPrivileged` gates (directly or
  through a `container:` target), every edit that needs a recreate needs the setting; in-place updates do not.
- **The name lock** also covers `PUT /admin/containers/:id` itself: an edit of the old, new, `-next-` or `-old-`
  container (by name or id) while another create or update runs is 409 `container <name> is being updated`.
- **Compose, more fields** (each 400 `service <service>: <field> needs the allowPrivileged setting` unless the setting
  is on): `device_cgroup_rules`, `uts: host`, `runtime`, `cgroup_parent`, `gpus`,
  `deploy.resources.reservations.devices`; a top-level volume with `driver_opts` or a `driver` other than `local`
  (400 `volume <name>: driver options need the allowPrivileged setting`).
- **Compose files from the host:** a top-level `secrets` or `configs` entry with `file` is a bind mount: its path
  follows the bind rule (400 `secret <name>: file <path> is outside the allowed folders`, `config <name>: ...`).
  `environment`/`content` entries are fine.
- **The stack's own folder** is allowed as a bind source only when the compose file's real folder is exactly
  `<root>/<name>` and the host is local. A source under it is resolved with its real path on the server (symbolic
  links followed): it must exist and still lie under the stack folder, or under `bindMounts`; otherwise 400
  `service <service>: bind mount <source> is outside the allowed folders`. The same applies to secret and config
  files.
- **Compose `build`:** the context and every `additional_contexts` entry must resolve (real path) under the stack's
  own folder (400 `service <service>: build context <path> is outside the stack folder`); `build.ssh`,
  `build.secrets`, `build.entitlements`, `build.privileged` and `build.network: host` are 400 `service <service>:
  build.<field> is not allowed`.
- **`volumes_from: container:<x>`** is refused when `<x>` has a bind mount outside the allowed folders or any power
  `allowPrivileged` gates (400 `service <service>: volumes_from <x> needs the allowPrivileged setting`).
- **Replicas:** the names checked against hide/protect are `<project>-<service>-<n>` for n = 1 to the service's
  `scale` or `deploy.replicas` (at most 100), or `container_name`.
- The compose tests feed hand-written `config` JSON; the fixtures README says the shapes follow compose v2's
  `config --format json`.

### Rules found in the third review

A list of forbidden compose fields never ends (compose adds fields often), so compose is checked against what is
allowed, and `up` runs exactly what was checked.

- **`up` runs the checked configuration.** The `config --format json` output that passed the checks is written to a
  new private temporary file (0600, outside the stack folder, removed afterwards) and `up` runs with
  `--file=<that file> --project-directory=<the stack folder> --env-file=/dev/null` (plus the flags of section 12). A
  container that rewrites the compose file, `.env`, an included or extended file or an env file between the check
  and `up` changes nothing. `stack-up`'s audit and the operation are unchanged.
- **Allowed keys.** Top level: `name`, `services`, `networks`, `volumes`, `secrets`, `configs` (any other: 400
  `<key> is not supported`; with `allowPrivileged`: allowed unchecked). Per service, the keys compose's `config`
  writes for ordinary services: `annotations`, `attach`, `build`, `blkio_config`, `cap_drop`, `command`,
  `configs`, `container_name`, `cpu_count`, `cpu_percent`, `cpu_period`, `cpu_quota`, `cpu_rt_period`,
  `cpu_rt_runtime`, `cpu_shares`, `cpus`, `cpuset`, `depends_on`, `deploy` (its `resources.limits`,
  `resources.reservations` without `devices`, `replicas`, `restart_policy`, `labels`, `mode` replicated/global,
  `update_config`, `rollback_config`, `placement`), `dns`, `dns_opt`, `dns_search`, `domainname`, `entrypoint`,
  `environment`, `expose`, `external_links`, `extra_hosts`, `healthcheck`, `hostname`, `image`, `init`, `ipc`
  (`shareable`, `private`, `service:*`, `container:*` by the rules above), `labels`, `links`, `logging`,
  `mac_address`, `mem_limit`, `mem_reservation`, `mem_swappiness`, `memswap_limit`, `network_mode`, `networks`,
  `oom_score_adj`, `pid` (`service:*`, `container:*` by the rules above), `pids_limit`, `platform`, `ports`,
  `post_start` and `pre_stop` (each hook without `privileged`, or with `privileged: false`), `pull_policy`,
  `read_only`, `restart`, `scale`, `secrets`, `shm_size`, `stdin_open`, `stop_grace_period`, `stop_signal`,
  `storage_opt` (no), `sysctls`, `tmpfs`, `tty`, `ulimits`, `user`, `volumes`, `volumes_from`, `working_dir`,
  `profiles`, `env_file`, `label_file`. Any other service key (`use_api_socket`, `provider`, `models`, `privileged`,
  `cap_add`, `devices`, `device_cgroup_rules`, `security_opt`, `userns_mode`, `uts`, `cgroup`, `cgroup_parent`,
  `runtime`, `gpus`, `isolation`, `credential_spec`, `storage_opt`, `oom_kill_disable`, `group_add`, a hook with
  `privileged: true`, unknown future keys...): 400 `service <service>: <key> needs the allowPrivileged setting`.
  Keys of `build`: `context`, `dockerfile`, `dockerfile_inline`, `args`, `target`, `labels`, `tags`, `shm_size`,
  `extra_hosts`, `platforms`, `pull`, `no_cache`, `additional_contexts` (rules of the second review); anything else
  (`ssh`, `secrets`, `entitlements`, `privileged`, `network` host, `cache_to`, `cache_from` of type local, `ulimits`,
  `isolation`...): 400 `service <service>: build.<key> is not allowed` (cache_from/cache_to of a registry type are
  fine). Top-level `networks` entries: `name`, `external`, `labels`, `attachable`, `internal`, `enable_ipv6`,
  `ipam` (only `config[].subnet`, `gateway`, `ip_range`), and `driver` `bridge`; `driver_opts`, other drivers:
  400 `network <name>: driver options need the allowPrivileged setting`. Top-level `volumes`: `name`, `external`,
  `labels`, `driver` `local` without `driver_opts` (second review).
- **Files read from the server:** the checks run on a second `config --format json --no-env-resolution` (compose ≥
  2.24) that keeps `env_file`, `label_file` and `build.dockerfile` as paths: each must resolve (real path) under the
  stack's own folder (400 `service <service>: <key> <path> is outside the stack folder`). A compose too old for the
  flag: 409 `compose <version> is too old (2.24 or newer)`.
- **Binds of the stack's own folder** must be a sub-folder or file of it, never the folder itself (400 `service
  <service>: bind mount <source> would expose the stack folder`); and no bind source of the stack may lie inside the
  source of another read-write bind of the stack (400 `service <service>: bind mount <source> lies inside the
  read-write bind <other>`), so no container can swap a folder another bind uses. The same containment rule holds
  for `bindMounts` sources within one stack and within one container spec.
- **Edit rule:** a container's existing powers include what the spec cannot express (`DeviceCgroupRules`,
  `DeviceRequests`, `UTSMode` host, `Runtime` other than the default, `CgroupParent`, `GroupAdd`) and existing bind
  mounts outside `bindMounts`: with any of them, a recreate needs `allowPrivileged`.
- **compose's error text** in a 400 is cut to its first line (at most 300 characters), so a parse error quotes as
  little of a file as possible.

### Rules found in the fourth review

- **One resolution, checked and run.** The plugin runs `config --format json --no-env-resolution` once on the stack's
  file, checks the paths in it (env_file, label_file, build.dockerfile, build contexts, secret and config files),
  inlines what `up` would read again (each `label_file` merged into `labels` and removed; the Dockerfile read
  through its real path, at most 1 MB, into `build.dockerfile_inline`, `dockerfile` removed), and writes that to the
  private file. It then runs `config --format json` on the private file (`--project-directory=<stack folder>
  --env-file=/dev/null`; it reads only the env files that were checked) and runs every key check on that output,
  which is written to a second private file that `up` runs. No check uses a different read of the stack's files
  than the one `up` runs.
- **Files read at `up` time** (secret and config `file`, build contexts and `additional_contexts`) must not lie inside
  the source of a read-write bind of the stack (the nested-bind rule, same text with the key named:
  `service <service>: build context <path> lies inside the read-write bind <outer>`, `secret <name>: file <path>
  lies inside the read-write bind <outer>`).
- **Inlined files are read safely and kept literal.** Each file the plugin reads for a stack (Dockerfile, label
  files, env files) is opened without following a final symbolic link (`O_NOFOLLOW`), checked on the open file
  (regular file, at most 1 MB) and its real path checked again under the stack folder, then read from that open
  file. Text put into `dockerfile_inline` and `labels` has every `$` doubled, so the second `config` does not
  interpolate it. Env files are copied the same way into the private folder and `env_file` points at the copies,
  so the second `config` reads nothing from the stack folder. The fallback private folder (no data folder) is
  created 0700 and refused when it is not owned by the server's user.
- **Logging:** without `allowPrivileged` only the drivers `json-file`, `local`, `journald` and `none` (400
  `service <service>: logging driver <driver> needs the allowPrivileged setting`); their options are free. The same
  holds for `logDriver` of a container spec (400 `logDriver <driver> needs the allowPrivileged setting`).
- **Annotations:** keys starting with `run.oci.` or `io.containerd.` need `allowPrivileged` (400 `service <service>:
  annotation <key> needs the allowPrivileged setting`).
- **External networks:** a compose network with `external: true` (or a container spec network) whose engine driver
  is not `bridge` or `overlay` needs `allowPrivileged` (400 `network <name>: driver <driver> needs the
  allowPrivileged setting`).
- **Private files** live in a folder under the server's data folder for the plugin (`<dataDir>/plugin-data/docker/
  tmp/<random>`, 0700), not under the system temporary folder; a `bindMounts` entry that covers the server's data
  folder is ignored and logged.
- Residual (documented): a container created with a read-write bind of a `bindMounts` folder can swap folders that
  another stack or container binds inside it; list in `bindMounts` only folders whose writers you trust.

### Commands (`docker:admin`)

| Command | Notes |
|---|---|
| `docker run [options] <image> [command...]` | create and start; options before the image, everything after it is the command (the raw line, as `docker exec` reads it). Shows the operation as a progress block, then `Created <name> (<shortId>), <state>`. |
| `docker create [options] <image> [command...]` | the same without starting |
| `docker update <container> [--restart <policy>[:<n>]] [--memory <size>] [--memory-reservation <size>] [--memory-swap <size>] [--cpus <n>] [--cpu-shares <n>] [--cpuset-cpus <list>] [--pids-limit <n>]` | an in-place edit only (step 1); no other option exists |

Options of `run`/`create`, as the Docker CLI spells them: `--name`, `-p/--publish [ip:][public:]private[/proto]`,
`-P/--publish-all`, `-e/--env NAME=value`, `--env-file` is not supported (400 `--env-file is not supported`),
`-l/--label key=value`, `-v/--volume source:destination[:ro]` (a source starting with `/` is a bind, else a volume
name; `destination` alone is an anonymous volume), `--mount type=…,source=…,target=…[,readonly]`, `--tmpfs
destination[:size=<n>]`, `--network <name|mode>` (repeatable: the first is the mode or first network),
`--network-alias`, `--ip`, `--ip6`, `--dns`, `--dns-search`, `--dns-option`, `--add-host host:ip`, `--restart`,
`-m/--memory`, `--memory-reservation`, `--memory-swap`, `--cpus`, `--cpu-shares`, `--cpuset-cpus`, `--pids-limit`,
`--shm-size`, `--ulimit name=soft[:hard]`, `--health-cmd`, `--health-interval`, `--health-timeout`,
`--health-start-period`, `--health-retries`, `--no-healthcheck`, `--stop-signal`, `--stop-timeout`, `--init`,
`--read-only`, `--rm`, `--log-driver`, `--log-opt key=value`, `--sysctl key=value`, `--cap-add`, `--cap-drop`,
`--privileged`, `--device host[:container[:perms]]`, `--security-opt`, `--pid`, `--ipc`, `--userns`, `--cgroupns`,
`--platform`, `-w/--workdir`, `-u/--user`, `-h/--hostname`, `--domainname`, `--entrypoint` (one word, as Docker),
`-t/--tty`, `-i/--interactive` (sets `openStdin`; the terminal does not attach: `docker exec -it` does that),
`-d/--detach` (accepted, always detached), `--pull missing|always|never`. Sizes take `b`, `k`, `m`, `g` (1024-based);
durations `ms`, `s`, `m`, `h`. Any other option: 400 `unknown option <option>`.

MCP: no tools for these (as for removals).

### Console

- Containers tab, with `docker:admin`: "New container" opens the container form; a container's detail view gets
  "Edit" (the form filled from `/spec`; disabled with the `reason` when not editable) and "Duplicate" (the form
  filled from `/spec` without the name, as a create).
- The form has sections: General (image with a pull policy, name, command and entrypoint as shell-like lines split
  into words, workdir, user, start after create), Ports (rows, plus publish all), Environment (rows; masked values
  keep the old value unless changed), Volumes (rows: type, source with the volume list as suggestions, destination,
  read only, tmpfs size), Network (mode, networks with aliases and addresses from the network list, DNS, extra
  hosts, hostname), Restart and resources (policy, retries, memory, CPUs, shares, cpuset, pids, shm, ulimits),
  Health check, Advanced (labels, log driver and options, sysctls, init, read-only root, auto remove, stop signal and
  timeout, TTY, stdin), Security (capabilities, privileged, devices, security options, pid/ipc/userns/cgroupns modes;
  shown only when the settings answer `allowPrivileged`, else the section says it is off). A "JSON" switch shows
  the spec as JSON for copy and paste editing.
- Saving shows the operation (steps and pull progress, from `docker:operation` with polling as fallback), then opens
  the container; a failure shows the error and stays on the form.
- `GET /compose` adds `bindMounts: string[]` and `allowPrivileged` so the form can say what is allowed (`docker:read`),
  always, also when compose itself is not available.
- Health check durations may be fractional seconds (`0.5`); the server converts them to nanoseconds, rounded down.

### Fixtures

The fake engine adds `POST /containers/create`, `POST /containers/{id}/rename`, `POST /containers/{id}/update`,
`POST /networks/{id}/connect`, and keeps created containers in memory for the run. Transcripts cover `run`, `create`,
`update` and the option errors; REST answers cover create, edit in place, edit by recreate, the restore after a
failed start, the spec read (masking, image defaults left out) and every refusal above.

## 14. Registries, stack containers and the Console's lists

What section 13 left out once the plugin was used on a real host: private registries, containers of stacks the
Console does not manage, and a Console where every list acts like its detail page.

### 14.1 Registries

Credentials for private registries, used by every pull the plugin makes.

- Kept by the plugin in `<plugin data dir>/registries.json` (created 0600, written through a temp file and a rename;
  the server's data folder, never under `composeRoots` or `bindMounts`). An entry: `{ server, username, password,
  addedBy, addedAt, updatedAt }`. `server` is normalized: lower case, no scheme, no path, no trailing `/`; Docker
  Hub is `docker.io` (`index.docker.io`, `registry-1.docker.io` and `https://index.docker.io/v1/` mean the same).
  At most 50 entries. Registries apply to every host.
- The password is never answered, logged, audited or put in an error text.
- `Registry` shape: `{ server, username, addedBy, addedAt, updatedAt }`.

| Route (`docker:admin`, refused in read-only mode for changes) | Answer |
|---|---|
| `GET /admin/registries` | `{ registries: Registry[] }` sorted by server |
| `POST /admin/registries?host=` body `{ server, username, password }` | 201 `{ registry }`. The login is checked first with the engine's `POST /auth` on the host (`local` by default): a refusal is 400 `login to <server> failed: <engine message>`; an existing server is 409 `registry <server> already exists`. |
| `PUT /admin/registries/:server?host=` body `{ username?, password? }` | `{ registry }`, checked like a create when either changes; 404 `no such registry: <server>` |
| `DELETE /admin/registries/:server` | `{ ok: true }` |
| `POST /admin/registries/:server/test?host=` | `{ ok, message }` (`ok` false with the engine's message; never a 4xx for a refused login) |

- Limits: `server` 1-253 characters, `username` 1-255, `password` 1-4096, no control characters (400 with the field).
- Use: every Engine API pull (`POST /images/pull`, the pulls of a container create or edit, `stacks pull`) sends
  `X-Registry-Auth` (base64url JSON `{ username, password, serveraddress }`) for the image's registry: the part
  before the first `/` when it contains a `.` or `:` or is `localhost`, else `docker.io`. Compose (`up`, with `pull`
  or not) gets `DOCKER_CONFIG=<private folder>/docker` holding a `config.json` `{ "auths": { "<server>": { "auth":
  base64("<user>:<password>") } } }` (0600) written for that run and removed with the private folder (Docker Hub as
  `https://index.docker.io/v1/`). No credential helper is configured.
- Audit: `docker.registry.add`, `docker.registry.update`, `docker.registry.remove`, `docker.registry.test`
  (`properties: { server, username, ok? }`).
- Commands (`docker:admin`): `docker registries` (table: server, username, added by, updated), `docker login <server>
  [--username <u>]` asks the username when missing and the password with a password prompt (output v2 prompts;
  without prompts: `Error: docker login needs an interactive terminal`), then adds or updates the entry (verified);
  `docker logout <server> [--yes]` removes it (confirms). There is no flag that takes a password.
- MCP: none.

### 14.2 Containers that belong to a stack

Section 13 refused every edit of a container with a `com.docker.compose.project` label. Now:

- **The stack is managed** (its compose file is found by the rule of section 12 for that host): the spec read answers
  `editable: false`, `reason: "container <name> belongs to stack <stack>; edit the stack"` and `stack: "<stack>"`,
  `stackEditable: true`. The edit route stays 409 with that reason. The Console offers "Edit stack" instead.
- **The stack is not managed** (no compose file the plugin may use): the container can be edited like any other.
  The spec read answers `editable: true` and `warning: "container <name> belongs to stack <stack>, whose compose
  file the Console does not manage: docker compose up of that stack will undo these changes"`. A recreate keeps
  every `com.docker.compose.*` label of the old container (they stay reserved in the spec). The Console shows the
  warning on the form and asks for a confirmation before saving.
- Protected and hidden containers stay as before.

### 14.3 Stacks

- `Stack` gains `editable: bool` and `reason?: string` (why not: compose not available (the `GET /compose` error),
  `the compose file of stack <name> is outside the compose folders (composeRoots)` with the file when the label
  names one, `stack <name> has a protected container`, `stack <name> has containers this plugin may not change`).
- `configFiles` and `composeFile` never name the plugin's private files: a label pointing into the private folder
  is reported as the stack's managed file (rule 2 of section 12), or left out.
- `GET /stacks/:name/logs?tail=<default 100, 1-2000>&since=` (`docker:read`) → `{ host, lines: [{ container,
  service, stream, time?, text }] }`: the logs of the stack's containers merged by time (each container's tail).

### 14.4 Volumes and networks

- `GET /volumes/:name` gains `containers: [{ id, name }]` (visible containers using it).
- `POST /admin/networks/:id/connect` body `{ container, aliases?: string[] }` and `POST /admin/networks/:id/disconnect`
  body `{ container, force?: bool }` (`docker:admin`): `{ ok: true }`; the container reference rules, protected
  containers 409, a built-in network other than `bridge` 409 `<name> is a built-in network`. Audit
  `docker.network.connect` / `docker.network.disconnect`. Commands `docker networks connect <network> <container>
  [--alias <a>]` and `docker networks disconnect <network> <container> [--force]` (admin).

### 14.5 Console

Every list acts like its detail page: the same actions, on the row (the frequent ones as buttons, the rest in a
⋯ menu), enabled only when they make sense, disabled with the reason as a tooltip, and not shown at all without the
permission or in read-only mode. Long values are cut with `…` (full value in a tooltip); the actions column always
stays visible (no horizontal scrolling of the page; a table may scroll inside its own box on narrow screens).

- **Containers:** row actions by state (Start when not running, Stop/Restart when running, Pause/Unpause, Kill,
  Remove; in ⋯: Edit, Duplicate, Logs, Terminal). A selection column with bulk Start, Stop, Restart and Remove (one
  confirmation; results listed per container). In a stack container's page: "Edit stack" when the stack is managed,
  Edit with the warning when it is not.
- **Stacks:** Start only when some container is not running, Stop and Restart only when some container runs, Pull,
  Edit and Deploy only when `editable` (else disabled with `reason`), Down only when the stack has containers,
  Delete file only when it is down and has a file. The stack page shows `reason` as a notice, the real compose file,
  and a Logs tab (`/stacks/:name/logs`, the container name as a coloured prefix, refreshed like container logs).
  "New stack" opens the editor with an editable starter file (one `web` service, `nginx:alpine`, a port), not a
  placeholder.
- **Images:** a search field; row actions Run (opens New container with the image), Pull (re-pull the tag, an
  operation), Remove (disabled with `used by <n> containers` when in use; a forced remove stays in ⋯).
- **Volumes:** a search field; a detail panel (driver, mount point, labels, used by, with links to the containers);
  Remove on the row (disabled while in use).
- **Networks:** a detail panel (driver, subnets, containers with Disconnect, and Connect a container); Remove disabled
  while containers are attached or for built-in networks.
- **Registries:** a new tab (`docker:admin`): the list, Add (server, username, password, "Test and save"), Edit,
  Test, Remove (confirm). Images' Pull says which registry login it used, if any.
- Empty states name the action that fills them ("No stacks yet. Create one with New stack." when compose is
  available, else the compose banner's reason).
- Translated into the 11 languages.

### 14.7 Rules found in review

- **The server's data folder is never a stack folder.** A stack folder (directly under a root) that is the server's
  data folder or the plugin's, or contains either (found by device and inode, searching the folder at most 4 levels
  deep and 2000 entries, so another mount of the same folder is found too), is ignored for discovery, write, `up`,
  `down` and delete, with one warning in the log. The plugin's own temporary files therefore never lie in a stack.
- **Compose files of stacks the plugin may not change are not written.** `PUT` and `DELETE /admin/stacks/:name/compose`
  are refused like `up`: 409 `container <name> is protected` when the stack has a protected container, 409 `stack
  <name> has containers this plugin may not change` when it has hidden ones.
- **The registry of an image follows Docker exactly** (`splitDockerDomain`): the first part of the name is a registry
  host when it contains `.` or `:`, is `localhost`, or contains an upper-case letter; it is then matched lower-cased.
  Anything else is Docker Hub.
- **An edit of an unmanaged stack's container** drops `com.docker.compose.config-hash` from the kept labels, so the
  next `docker compose up` of that stack recreates the container from its file, as the warning says.
- Compose output (`log`, `message`) of a run that had logins is cleaned of every stored password, in clear and in
  base64, like the TLS paths.
- Documented: a login is sent to the engine of every host that pulls (and to the host of `POST /auth`): use TLS for
  remote hosts. While at least one login exists, compose runs with the plugin's `DOCKER_CONFIG`, so the server
  user's own `~/.docker/config.json` (its logins, credential helpers, proxies) is not used by those runs; compose
  plugins installed under the user's `~/.docker/cli-plugins` stay available through a link.
- Stale `registries.json.*.tmp` files older than an hour are removed on start.

### 14.6 Fixtures

The fake engine adds `POST /auth` (accepts one fixture user per registry, refuses others with the engine's 401
text), records the `X-Registry-Auth` header of pulls, and `POST /networks/{id}/connect|disconnect`. The fake compose
records `DOCKER_CONFIG` and the content of its `config.json` with the password replaced by `***` in the transcript.
Transcripts and REST answers cover every route and command above.
