import { QdError } from '../errors';

// Copied from the store's strict reader (cli-marketplace server/src/marketplace/metadata.ts).
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** True for a valid npm package name (lower case, at most 214 characters, optional scope). */
export function isValidNpmName(name: unknown): name is string {
    return typeof name === 'string' && name.length > 0 && name.length <= 214 && NPM_NAME.test(name);
}

/** What a claim covers: the lower-case scope (`@acme`) of a scoped package, else the exact lower-case name. */
export function ownerKeyOf(name: string): string {
    const lower = name.toLowerCase();
    return lower.startsWith('@') && lower.includes('/') ? lower.slice(0, lower.indexOf('/')) : lower;
}

/** Throws EUSAGE for anything that is not an npm package name. */
export function requirePackageName(prog: string, value: string): string {
    if (!isValidNpmName(value)) {
        throw new QdError('EUSAGE', `"${value}" is not a valid npm package name`, { hint: `Use the name from package.json, e.g. @acme/cli-kanban (lower case). Run: ${prog} help` });
    }
    return value;
}

// Copied from the store's server plugin rules (cli-marketplace server/src/marketplace/server-plugins.ts).
export const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
export const NUGET_ID = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]{0,98})$/;
export const SERVER_PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** PyPI compares names with runs of `-`, `_` and `.` as one `-` (PEP 503); npm and NuGet ignore case (store `packageKey`). */
export const packageKey = (platform: 'node' | 'python' | 'dotnet', name: string): string => (platform === 'python' ? name.toLowerCase().replace(/[-_.]+/g, '-') : name.toLowerCase());

/** The PyPI and NuGet names only the official plugins may use (store `isReservedServerPackage`): both the 3.1 names and the 3.0 ones stay reserved. */
export function isReservedServerPackage(platform: 'python' | 'dotnet', name: string): boolean {
    const key = packageKey(platform, name);
    if (platform === 'python') return key === 'qodalis-server' || key.startsWith('qodalis-server-') || key === 'qodalis-cli' || key.startsWith('qodalis-cli-');
    return key === 'qodalis.server' || key.startsWith('qodalis.server.') || key === 'qodalis.cli' || key.startsWith('qodalis.cli.');
}

/** Prefixes nuget.org reserves for others: a package by anyone else cannot use them. */
export const NUGET_FOREIGN_PREFIXES = ['system.', 'microsoft.'];
