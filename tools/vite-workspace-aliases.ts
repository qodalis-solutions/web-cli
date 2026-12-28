import path from 'node:path';

/**
 * Packages that the presets (and the demos that use them) import from `dist/`, which sits outside any
 * `node_modules`: each needs an alias, because the presets' own imports resolve from `dist/` upwards.
 * One list for every Vite app: a new moved package is one edit here.
 */
export const PRESET_PACKAGES = [
    'nano',
    'htop',
    'text',
    'datetime',
    'convert',
    'browser',
    'system',
    'debug',
    'server',
    'preset-standard',
    'preset-full',
] as const;

/** `@qodalis/cli-<name>` -> `<workspace>/dist/<name>/public-api.mjs` for the preset packages. */
export function presetAliases(appDir: string): Record<string, string> {
    const dist = path.resolve(appDir, '../../dist');
    return Object.fromEntries(
        PRESET_PACKAGES.map((name) => [`@qodalis/cli-${name}`, path.join(dist, name, 'public-api.mjs')]),
    );
}
