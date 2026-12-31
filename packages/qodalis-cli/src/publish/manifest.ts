import * as fs from 'fs';
import * as path from 'path';
import { WEB_API_VERSION } from '../web-api';
import { NUGET_ID, PYPI_NAME, SERVER_PLUGIN_ID, isReservedServerPackage, isValidNpmName } from '../store/names';

// The rules below mirror the store's strict reader (cli-marketplace server/src/marketplace/metadata.ts):
// a package that passes here is one the indexer reads the same way.

export const PLUGIN_KEYWORD = 'qodalis-cli-plugin';
export const CONSOLE_KEYWORD = 'qodalis-console-plugin';
export const DASHBOARD_KEYWORD = 'qodalis-dashboard-plugin';
export const SERVER_KEYWORD = 'qodalis-server-plugin';
export const SITE_THEME_KEYWORD = 'qodalis-site-theme';
export const CORE_PACKAGE = '@qodalis/cli-core';
export { WEB_API_VERSION };
export const DEFAULT_EXTENSION_JS = 'dist/extension.js';
export const DEFAULT_EXTENSION_CSS = 'dist/extension.css';
const OFFICIAL_CONSOLE_PREFIXES = ['@qodalis/console-module-', '@qodalis/cli-dashboard-module-'];

export type PluginKindLabel = 'web' | 'console' | 'server' | 'site-theme';

export interface Problem {
    level: 'error' | 'warn';
    code: 'EMANIFEST';
    field: string;
    message: string;
}

