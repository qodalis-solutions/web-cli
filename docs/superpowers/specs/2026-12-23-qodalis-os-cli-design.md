# `qd`: the Qodalis command-line tool (OS terminal)

Status: draft, 2026-12-23. Driver: cli-marketplace#14 (publisher accounts, tokens, automated publishing).
Built after the Plugin store's account and token API.

## Name (decided 2026-12-23)

- **Package: `qodalis`** (unscoped, free on npm). Install: `npm i -g qodalis`; one-off: `npx qodalis <command>`.
- **Commands: `qd`** (the everyday shortcut, used in every example) and **`qodalis`** (the full name, the same program).
  Both are `bin` entries of the one package and behave identically; help and error texts print the name the person typed
  (`path.basename(process.argv[1])`, falling back to `qd`). There is **no `qcli` command**: `qcli` stays the technical
  namespace on the wire (API paths, `QCLI_*` settings, `qcli_pat_` tokens, `Qcli*` tables), unchanged for now; the owner
  may rename that namespace later as a separate project (old names would have to stay as aliases).
- Why `qd`: two letters, reads as **Q**o**d**alis, no common tool uses it (`q` is taken by Amazon Q and by the `q`
  SQL-on-CSV tool). `npx` has no shortcut: `npx qodalis init` (the package name), never `npx qd`.
- Documentation rule: examples say `qd`; the first mention on a page says "`qd` (also `qodalis`)"; the install line always
  names the package `qodalis`. Environment variables and files keep the full word: `QODALIS_TOKEN`, `QODALIS_REGISTRY`, `~/.qodalisrc`.

## Where it is documented

1. **The package README** (npm page): install, the three-step quick start (`qd login`, `qd init`, `qd publish`), every command
   with one example and its npm equivalent, CI recipe, environment variables, exit and error codes, the note that `qd`
   and `qodalis` are one command.
2. **The docs site** (web-cli `apps/docs`): a "Command-line tool (qd)" section under plugin development: Install, Quick start,
   Publishing, Claiming a package, Tokens and CI, Command reference (generated from the tool's own command table so it cannot
   drift), Troubleshooting (each error code, what it means, what to run), Migrating from `@qodalis/create-cli-plugin`.
3. **The AI guide** (`docs/ai/*.md`, `llms.txt`): a `qd` topic with the same commands, so mcp-cli's `qcli_docs_search` answers
   questions about it; the `create-web-plugin` and `create-server-command` prompts use `qd init`.
4. **The Plugin store's site**: the public "Install" block and steps (see Site below), and the account page.
5. **`qd help`, `qd help <command>`, `qd <command> -h`**: usage, flags, two examples each, a link to the docs page; `qd` alone
   prints the short overview grouped as npm does (Start, Publish, Account, Tools).
6. **`@qodalis/create-cli-plugin`'s README and its run output**: one notice pointing to `qd init`.
7. **CHANGELOG** of web-cli and a line in the workspace CLAUDE.md (new package, the two command names).

## Goals

- One tool for plugin authors in a real terminal and in CI: create, sign in, publish, see status, manage tokens.
- Feels like npm: short verbs, the same words npm uses where the action is the same, quiet by default, one clear
  line per result, helpful errors that say what to run next, `--json` for scripts, non-zero exit codes on failure.
- Replaces `@qodalis/create-cli-plugin`: its scaffolding moves here; the old package stays as a thin wrapper
  (`npm create @qodalis/cli-plugin` keeps working) and is deprecated on npm after a release or two.
- Lives in web-cli as `packages/qodalis-cli`, sharing web-cli's version and release. mcp-cli's
  `qcli_scaffold_plugin` and the monorepo's `pnpm run create-plugin` call it.

## Commands (npm's vocabulary)

| Command | npm equivalent | What |
|---|---|---|
| `qd init [name]` (alias `create`) | `npm init` | Scaffold a plugin: asks kind (web, Console, server), name, description; flags for non-interactive use |
| `qd login` / `logout` / `whoami` | same | Browser sign-in (GitHub) with a local callback on 127.0.0.1, or `--token`; the token is saved per registry |
| `qd publish [--dry-run] [--skip-npm]` | `npm publish` | Checks the package (keywords, `qodalis` block, bundle), runs `npm publish`, then submits to the store; prints the review status and the plugin's page |
| `qd search <text>` / `view <name>` (alias `info`) | same | Browse the store without an account |
| `qd ls` (alias `plugins`) | `npm ls` | Your plugins: name, latest version, status (listed, pending, rejected with the moderator's note) |
| `qd owner claim <package>` / `owner ls` | `npm owner` | Show the claim code and where to put it; verify once the package is published with it |
| `qd token create [--name] [--expires]` / `token ls` / `token revoke <id>` | `npm token` | Tokens for CI; the secret is printed once |
| `qd ci github` | | Write `.github/workflows/publish.yml` (publish on a tag; secret `QODALIS_TOKEN`, npm trusted publishing or `NPM_TOKEN`) |
| `qd doctor` | `npm doctor` | Checks Node, npm sign-in, store sign-in, the package's manifest |
| `qd config get/set/ls` | `npm config` | `registry` (default https://plugins.qodalis.com), stored in `~/.qodalisrc` (0600) |
| `qd help [command]`, `--version`, `-h` | same | |

Environment: `QODALIS_TOKEN` (wins over the saved token), `QODALIS_REGISTRY`, `NO_COLOR`, `CI` (no prompts, no
spinners). Flags everywhere: `--json`, `--registry`, `--token`, `--yes`, `--quiet`, `--verbose`.

## Feel

- Output like npm's: `+ @acme/cli-kanban@1.2.0` after a publish, then `submitted to plugins.qodalis.com: pending review`
  and the page's URL; notices prefixed `qd notice`, warnings `qd warn`, errors `qd error <code>` followed by
  one line saying what to do (`qd error ENEEDAUTH: not signed in. Run: qd login`).
- Colours and spinners only on a TTY; `--json` prints one JSON document and nothing else.
- Exit codes: 0 ok, 1 failure, 2 usage error. Error codes in npm's style: `ENEEDAUTH`, `EOWNER` (the package is not
  claimed by this account), `ECLAIM` (claim code not found in the published package), `EMANIFEST`, `ENOTFOUND`,
  `ERATE`, `ENETWORK`.
- Unknown command: the closest command as a suggestion (`Did you mean "publish"?`).
- Shell completion: `qd completion` (bash, zsh, fish), as npm has.
- No dependencies beyond what the scaffolder already uses, so `npx qodalis` starts fast.

## Sign-in flow

`qd login` starts a listener on `127.0.0.1:<random port>`, opens
`<registry>/cli-login?port=<port>&state=<random>` in the browser; the site (signed in with GitHub) shows
"Allow qd (the Qodalis command-line tool) on <computer name> to publish as <user>?" and, on Allow, creates an API token
named `qd (<computer name>)` with `marketplace:publish` and redirects to
`http://127.0.0.1:<port>/callback?state=...&token=...`; the tool checks the state, saves the token and prints
`Logged in as <user> on https://plugins.qodalis.com.` Without a browser (`--no-browser`, SSH): it prints the URL and a
short code to paste. `--token <t>` skips all of it.

## Site

Public pages show how to start, before any sign-in: an "Install" block (`npm i -g qodalis`, then `qd`; or `npx qodalis`) and the
three steps `qd login`, `qd init`, `qd publish`, with a CI tab (token as a secret, `qd ci github`).
The account page repeats them next to "Create token".
