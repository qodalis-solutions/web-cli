// Replaces `workspace:` specifiers in dist/*/package.json files before npm publish
// (the pnpm workspace protocol is not resolved by npm publish). Run by deploy.yml with no arguments.
//
//   dependencies, devDependencies: every `workspace:` specifier becomes the exact version.
//   peerDependencies: the specifier is honoured, so hosts are not forced to upgrade in lockstep:
//       workspace:^ -> ^<version>, workspace:~ -> ~<version>, workspace:* (or anything else) -> <version>.
//
// The logic is exported for tools/resolve-workspace-deps.test.js.
const fs = require('fs');
const path = require('path');

/** The published range for a `workspace:` specifier of the given dependency type. */
function resolveSpecifier(specifier, version, depType) {
    if (depType === 'peerDependencies') {
        if (specifier === 'workspace:^') return `^${version}`;
        if (specifier === 'workspace:~') return `~${version}`;
    }
    return version;
}

/**
 * Resolves the `workspace:` specifiers of a package.json object in place.
 * Returns { changed, unresolved } (names without a known version stay untouched).
 */
function resolvePackage(pkg, versionMap) {
    let changed = false;
    const unresolved = [];
    for (const depType of ['dependencies', 'peerDependencies', 'devDependencies']) {
        if (!pkg[depType]) continue;
        for (const [name, ver] of Object.entries(pkg[depType])) {
            if (typeof ver !== 'string' || !ver.startsWith('workspace:')) continue;
            const version = versionMap[name];
            if (version) {
                pkg[depType][name] = resolveSpecifier(ver, version, depType);
                changed = true;
            } else {
                unresolved.push(name);
            }
        }
    }
    return { changed, unresolved };
}

/** name -> version of every dist package, with the source packages (packages/, packages/plugins/) as fallback. */
function buildVersionMap(root, dirs) {
    const versionMap = {};
    const add = (pkgPath, overwrite) => {
        if (!fs.existsSync(pkgPath)) return;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg.name && pkg.version && (overwrite || !versionMap[pkg.name])) versionMap[pkg.name] = pkg.version;
    };
    for (const dir of dirs) add(path.join(root, 'dist', dir, 'package.json'), true);
    for (const base of [path.join(root, 'packages'), path.join(root, 'packages', 'plugins')]) {
        if (!fs.existsSync(base)) continue;
        for (const dir of fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory())) {
            add(path.join(base, dir.name, 'package.json'), false);
        }
    }
    return versionMap;
}

function resolveWorkspaceDeps(root) {
    const distDir = path.join(root, 'dist');
    const dirs = fs.readdirSync(distDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    const versionMap = buildVersionMap(root, dirs);

    for (const dir of dirs) {
        const pkgPath = path.join(distDir, dir, 'package.json');
        if (!fs.existsSync(pkgPath)) continue;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const { changed, unresolved } = resolvePackage(pkg, versionMap);
        for (const name of unresolved) console.warn(`  WARNING: could not resolve ${name} for ${dir}`);
        if (changed) {
            fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
            console.log(`Resolved workspace deps in dist/${dir}/package.json`);
        }
    }
}

module.exports = { resolveSpecifier, resolvePackage, buildVersionMap, resolveWorkspaceDeps };

if (require.main === module) {
    resolveWorkspaceDeps(path.join(__dirname, '..'));
}
