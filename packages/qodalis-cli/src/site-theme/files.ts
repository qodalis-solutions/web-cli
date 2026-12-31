import * as fs from 'fs';
import * as path from 'path';
import { Problem, filesPatternCovers } from '../publish/manifest';

/** What a theme package may hold at its root (the engine's package rules): anything else is an `unknown_file` there. */
export const THEME_ROOTS = ['theme.json', 'screenshots', 'fonts', 'assets', 'css', 'js', 'blocks', 'parts', 'pages', 'sections', 'licenses', 'README.md', 'LICENSE', 'LICENSE.md'];
const ALWAYS_PACKED = /^(package\.json|readme(\.[a-z]+)?|licen[cs]e(\.[a-z]+)?)$/i;

const forbiddenEntry = (relative: string): boolean => relative.split('/').some((segment) => segment.startsWith('.') || segment === 'node_modules') || relative.endsWith('.zip');

/** Every file of the folder the engine reads: it skips hidden entries, node_modules and .zip files. */
export function themeFilesOnDisk(dir: string): string[] {
    const out: string[] = [];
    const walk = (at: string, prefix: string) => {
        for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(path.join(at, entry.name), relative);
            else if (entry.isFile() && !entry.name.endsWith('.zip')) out.push(relative);
        }
    };
    walk(dir, '');
    return out.sort();
}

/**
 * The npm `files` list of a theme against the folder. Errors: no `files`; a pattern that reaches outside the theme layout
 * (`.`, `*`, `src`, `..`, an absolute path); a file of the theme the patterns leave out (the engine would check it, the
 * package would not carry it); a pattern that packs a hidden file, node_modules or a .zip.
 */
export function checkThemeFiles(manifest: Record<string, unknown>, dir: string): Problem[] {
    const problems: Problem[] = [];
    const error = (message: string) => problems.push({ level: 'error', code: 'EMANIFEST', field: 'files', message });
    const list = manifest.files;
    if (!Array.isArray(list) || !list.every((f) => typeof f === 'string')) {
        error('a theme needs "files": the folders it ships (theme.json, screenshots, css, blocks, parts, pages ...); without it npm packs everything, hidden files included');
        return problems;
    }
    const patterns = list as string[];
    const positive = patterns.filter((p) => !p.startsWith('!'));
    for (const pattern of positive) {
        const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
        const root = clean.split('/')[0];
        if (clean.startsWith('/') || clean.split('/').includes('..') || /[\\\u0000-\u001f]/.test(clean)) error(`"${pattern}" is not a path inside the package`);
        else if (!THEME_ROOTS.includes(root)) error(`"${pattern}" is not part of a theme package: only ${THEME_ROOTS.join(', ')} are allowed (the Plugin store and the engine refuse any other file)`);
    }
    const negative = patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
    const covered = (file: string): boolean => positive.some((p) => filesPatternCovers(p, file)) && !negative.some((p) => filesPatternCovers(p, file));
    const onDisk = themeFilesOnDisk(dir);
    const left = onDisk.filter((file) => !ALWAYS_PACKED.test(file) && !covered(file));
    if (left.length) error(`${left.length === 1 ? 'this file is' : `these ${left.length} files are`} not covered by "files" and would be left out of the package: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ', ...' : ''}`);
    // a pattern that can reach hidden files or node_modules: list the real hidden entries the patterns would pack
    const packedForbidden = hiddenOnDisk(dir).filter(covered);
    if (packedForbidden.length) error(`"files" packs ${packedForbidden.slice(0, 5).join(', ')}: hidden files, node_modules and .zip files are not part of a theme`);
    return problems;
}

function hiddenOnDisk(dir: string): string[] {
    const out: string[] = [];
    const walk = (at: string, prefix: string) => {
        for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
            if (entry.name === 'node_modules') continue; // npm never packs it
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(path.join(at, entry.name), relative);
            else if (forbiddenEntry(relative)) out.push(relative);
        }
    };
    walk(dir, '');
    return out;
}
