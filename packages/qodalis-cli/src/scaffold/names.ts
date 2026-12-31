import { QdError } from '../errors';
import { NUGET_FOREIGN_PREFIXES, NUGET_ID, PYPI_NAME, isReservedServerPackage } from '../store/names';
import { validateFullPackageName } from './package-name';
import { toPascalCase } from './prompts';

export type PluginKind = 'web' | 'console' | 'server' | 'site-theme';
export type ServerPlatform = 'node' | 'python' | 'dotnet';
export const SERVER_PLATFORMS: ServerPlatform[] = ['node', 'python', 'dotnet'];

/**
 * What a server plugin is for (`--template`): `command` adds a command (the default), `cache-store` provides the server's cache store.
 * Further templates (a config store, an event transport) are added here and in `scaffold/server/templates.ts`, with no new option.
 */
export type ServerTemplate = 'command' | 'cache-store';
export const SERVER_TEMPLATES: ServerTemplate[] = ['command', 'cache-store'];
export const DEFAULT_SERVER_TEMPLATE: ServerTemplate = 'command';

/** Parses `--template` (empty: the default). */
export function parseTemplate(prog: string, raw: string | undefined): ServerTemplate {
    if (raw === undefined) return DEFAULT_SERVER_TEMPLATE;
    const value = raw.trim().toLowerCase();
    if (!(SERVER_TEMPLATES as string[]).includes(value)) {
        throw new QdError('EUSAGE', `unknown template "${raw}": use ${SERVER_TEMPLATES.join(' or ')}`, { hint: `Example: ${prog} init my-cache --kind server --template cache-store` });
    }
    return value as ServerTemplate;
}

/** The name of a Console page or a server plugin: a lower-case id (`kanban`, `data-sync`); it is also the server plugin id. */
export function validateKindName(value: string): true | string {
    if (!value) return 'Plugin name is required';
    if (value !== value.toLowerCase()) return 'Must be lowercase';
    if (/\s/.test(value)) return 'Must not contain spaces';
    if (!/^[a-z][a-z0-9-]*$/.test(value)) return 'Must start with a letter, only lowercase letters, numbers, and hyphens';
    if (value.length > 40) return 'At most 40 characters';
    if (/--|-$/.test(value)) return 'No double or trailing hyphens';
    return true;
}

/** The name of a site theme: the id of `theme.json`, 2 to 40 characters (the engine's `[a-z][a-z0-9-]{1,39}`). */
export function validateThemeName(value: string): true | string {
    const ok = validateKindName(value);
    if (ok !== true) return ok;
    return value.length < 2 ? 'At least 2 characters' : true;
}

/** `acme` for `@acme`, or undefined. */
const bare = (scope: string | undefined): string | undefined => (scope ? scope.replace(/^@/, '') : undefined);

/** The scope part of a scoped npm package name (`@acme/x` -> `@acme`), else undefined. */
export const scopeOfPackage = (packageName: string): string | undefined => (packageName.startsWith('@') ? packageName.slice(0, packageName.indexOf('/')) : undefined);

/** Console page: `@scope/console-<name>`, unscoped `<name>-qodalis-console`. */
export function deriveConsolePackageName(prog: string, name: string, scope: string | undefined): string {
    return validateFullPackageName(prog, scope ? `${scope}/console-${name}` : `${name}-qodalis-console`);
}

/** Site theme: `@scope/site-theme-<name>`, unscoped `<name>-qodalis-site-theme`. */
export function deriveSiteThemePackageName(prog: string, name: string, scope: string | undefined): string {
    return validateFullPackageName(prog, scope ? `${scope}/site-theme-${name}` : `${name}-qodalis-site-theme`);
}

/** Server plugin, npm: `@scope/server-plugin-<name>`, unscoped `<name>-qodalis-server-plugin`. */
export function deriveServerPackageName(prog: string, name: string, scope: string | undefined): string {
    return validateFullPackageName(prog, scope ? `${scope}/server-plugin-${name}` : `${name}-qodalis-server-plugin`);
}

const unusable = (prog: string, kind: string, name: string, why: string, flagHint: string): QdError =>
    new QdError('EUSAGE', `"${name}" is not a usable ${kind} name: ${why}`, { hint: `${flagHint} (e.g. ${prog} init <name> --kind server --scope yourname)` });

