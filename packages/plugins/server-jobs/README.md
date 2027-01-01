# @qodalis/cli-server-jobs

List, run, pause and inspect background jobs on connected Qodalis CLI servers.

[![npm version](https://img.shields.io/npm/v/@qodalis/cli-server-jobs.svg)](https://www.npmjs.com/package/@qodalis/cli-server-jobs)
[![license](https://img.shields.io/npm/l/@qodalis/cli-server-jobs.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/cli-server-jobs
```

Or install it at runtime in a running terminal:

```bash
pkg add server-jobs
```

## Usage

Register `jobsModule` with your terminal.

```typescript
import { jobsModule } from '@qodalis/cli-server-jobs';

// Angular (template)
// <cli [modules]="[jobsModule]"></cli>

// Angular (DI, NgModule or application providers)
providers: [resolveCliModuleProvider(jobsModule)];

// React
<Cli modules={[jobsModule]} />

// Vue
<Cli :modules="[jobsModule]" />

// Vanilla TypeScript (CliEngine from @qodalis/cli)
engine.registerModule(jobsModule);
```

The plugin needs at least one connected Qodalis CLI server (.NET, Node.js or Python) that exposes the jobs API (`/api/v1/qd/jobs`). Live events come over the server's `/ws/v1/qd/events` WebSocket. Job names are completed with Tab.

## Commands

`server jobs`: a sub-command of the built-in `server` command. Running `server jobs` alone lists the jobs.

A job is picked by name (any case) or ID and looked up on every connected server; an action applies to each server that has the job. `--server` limits a command to one server.

| Command | Aliases | Description |
|---|---|---|
| `server jobs list` | `ls` | List jobs on all connected servers (one table per server) |
| `server jobs info <name\|id>` | | Show schedule, retries, timeout, overlap policy, current and last run |
| `server jobs trigger <name\|id>` | | Run a job now; its schedule does not change |
| `server jobs pause <name\|id>` | | Stop running the job on its schedule until resumed |
| `server jobs resume <name\|id>` | | Put a paused job back on its schedule |
| `server jobs stop <name\|id>` | | Take the job off its schedule and cancel the run in progress |
| `server jobs cancel <name\|id>` | | Cancel the run in progress; the job stays scheduled |
| `server jobs history <name\|id>` | | List past runs: status, start, duration, attempt, error |
| `server jobs history clear <name\|id>` | | Delete the finished runs of a job (only those with `--status`); asks unless `--yes` |
| `server jobs history rm <name\|id> <run-id>` | `delete` | Delete one run, by its ID or the short ID `history` shows; asks unless `--yes` |
| `server jobs runs` | | List the latest runs of every job, newest first (`--job`, `--status`, `-n`) |
| `server jobs stats` | | Run statistics of the last 24 hours: runs, outcomes, success rate, average and p95 duration, in total and per job |
| `server jobs logs <name\|id>` | | Print the log entries of the latest run, or of one run |
| `server jobs edit <name\|id>` | | Edit in a form: description, group, tags (comma-separated, `-` clears them), cron schedule or interval, max retries, timeout and overlap policy (`skip`, `queue`, `cancel`) |
| `server jobs watch` | | Follow job events live; Ctrl+C stops |

| Flag | Applies to | Default | Description |
|---|---|---|---|
| `--server` | all | all connected servers | Target one server by name |
| `--group` | `list` | | Only jobs in this group |
| `--tag` | `list` | | Only jobs that have this tag; repeat it (`--tag a --tag b`) or separate tags with commas, and a job must have every one (ignoring case). `list` shows a Tags column when a job has tags (servers with job tags), `info` always has a Tags row |
| `--limit` | `history` | `20` | Number of runs to show |
| `--offset` | `history` | `0` | Offset for paging through older runs |
| `--status` | `history`, `history clear`, `runs` | | Only runs with this status (`running`, `completed`, `failed`, `cancelled`, `timed_out`) |
| `--job` | `runs` | every job | Only the runs of this job (name or ID) |
| `-n`, `--limit` | `runs` | `20` | Number of runs to show (1-100) |
| `--yes`, `-y` | `history clear`, `history rm` | | Do not ask for confirmation |
| `--exec` | `logs` | latest run | Execution ID (from `history`) to show logs for |

`history clear` and `history rm` ask before deleting unless `--yes` is given; running runs are never deleted, and deleting needs `jobs:manage` on a protected server (servers 1.0.0-beta.21). `runs` and `stats` need `jobs:read`. A job named `clear` or `rm` still shows its history with `server jobs history clear`.

`edit` opens one form that starts from the job's current values: Tab moves between fields, Ctrl+S submits, Escape cancels. Nothing is sent until you confirm the change. A job that exists on several servers needs `--server`.

```bash
server jobs
server jobs ls --server=node
server jobs list --group=reports
server jobs list --tag country:ro --tag bank
server jobs info cleanup
server jobs trigger cleanup
server jobs logs cleanup
server jobs history cleanup --status=failed --limit=5
server jobs logs cleanup --exec=3f2a91c0
server jobs pause cleanup
server jobs resume cleanup
server jobs edit cleanup --server=node
server jobs runs --status failed
server jobs runs --job cleanup -n 5
server jobs stats
server jobs history clear cleanup --status failed
server jobs history rm cleanup 3f2a91c0 --yes
server jobs watch
```

## Documentation

https://cli.qodalis.com/docs/plugins/server-jobs

## License

MIT