export interface ManifestReport {
    name?: string;
    version?: string;
    kind: PluginKindLabel;
    /** The claim code in `qodalis.publisher`, lower-cased. */
    claimCode?: string;
    /** web: the bundle path; console: the extension js. */
    entry?: string;
    problems: Problem[];
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

type Manifest = Record<string, unknown>;

const blockOf = (manifest: Manifest): Record<string, unknown> =>
    manifest.qodalis && typeof manifest.qodalis === 'object' && !Array.isArray(manifest.qodalis) ? (manifest.qodalis as Record<string, unknown>) : {};

/** A path inside a package: relative, no `..`, no backslashes or control characters (the store's rule). */
export function safePackagePath(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const p = value.trim().replace(/^\.\//, '');
    if (!p || p.length > 300 || p.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(p)) return undefined;
    if (p.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) return undefined;
    return p;
}

/** The web bundle: `unpkg`, then `umd`, then `main`; the first `.js` path only. Also says which field it came from. */
export function resolveBundlePath(manifest: Manifest): { path: string; field: string } | undefined {
    for (const field of ['unpkg', 'umd', 'main']) {
        const p = safePackagePath(manifest[field]);
        if (p && p.endsWith('.js')) return { path: p, field };
    }
    return undefined;
}

function exportPath(manifest: Manifest, key: string): string | undefined {
    const exports = manifest.exports;
    if (!exports || typeof exports !== 'object' || Array.isArray(exports)) return undefined;
    return safePackagePath((exports as Record<string, unknown>)[key]);
}

/** A Console plugin's files: `qodalis.extension`, else `exports['./extension.js']`, else `dist/extension.js`. */
export function resolveExtensionPaths(manifest: Manifest): { js: string; css?: string; cssDeclared: boolean } | undefined {
    const declared = blockOf(manifest).extension;
    let js: string | undefined;
    let css: string | undefined;
    let cssDeclared = false;
    if (typeof declared === 'string') {
        js = safePackagePath(declared);
        if (!js) return undefined;
    } else if (declared && typeof declared === 'object' && !Array.isArray(declared)) {
        const entry = declared as Record<string, unknown>;
        if (entry.js !== undefined) {
            js = safePackagePath(entry.js);
            if (!js) return undefined;
        }
        if (entry.css !== undefined) {
            css = safePackagePath(entry.css);
            if (!css || !css.endsWith('.css')) return undefined;
            cssDeclared = true;
        }
    }
    js ??= exportPath(manifest, './extension.js') ?? DEFAULT_EXTENSION_JS;
    if (!js.endsWith('.js') && !js.endsWith('.mjs')) return undefined;
    if (!css) {
        const exported = exportPath(manifest, './extension.css');
        if (exported && exported.endsWith('.css')) {
            css = exported;
            cssDeclared = true;
        }
    }
    return { js, css: css ?? DEFAULT_EXTENSION_CSS, cssDeclared };
}

/** The kind the manifest declares, as the store reads it (`console` is the wire kind `dashboard`). */
export function detectKind(manifest: Manifest, name: string): PluginKindLabel {
    const block = blockOf(manifest);
    if (block.kind === 'site-theme') return 'site-theme';
    if (block.kind === 'console' || block.kind === 'dashboard') return 'console';
    if (block.kind === 'web' || block.kind === 'server') return block.kind;
    if (block.extension !== undefined || block.consoleApi !== undefined || block.dashboardApi !== undefined) return 'console';
    const keywords = Array.isArray(manifest.keywords) ? manifest.keywords : [];
    if (keywords.includes(CONSOLE_KEYWORD) || keywords.includes(DASHBOARD_KEYWORD)) return 'console';
    if (keywords.includes(SERVER_KEYWORD)) return 'server';
    if (keywords.includes(SITE_THEME_KEYWORD)) return 'site-theme';
    return OFFICIAL_CONSOLE_PREFIXES.some((prefix) => name.startsWith(prefix)) ? 'console' : 'web';
}

/** `qodalis.publisher` read strictly: a string, trimmed, lower-cased, at most 100 characters. */
export function claimCodeOf(manifest: Manifest): string | undefined {
    const value = blockOf(manifest).publisher;
    if (typeof value !== 'string') return undefined;
    const code = value.trim().toLowerCase();
    return code && code.length <= 100 ? code : undefined;
}

/** Does an npm `files` pattern cover the path? Handles plain paths, folders, `*` and `**`; negations never cover. */
export function filesPatternCovers(pattern: string, file: string): boolean {
    if (pattern.startsWith('!')) return false;
    const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
    if (clean === file || file.startsWith(clean + '/')) return true;
    const source = clean
        .split('**')
        .map((part) => part.split('*').map((s) => s.replace(/[.+^${}()|[\]\\?]/g, '\\$&')).join('[^/]*'))
        .join('.*');
    return new RegExp(`^${source}(?:/.*)?$`).test(file);
}

type Report = (field: string, message: string) => void;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const CAPABILITY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CONFIG_KEY = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const CONFIG_TYPES = ['string', 'number', 'boolean', 'string[]', 'enum', 'json', 'duration', 'url', 'secret'];
export const SERVER_PLATFORM_KEYS = ['node', 'python', 'dotnet'];

/** `qodalis.config` (`{ entries: [...] }` or a bare array), the part both kinds share: keys, unique, types. `secret` is for server plugins only. */
function checkConfig(block: Record<string, unknown>, allowSecret: boolean, error: Report, warn: Report): void {
    if (block.config === undefined) return;
    const entries = Array.isArray(block.config) ? block.config : isObject(block.config) ? block.config.entries : undefined;
    if (!Array.isArray(entries)) return error('qodalis.config', 'must be { "entries": [ ... ] } (or an array of entries)');
    if (entries.length > 50) error('qodalis.config', `at most 50 entries (found ${entries.length})`);
    const keys = new Set<string>();
    entries.forEach((entry, i) => {
        if (!isObject(entry)) return error('qodalis.config', `entry ${i + 1} is not an object`);
        const key = entry.key;
        if (typeof key !== 'string' || !CONFIG_KEY.test(key)) return error('qodalis.config', `entry ${i + 1}: "key" must match ${CONFIG_KEY} (found ${JSON.stringify(key)})`);
        if (keys.has(key)) error('qodalis.config', `entry ${i + 1}: duplicate key "${key}"`);
        keys.add(key);
        const type = entry.type;
        if (typeof type !== 'string' || !CONFIG_TYPES.includes(type)) error('qodalis.config', `entry ${i + 1} (${key}): "type" must be one of ${CONFIG_TYPES.filter((t) => allowSecret || t !== 'secret').join(', ')}`);
        else if (type === 'secret' && !allowSecret) error('qodalis.config', `entry ${i + 1} (${key}): a Console page runs in the browser, so it cannot have a "secret" setting`);
        if (type === 'enum' && !(isObject(entry.validation) && Array.isArray(entry.validation.options) && entry.validation.options.length > 0)) error('qodalis.config', `entry ${i + 1} (${key}): an enum needs validation.options`);
    });
    if (JSON.stringify(block.config).length > 32 * 1024) warn('qodalis.config', 'larger than 32 KB: the store rejects it');
}

/** The Console page's `qodalis` fields the store reads (consoleApi, title, icon, serverPackages, config). */
function checkConsoleBlock(manifest: Manifest, error: Report, warn: Report): void {
    const block = blockOf(manifest);
    const api = block.consoleApi ?? block.dashboardApi;
    // store metadata.ts: a safe integer from 1 to 999, else the default
    if (api !== undefined && !(typeof api === 'number' && Number.isSafeInteger(api) && api > 0 && api < 1000)) error('qodalis.consoleApi', 'must be a positive integer below 1000 (the Console API the page needs)');
    if (block.title !== undefined && (typeof block.title !== 'string' || !block.title.trim())) error('qodalis.title', 'must be a non-empty string');
    if (block.icon !== undefined && (typeof block.icon !== 'string' || !block.icon.trim())) error('qodalis.icon', 'must be an emoji string');
    const packages = block.serverPackages;
    if (packages !== undefined) {
        const list = Array.isArray(packages) && packages.every((p) => typeof p === 'string');
        const map = isObject(packages) && Object.entries(packages).every(([k, v]) => SERVER_PLATFORM_KEYS.includes(k) && typeof v === 'string');
        if (!list && !map) error('qodalis.serverPackages', 'must be a list of package names or { "node", "dotnet", "python" } with string values');
    }
    checkConfig(block, false, error, warn);
}

/** The server plugin's `qodalis` block (plugin id, platforms, runtime entry, dependencies, settings); returns the entry path. */
function checkServerBlock(manifest: Manifest, exists: FileExists, error: Report, warn: Report): string | undefined {
    const block = blockOf(manifest);
    if (block.plugin !== undefined && (typeof block.plugin !== 'string' || !SERVER_PLUGIN_ID.test(block.plugin))) error('qodalis.plugin', 'the plugin id must be 1 to 64 lower case letters, digits and hyphens, starting with a letter or digit (e.g. "kanban")'); // store server-plugins.ts SERVER_PLUGIN_ID
    if (block.title !== undefined && (typeof block.title !== 'string' || !block.title.trim())) error('qodalis.title', 'must be a non-empty string');
    if (block.icon !== undefined && (typeof block.icon !== 'string' || !block.icon.trim())) error('qodalis.icon', 'must be an emoji string');
    if (block.platforms !== undefined) {
        if (!isObject(block.platforms)) error('qodalis.platforms', 'must be { "python": "<PyPI name>", "dotnet": "<NuGet id>" }');
        else {
            for (const [platform, value] of Object.entries(block.platforms)) {
                if (!SERVER_PLATFORM_KEYS.includes(platform)) error('qodalis.platforms', `unknown platform "${platform}" (use python or dotnet; the npm package is the node platform)`);
                else if (typeof value !== 'string' || !value.trim()) error('qodalis.platforms', `"${platform}" must be the package name on that registry`);
                else if (platform === 'python' || platform === 'dotnet') {
                    // the store's rules (server-plugins.ts PYPI_NAME, NUGET_ID, isReservedServerPackage): a version with another name is skipped
                    if (!(platform === 'python' ? PYPI_NAME : NUGET_ID).test(value)) error('qodalis.platforms', `"${platform}": "${value}" is not a valid ${platform === 'python' ? 'PyPI' : 'NuGet'} package name`);
                    else if (isReservedServerPackage(platform, value)) error('qodalis.platforms', `"${platform}": "${value}" is reserved for the official plugins (${platform === 'python' ? 'qodalis-server*, also as qodalis_server.* after PEP 503 normalisation' : 'Qodalis.Server*'})`);
                }
            }
        }
    }
    let entry: string | undefined;
    if (block.entry !== undefined) {
        const p = safePackagePath(block.entry);
        if (!p || !/\.c?js$/.test(p)) error('qodalis.entry', 'must be a relative .js or .cjs path inside the package (the module the server loads; server-node does not load .mjs)');
        else {
            entry = p;
            if (!exists(p)) error('qodalis.entry', `the runtime entry "${p}" does not exist: run your build first (npm run build)`);
        }
    }
    if (block.autoInstall !== undefined && typeof block.autoInstall !== 'boolean') error('qodalis.autoInstall', 'must be true or false');
    if (block.autoInstall === true && block.entry === undefined) warn('qodalis.autoInstall', 'no qodalis.entry: the store treats the plugin as "needs setup in code", whatever autoInstall says');
    for (const field of ['requires', 'optional']) {
        const value = block[field];
        if (value === undefined) continue;
        if (!isObject(value)) error(`qodalis.${field}`, 'must be { "<plugin id>": "<version range>" }');
        else {
            for (const [id, range] of Object.entries(value)) {
                const ok = typeof range === 'string' || (field === 'requires' && isObject(range) && typeof range.range === 'string');
                if (!SERVER_PLUGIN_ID.test(id)) error(`qodalis.${field}`, `"${id}" is not a plugin id`);
                else if (!ok) error(`qodalis.${field}`, `"${id}": the range must be a string${field === 'requires' ? ' (or { "range", "order": "before" })' : ''}`);
            }
        }
    }
    for (const field of ['requiresCapability', 'provides']) {
        const value = block[field];
        if (value === undefined) continue;
        if (!Array.isArray(value) || !value.every((c) => typeof c === 'string' && CAPABILITY.test(c))) error(`qodalis.${field}`, 'must be a list of capability names (lower case letters, digits, ".", "_", "-")');
    }
    checkConfig(block, true, error, warn);
    return entry;
}

export type FileExists = (relative: string) => boolean;

const keywordsOf = (manifest: Manifest): string[] => (Array.isArray(manifest.keywords) ? manifest.keywords.filter((k): k is string => typeof k === 'string') : []);
const hasDependency = (manifest: Manifest, name: string) =>
    ['dependencies', 'peerDependencies'].some((field) => {
        const value = manifest[field];
        return value !== null && typeof value === 'object' && name in (value as object);
    });

/** The range a manifest gives `@qodalis/cli-core` (peer, else regular dependency). */
function coreRangeOf(manifest: Manifest): string | undefined {
    for (const field of ['peerDependencies', 'dependencies']) {
        const value = manifest[field];
        const range = value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[CORE_PACKAGE] : undefined;
        if (typeof range === 'string') return range;
    }
    return undefined;
}

/** Runs every check on a parsed package.json. `exists` tells whether a path inside the package is a file. */
export function checkManifest(manifest: Manifest, exists: FileExists): ManifestReport {
    const problems: Problem[] = [];
    const error = (field: string, message: string) => problems.push({ level: 'error', code: 'EMANIFEST', field, message });
    const warn = (field: string, message: string) => problems.push({ level: 'warn', code: 'EMANIFEST', field, message });

    const name = typeof manifest.name === 'string' ? manifest.name : undefined;
    const version = typeof manifest.version === 'string' ? manifest.version : undefined;
    if (!isValidNpmName(name)) error('name', `"${String(manifest.name ?? '')}" is not a valid npm package name (lower case, optional @scope/)`);
    if (!version || !SEMVER.test(version)) error('version', `"${String(manifest.version ?? '')}" is not a valid semver version`);
    if (manifest.private === true) error('private', 'the package is private ("private": true); npm will not publish it');

    if (name && /^(@qodalis\/|qodalis$|qodalis-cli)/.test(name)) {
        warn('name', `"${name}" is a reserved name: the store only lists it for the Qodalis team (use your own scope, e.g. @yourname/cli-x)`);
    }
    const kind = detectKind(manifest, name ?? '');
    const keywords = keywordsOf(manifest);
    if (kind === 'site-theme') {
        // the Plugin store finds a theme by qodalis.kind or the keyword; qd asks for both so a theme is found either way
        if (blockOf(manifest).kind !== 'site-theme') error('qodalis.kind', 'a site theme needs "qodalis": { "kind": "site-theme" }');
        if (!keywords.includes(SITE_THEME_KEYWORD)) error('keywords', `keywords must include "${SITE_THEME_KEYWORD}" (the Plugin store lists a theme by it)`);
    } else if (![PLUGIN_KEYWORD, CONSOLE_KEYWORD, DASHBOARD_KEYWORD, SERVER_KEYWORD].some((k) => keywords.includes(k))) {
        const wanted = kind === 'console' ? CONSOLE_KEYWORD : kind === 'server' ? SERVER_KEYWORD : PLUGIN_KEYWORD;
        error('keywords', `keywords must include "${wanted}" (the store lists only packages with a Qodalis plugin keyword)`);
    }
    if (typeof manifest.description !== 'string' || !manifest.description.trim()) warn('description', 'no description: the store shows it in search results');

    let entry: string | undefined;
    if (kind === 'site-theme') {
        // no bundle: the package is the theme folder itself; the engine's theme check and checkThemeFiles read the rest
    } else if (kind === 'web') {
        const bundle = resolveBundlePath(manifest);
        if (!bundle) {
            error('main', 'no browser bundle: set "unpkg", "umd" or "main" to a .js file inside the package (e.g. "umd/index.global.js")');
        } else {
            entry = bundle.path;
            if (!exists(bundle.path)) error(bundle.field, `the bundle "${bundle.path}" does not exist: run your build first (npm run build)`);
            if (Array.isArray(manifest.files) && bundle.field !== 'main') {
                const patterns = manifest.files.filter((f): f is string => typeof f === 'string');
                if (!patterns.some((pattern) => filesPatternCovers(pattern, bundle.path))) {
                    warn('files', `"files" does not include the bundle "${bundle.path}": it would be left out of the npm package`);
                }
            }
        }
        const api = blockOf(manifest).apiVersion;
        const rebuild = `rebuild it against @qodalis/cli-core ${WEB_API_VERSION} (module \`apiVersion: API_VERSION\`), then set "qodalis.apiVersion": ${WEB_API_VERSION}`;
        if (typeof api === 'number' && api < WEB_API_VERSION) {
            error('qodalis.apiVersion', `the plugin is built for CLI ${api}, but the CLI loads plugins for ${WEB_API_VERSION} and up: ${rebuild}`);
        } else if (api === undefined) {
            // No declared API: the core range it depends on says which CLI it was built for
            const range = coreRangeOf(manifest);
            // only a plain `^2` / `~2.5` / `2.x` range says which CLI it was built for; `>=2 <4` does not. A range
            // that admits 3.x (`^2.0.0 || ^3`) is fine: every alternative of it has to point at an older CLI to warn
            const olderOnly =
                !!range &&
                range.split('||').every((alt) => {
                    const major = Number(/^[\^~]?\s*v?(\d+)(?:\.|$)/.exec(alt.trim())?.[1]);
                    return Number.isFinite(major) && major < WEB_API_VERSION;
                });
            if (olderOnly) {
                warn('qodalis.apiVersion', `no qodalis.apiVersion, and ${CORE_PACKAGE} "${range}" points at a CLI older than ${WEB_API_VERSION}: ${rebuild}`);
            }
        }
        if (!hasDependency(manifest, CORE_PACKAGE)) warn('peerDependencies', `${CORE_PACKAGE} is not in peerDependencies: the store uses its range to check compatibility`);
    } else if (kind === 'console') {
        const extension = resolveExtensionPaths(manifest);
        if (!extension) {
            error('qodalis.extension', 'the Console extension path is not a .js file inside the package');
        } else {
            entry = extension.js;
            if (!exists(extension.js)) error('qodalis.extension', `the Console extension "${extension.js}" does not exist: run your build first (npm run build)`);
            if (extension.cssDeclared && extension.css && !exists(extension.css)) error('qodalis.extension', `the declared stylesheet "${extension.css}" does not exist: the store rejects a version without it (run your build first, or drop it from qodalis.extension)`);
        }
        checkConsoleBlock(manifest, error, warn);
    } else if (kind === 'server') {
        entry = checkServerBlock(manifest, exists, error, warn);
    }

    return { name, version, kind, claimCode: claimCodeOf(manifest), entry, problems };
}

export type ReadResult = { manifest: Manifest } | { error: string };

/** Reads `<dir>/package.json`; `error` says what is wrong (missing, not JSON, not an object). */
export function readPackageJson(dir: string): ReadResult {
    const file = path.join(dir, 'package.json');
    let text: string;
    try {
        text = fs.readFileSync(file, 'utf-8');
    } catch {
        return { error: `no package.json in ${dir}` };
    }
    try {
        const data = JSON.parse(text);
        if (data === null || typeof data !== 'object' || Array.isArray(data)) return { error: `${file} is not a JSON object` };
        return { manifest: data as Manifest };
    } catch (e) {
        return { error: `${file} is not valid JSON (${(e as Error).message})` };
    }
}

/** `checkManifest` against the files on disk below `dir`. */
export function checkPackageDir(manifest: Manifest, dir: string): ManifestReport {
    return checkManifest(manifest, (relative) => {
        try {
            return fs.statSync(path.join(dir, relative)).isFile();
        } catch {
            return false;
        }
    });
}

export const errorsOf = (report: ManifestReport): Problem[] => report.problems.filter((p) => p.level === 'error');
export const warningsOf = (report: ManifestReport): Problem[] => report.problems.filter((p) => p.level === 'warn');

export function claimSnippet(code: string): string {
    return `"qodalis": { "publisher": "${code}" }`;
}
