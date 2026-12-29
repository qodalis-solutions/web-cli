#!/usr/bin/env node
// Fails when a name of the server before 3.1 is left in this repository. The web CLI keeps its own names
// (`@qodalis/cli`, `@qodalis/cli-server` the client plugin, `qcli-linked-servers`, ...): only what names
// the SERVER is forbidden. Exceptions are listed in tools/check-server-names.allow.
//
//   node tools/check-server-names.mjs          check the tracked files
//   node --test tools/check-server-names.test.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** [name, regex]: the old server names. `qodalis_cli` is not the web CLI's WebAssembly (`qodalis_cli_wasm`) or a translation key (`install_qodalis_cli_guid`). */
export const FORBIDDEN = [
    ['/qcli in a path', /\/qcli\b(?!-)/],
    ['qcli_pat_', /qcli_pat_/],
    ['QCLI_', /\bQCLI_/],
    ['@qodalis/cli-server-node', /cli-server-node/],
    ['@qodalis/cli-server-abstractions', /@qodalis\/cli-server-abstractions|(?<![\w-])qodalis\/cli-server-abstractions/],
    ['@qodalis/cli-server-plugin-', /cli-server-plugin-/],
    ['@qodalis/cli-server-portal', /cli-server-portal/],
    ['qodalis-cli-server', /qodalis-cli-server/],
    ['Qodalis.Cli', /Qodalis\.Cli\b/],
    ['qodalis_cli', /qodalis_cli(?!_wasm|_guid)/],
    ['Qcli inside a name (X-Qcli-, ApplyQcliTasks, ...)', /Qcli/],
    ['qcli_ identifier (qcli_identity, ...)', /qcli_(?!pat_)\w/],
    ['vnd.qcli', /vnd\.qcli/],
    ['CliAdminBuilder and the other Cli*Builder of the servers', /\bCli(Admin|Audit|Jobs|Portal|PublicApi|Users|Docs)Builder\b/],
    // Server helpers renamed in 3.1 (the web CLI's own `cliPermissionMatches` in @qodalis/cli-core keeps its name)
    ['server helper cli* (renamed qd*)', /\bcli(Etag|WeakEtag|NotModified|SendCached|ResponseCache|ResponseCacheKey|ResponseUncacheable|ResponseNotStoredReason|ConfigConditionHolds|ConfigContext|ConfigOriginOf|ConfigValuesEqual|DatabaseName|EventBusFromBroadcast|EventBusWithSource|EventLimitProblem|EventPatternMatches|PluginConfigManifest)\b/],
    ['server constant CLI_* (renamed QD_*)', /\bCLI_(SECRET_|CONFIG_(AUDIT|CHANGED|CHOICE|ENTRY|KEY|PROVIDER|SECRET|STORE)|SERVER_(PLUGIN|RESTART)|CONNECTION|NOTIFICATION|PLUGIN_(ID|LOAD)|INSTALLED_PLUGIN|UPDATES_)/],
    ['server helper cli_* (renamed qd_*)', /\bcli_(etag|weak_etag|not_modified|send_cached|response_cache_key|response_uncacheable|response_not_stored_reason|config_[a-z_]+|database_name|event_bus[a-z_]*|event_limit_problem|event_pattern_matches|permission_matches|admin_builder|audit_builder|jobs_builder|users_builder|portal_builder|public_api_builder|docs_builder)\b/],
];

/** Parses the allow file: `path-or-prefix/ | pattern | reason`; `*` matches any line of the path. */
export function parseAllow(text) {
    return text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => {
            const [path, pattern, ...reason] = l.split('|').map((p) => p.trim());
            if (!path || !pattern || reason.join('').length === 0) throw new Error(`allow entry needs "path | pattern | reason": ${l}`);
            return { path, pattern: pattern === '*' ? null : pattern };
        });
}

export function isAllowed(file, line, allow) {
    return allow.some((a) => (a.path.endsWith('/') ? file.startsWith(a.path) : file === a.path) && (a.pattern === null || line.includes(a.pattern)));
}

export function findViolations(files, read, allow) {
    const found = [];
    for (const file of files) {
        let text;
        try {
            text = read(file);
        } catch {
            continue;
        }
        if (text.includes('\0')) continue;
        text.split('\n').forEach((line, i) => {
            for (const [name, re] of FORBIDDEN) {
                if (re.test(line) && !isAllowed(file, line, allow)) found.push({ file, line: i + 1, name, text: line.trim().slice(0, 140) });
            }
        });
    }
    return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const allow = parseAllow(readFileSync(join(root, 'tools/check-server-names.allow'), 'utf8'));
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\0').filter(Boolean);
    const found = findViolations(files, (f) => readFileSync(join(root, f), 'utf8'), allow);
    if (found.length) {
        for (const v of found) console.error(`${v.file}:${v.line}: ${v.name}: ${v.text}`);
        console.error(`\n${found.length} old server name(s) found. Rename them, or add the line to tools/check-server-names.allow with the reason.`);
        process.exit(1);
    }
    console.log(`check-server-names: ${files.length} files, no old server name outside the allow-list.`);
}