/** PyPI distribution name: `<scope>-qodalis-<name>`, unscoped `<name>-qodalis-server-plugin`. Never reserved (`qodalis-server*`, also after PEP 503 normalisation). */
export function derivePythonPackageName(prog: string, name: string, scope: string | undefined): string {
    const s = bare(scope);
    const full = s ? `${s}-qodalis-${name}` : `${name}-qodalis-server-plugin`;
    if (!PYPI_NAME.test(full)) throw unusable(prog, 'PyPI package', full, 'letters, digits, ".", "_" and "-" only, starting and ending with a letter or digit', 'Pick another scope or --package for the Python package');
    if (isReservedServerPackage('python', full)) throw unusable(prog, 'PyPI package', full, 'the store reserves qodalis-server* and qodalis-cli* (after PEP 503 normalisation) for the official plugins', 'Pick another --scope');
    return full;
}

/** The importable Python module of a distribution name (`acme-qodalis-kanban` -> `acme_qodalis_kanban`). */
export const pythonModuleName = (distribution: string): string => distribution.replace(/[^a-z0-9]+/g, '_');

/** NuGet id: `<Scope>.Qodalis.<Name>`, unscoped `<Name>.Qodalis`. Never `Qodalis.*`, `System.*` or `Microsoft.*`. */
export function deriveDotnetPackageName(prog: string, name: string, scope: string | undefined): string {
    const s = bare(scope);
    const full = s ? `${toPascalCase(s.replace(/[._~]+/g, '-'))}.Qodalis.${toPascalCase(name)}` : `${toPascalCase(name)}.Qodalis`;
    const lower = full.toLowerCase();
    if (!NUGET_ID.test(full)) throw unusable(prog, 'NuGet package id', full, 'letters, digits, ".", "_" and "-" only', 'Pick another --scope');
    if (lower.startsWith('qodalis.') || isReservedServerPackage('dotnet', full)) throw unusable(prog, 'NuGet package id', full, 'ids starting with "Qodalis." are reserved for the official plugins', 'Pick another --scope');
    if (NUGET_FOREIGN_PREFIXES.some((prefix) => lower.startsWith(prefix))) throw unusable(prog, 'NuGet package id', full, 'nuget.org reserves System.* and Microsoft.* for others', 'Pick another --scope');
    return full;
}

/** Parses `--platform` values (repeated flags and/or comma lists) into the distinct platforms, in node, python, dotnet order; empty means `['node']`. */
export function parsePlatforms(prog: string, raw: string | string[] | undefined): ServerPlatform[] {
    const values = (Array.isArray(raw) ? raw : raw ? [raw] : []).flatMap((v) => v.split(',')).map((v) => v.trim().toLowerCase()).filter(Boolean);
    const bad = values.find((v) => !(SERVER_PLATFORMS as string[]).includes(v));
    if (bad) throw new QdError('EUSAGE', `unknown platform "${bad}": use node, python or dotnet`, { hint: `Example: ${prog} init kanban --kind server --platform node,python` });
    const set = new Set<ServerPlatform>(['node', ...(values as ServerPlatform[])]); // the store lists a server plugin through its npm package: node is always generated
    return SERVER_PLATFORMS.filter((p) => set.has(p));
}

/** `kanban-board` -> `Kanban board`. */
export const titleOf = (name: string): string => {
    const words = name.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
};

export interface ConsoleAnswers {
    /** Page id, validated by `validateKindName`. */
    name: string;
    description: string;
    /** The npm package name (`@scope/console-<name>` or `<name>-qodalis-console`); never reserved. */
    packageName: string;
    /** Title shown in the Console menu. */
    title: string;
    /** One emoji. */
    icon: string;
}

export interface ServerAnswers {
    /** What the plugin is for; `command` when absent. */
    template?: ServerTemplate;
    /** The server plugin id (`qodalis.plugin`), validated by `validateKindName`. */
    name: string;
    description: string;
    title: string;
    icon: string;
    /** Always contains `node`, in node, python, dotnet order. */
    platforms: ServerPlatform[];
    /** npm package (node platform). */
    packageName: string;
    /** PyPI distribution and its importable module, when python is selected. */
    pythonPackage: string;
    pythonModule: string;
    /** NuGet id, when dotnet is selected. */
    dotnetPackage: string;
}

export interface SiteThemeAnswers {
    /** The theme id (`theme.json` id), validated by `validateThemeName`. */
    name: string;
    /** The name shown in the Console and the Plugin store. */
    title: string;
    description: string;
    /** `author` of theme.json. */
    author: string;
    /** The npm package name (`@scope/site-theme-<name>` or `<name>-qodalis-site-theme`); never reserved. */
    packageName: string;
    /** Adds js/theme.js, a small script, and the button it drives. */
    withScript: boolean;
}
