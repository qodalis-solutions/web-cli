# qodalis

`qd` (also `qodalis`), the Qodalis command-line tool: scaffold, publish and manage Qodalis CLI plugins from a terminal or from CI.

[![npm version](https://img.shields.io/npm/v/qodalis.svg)](https://www.npmjs.com/package/qodalis)
[![license](https://img.shields.io/npm/l/qodalis.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/qodalis.svg)](https://www.npmjs.com/package/qodalis)

`qd` and `qodalis` are one command (the package installs both names); the examples below use `qd`.

## Install

Node.js 20.17 or newer (older versions stop with a message; `qd doctor` checks it).

```bash
npm i -g qodalis
qd --version
```

To run one command without installing, use the package name (not `npx qd`):

```bash
npx qodalis init weather
```

## Quick start

```bash
qd login                 # 1. sign in to the Plugin store (opens the browser once, saves an API token)
qd init weather --scope acme   # 2. scaffold ./qodalis-cli-weather, package @acme/cli-weather
cd qodalis-cli-weather && npm run build
qd publish               # 3. check, npm publish, submit to the store
```

`qd publish --dry-run` runs the checks only. The first publish under a new scope or package name also claims it, in the same command, see [Claiming a package](#claiming-a-package).

## Commands

Every command takes `--json` (one JSON document on stdout and nothing else) and the other [global flags](#global-flags). `qd help <command>` prints usage, flags and examples.

| Command | What it does | Example | npm equivalent |
| --- | --- | --- | --- |
| `qd init [name]` (alias `create`) | Scaffold a plugin outside the reserved `@qodalis` scope. `--kind web` (default): `--scope acme` gives `@acme/cli-weather`, `--package` the whole name, neither `weather-qodalis-plugin`. `--kind console`: a Console page (`@acme/console-kanban`, `dist/extension.js`, built for the Console's shared runtime: React and the kit are not bundled, Console 3.7.0 or newer). `--kind server`: a server plugin, Node.js always (`@acme/server-plugin-kanban`) and `--platform node,python,dotnet` for a Python (`acme-qodalis-kanban`) and a .NET (`Acme.Qodalis.Kanban`) package next to it; `--template command` (default) adds a command, `--template cache-store` provides the server's cache store (an in-memory store behind the real contract, with the places for your backend marked `BACKEND:`, its settings, entry and tests; `--template` is only valid with `--kind server`). `--kind site-theme`: a theme for the site builder, see [Site themes](#site-themes). Without a name and kind it asks | `qd init kanban --kind server --platform node,python --scope acme --no-install`, `qd init my-cache --kind server --template cache-store --platform node,python,dotnet` | `npm init` |
| `qd search <text>` | Search the Plugin store (no account needed) | `qd search kanban --kind server` | `npm search` |
| `qd view <name>` | Show a listed plugin | `qd view @qodalis/cli-guid` | `npm view` |
| `qd publish [dir]` | Check `package.json`, `npm publish`, claim the scope or name when it is new, submit to the store | `qd publish --dry-run` | `npm publish` |
| `qd ls` | Your plugins and their status | `qd ls --status rejected` | `npm ls` |
| `qd owner claim [package]` | Claim a scope or package (the store reads your claim code from the published package); without a package, print your claim code | `qd owner claim @acme/cli-kanban` | `npm owner add` |
| `qd owner code` | Print your claim code and the `package.json` line | `qd owner code` | |
| `qd owner ls` | List the owner keys you have claimed | `qd owner ls` | `npm owner ls` |
| `qd ci github` | Write a GitHub Actions workflow that publishes on a tag | `qd ci github --trusted-publishing` | |
| `qd login` | Sign in and save an API token | `qd login --no-browser` | `npm login` |
| `qd logout` | Forget the saved token | `qd logout` | `npm logout` |
| `qd whoami` | The signed-in account | `qd whoami --json` | `npm whoami` |
| `qd token create\|ls\|revoke` | Point to the store's tokens page (no request is made) | `qd token create --name ci --open` | `npm token` |
| `qd config get\|set\|ls` | Read and change settings in `~/.qodalisrc` | `qd config set registry https://plugins.example.com` | `npm config` |
| `qd completion [bash\|zsh\|fish]` | Print a shell completion script | `source <(qd completion bash)` | `npm completion` |
| `qd doctor` | Check Node, npm, the store and the package; in a site theme folder also the site engine's theme check | `qd doctor` | `npm doctor` |
| `qd help [command]` | Help | `qd help owner claim` | `npm help` |

The full reference (every flag, with examples), generated from the tool's own command table: https://cli.qodalis.com/docs/qd/reference

## Site themes

A site theme is a folder (`theme.json`, CSS, own blocks, a header and a footer, ready pages, a cover) for the Qodalis site builder. The site engine (`@qodalis/site-engine`) defines what a valid theme is and checks it; `qd` scaffolds, checks and publishes.

```bash
qd init harbor --kind site-theme --scope acme   # ./qodalis-site-theme-harbor, package @acme/site-theme-harbor
cd qodalis-site-theme-harbor && npm install     # the engine, as a devDependency
npm run check                                   # the engine's "theme check": errors and warnings with file and line
npm run pack                                    # harbor-1.0.0.zip, to upload in the Qodalis Console (Site > Themes)
qd publish --dry-run && qd publish              # to the Plugin store
```

- `qd init --kind site-theme [name] [--scope s] [--package full-name] [--description t] [--title t] [--author a] [--with-script] [--no-install]` writes a theme that passes the check with no errors and no warnings: `package.json` (`qodalis.kind: "site-theme"`, keyword `qodalis-site-theme`, `files`, the scripts `check`, `pack` and `preview`), `theme.json` (one colour scheme, the system font stack, so no font files), one own block `<id>:note` with its template and CSS, a header, a footer, a home page, a placeholder `screenshots/cover.png` (1600x1000: replace it), a README and `.gitignore`. `--with-script` adds `js/theme.js` (themes with scripts are flagged in the Plugin store). `--platform`, `--template`, `--icon` and `--processor-name` are not valid for this kind.
- `qd doctor` in a theme folder runs the check and prints the engine's errors and warnings as `file:line code: message`; it exits 1 on an error.
- `qd publish` in a theme folder runs the check first and **refuses on any error** (warnings are shown and allowed), then verifies `qodalis.kind`, the keyword and `files` (it must carry the whole theme and nothing outside the package rules: no hidden files, no `src`, no `.zip`). Then it publishes as for any plugin. With `--dry-run` the same errors are listed and nothing is published. Raise `version` in `package.json` and `theme.json` together for every release.
- Where the engine comes from: `QD_SITE_ENGINE` (a built checkout, or its `dist/bin.js`), else `@qodalis/site-engine` in the theme folder's (or a parent's) `node_modules`, else `npx --yes @qodalis/site-engine@<range>`, where the range is the theme's `engine` field in `theme.json` (else its `@qodalis/site-engine` dependency, else `^3.1.0`); `doctor` names the one that ran. Without it `qd doctor` and `qd publish` fail with `EENGINE` and say to install it. A theme error is `ETHEME`. `qd publish` checks the folder, then runs `npm pack`, checks the files in that tarball again and publishes that same tarball file, so a `prepack` or `prepare` script cannot change what was checked; it needs `tar` on the path.

## What needs the browser

Almost everything runs in the terminal with the token saved by `qd login`, claiming included. These need a browser sign-in with GitHub on the store's site, because the store accepts a browser session only for them:

- **Signing in**: `qd login` opens the browser once. Without a browser (SSH, a container): `qd login --no-browser` prints the address; paste the address of the page that fails to load, or a token, back into the terminal. `qd login --token <token>` saves a token you already have.
- **Creating, listing and revoking API tokens**: `qd token create|ls|revoke` make no request; they print the page (`<store>/account/tokens`, `--open` opens it) and how to use the token.
- **Releasing a claim**: on `<store>/account`.

## Claiming a package

The store accepts a package only from the account that claimed its scope (`@acme`, which covers `@acme/*`) or its unscoped name. It proves the claim by finding your claim code in the latest version of the package on npm. `qd publish` does everything in one step:

```bash
qd publish          # adds "qodalis": { "publisher": "<your code>" } to package.json (asks first; --yes skips the question),
                    # runs npm publish, claims the scope, then submits the package
```

Claiming reads the version npm serves as `latest`. A version published with `--tag next` (or any tag other than `latest`) does not prove a claim: publish once without `--tag` (or move the tag with `npm dist-tag add <package>@<version> latest`), then run `qd owner claim <package>` or `qd publish --skip-npm`.

Without a terminal (CI) and without `--yes` it stops with `ECLAIM` and prints the line to add. Right after `npm publish`, `qd` waits up to about 30 seconds for npm to show the new version. If the store still cannot see the code, the version is already on npm: run `qd publish --skip-npm` in a minute; if it keeps failing, check that `package.json` in the published version has the code (a version published before the code was added cannot prove a claim: bump the version and publish again). Any failure after `npm publish` (claim or submit) ends with the same advice. By hand: `qd owner code` prints the code and the line, `qd owner claim @acme/cli-kanban` claims once a published version carries it, `qd publish --skip-npm` submits. Later publishes under the same scope or name are a plain `qd publish`.

## CI

Create an API token on the store's site (`qd token create --open`), keep it as the repository secret `QODALIS_TOKEN`, and let `qd` write the workflow:

```bash
qd ci github                      # .github/workflows/publish.yml: on a v* tag, build, npm publish, qodalis publish --skip-npm
qd ci github --trusted-publishing # npm trusted publishing (OIDC, provenance) instead of the NPM_TOKEN secret
```

Secrets: `NPM_TOKEN` (not needed with trusted publishing) and `QODALIS_TOKEN`. Release by tagging: `npm version patch && git push --follow-tags`. In other CI systems run `npm publish`, then `npx qodalis publish --skip-npm` with `QODALIS_TOKEN` set. With `CI` set, `qd` never prompts or opens a browser.

## Global flags

| Flag | Meaning |
| --- | --- |
| `--json` | Print one JSON document and nothing else |
| `--registry <url>` | Plugin store to use (default: https://plugins.qodalis.com) |
| `--token <t>` | API token for this run (wins over `QODALIS_TOKEN` and the saved token) |
| `-y`, `--yes` | Answer yes to confirmations |
| `-q`, `--quiet` | Only errors and results |
| `--verbose` | Also print debug lines (requests) on stderr |
| `-h`, `--help` | Show help for the command |
| `-v`, `--version` | Print the version |

## Environment variables and files

| Name | Meaning |
| --- | --- |
| `QODALIS_TOKEN` | API token (wins over the saved token; for CI) |
| `QODALIS_REGISTRY` | Plugin store URL (wins over `~/.qodalisrc`) |
| `NO_COLOR` | Set to turn colours off |
| `CI` | Set to turn prompts and spinners off |
| `~/.qodalisrc` | Settings (JSON, mode 0600): the registry and the tokens saved by `qd login` |

The token comes from `--token`, then `QODALIS_TOKEN`, then the saved token. **The token is sent to whatever registry is selected** (`--registry`, `QODALIS_REGISTRY`, `~/.qodalisrc`), including when it comes from `QODALIS_TOKEN`: only point those at a store you trust. A plain `http://` registry is refused unless its host is `localhost`, `127.0.0.1` or `::1`, and `qd` never follows a redirect (the token is not forwarded; set the registry to the final URL).

## Exit codes and errors

Exit codes: `0` success, `1` failure, `2` usage error. A failure prints `qd error <CODE>: <message>` and a hint line (with `--json`: `{"error":{"code","message","hint"}}`).

| Code | Meaning | What to do |
| --- | --- | --- |
| `ENEEDAUTH` | Not signed in, or the token was rejected | `qd login` (or pass `--token` / set `QODALIS_TOKEN`) |
| `EOWNER` | The package is not claimed by this account, or the name is reserved | `qd publish` (it claims the package), or `qd owner claim <package>` |
| `ECLAIM` | The claim failed: the published package lacks your claim code, or another account holds the scope or name | Add the code shown by `qd owner code` to `package.json`, bump the version, run `qd publish` again; if another account holds the name, use another scope |
| `EMANIFEST` | `package.json` fails the store checks (keywords, `qodalis` block, bundle) | Read the message, fix `package.json`, run `qd publish --dry-run` |
| `ENOTFOUND` | The plugin, package or token does not exist in the store | Check the name; `qd search <text>` |
| `ERATE` | Too many requests | Wait a little and retry |
| `ENETWORK` | The Plugin store could not be reached | Check your connection and `--registry`; `qd doctor` |
| `EUSAGE` | Wrong command, flag or argument (exit code 2) | `qd help <command>` |
| `ECONFIG` | `~/.qodalisrc` cannot be read or is not valid JSON | Fix or delete `~/.qodalisrc` |
| `EEXIST` | The folder to create (or the workflow file) already exists | Pick another name or remove it; `--force` for `qd ci github` |
| `EFORBIDDEN` | The token may not do this (it needs a browser sign-in) | Use the store's site, signed in with GitHub, to manage tokens and release claims |
| `EREMOTE` | The Plugin store answered with an error | Read the message; if it says internal error, retry later |
| `ENPM` | `npm publish` failed | Read npm's output; if the version is already on npm, `qd publish --skip-npm` |
| `ETIMEOUT` | The browser sign-in was not completed in time | `qd login` again, or `qd login --token <token>` |

More on each code: https://cli.qodalis.com/docs/qd/troubleshooting

## Migrating from @qodalis/create-cli-plugin

`qd init` replaces `@qodalis/create-cli-plugin`; the old package was removed in 3.0 (its last 2.x version stays on npm, deprecated). Use `npx -y qodalis@latest init`, or `pnpm run qd init` in the web-cli monorepo.

## Links

- Documentation: https://cli.qodalis.com/docs/qd
- Plugin store: https://plugins.qodalis.com
- Source: https://github.com/qodalis-solutions/web-cli (`packages/qodalis-cli`)
