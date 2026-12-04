#!/usr/bin/env node
/**
 * Copies a README.md into every publishable folder of dist/ so npm shows it
 * on the package page (npm only shows a README that is in the published folder).
 *
 *   node tools/copy-readmes.js           copy (run after the build, before publish)
 *   node tools/copy-readmes.js --check   verify every publishable workspace package
 *                                        has a non-empty README.md (no build needed)
 *
 * Copy mode: each dist/<folder>/package.json is matched by its "name" to the
 * workspace package with that name (packages/<dir>/ or packages/plugins/<dir>/);
 * the README.md of that source folder is copied in. The dist folder name does
 * not have to equal the source folder (packages/plugins/server-jobs builds into
 * dist/jobs). The root libraries (core, cli, angular-cli, react-cli, vue-cli)
 * get the repository README.md, as they always did.
 *
 * Copy mode exits with 1 when a publishable dist package still has no README.md.
 * Check mode exits with 1 and lists every publishable workspace package whose
 * folder has no README.md or an empty one.
 *
 * The functions are exported for tools/copy-readmes.test.js.
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_ROOT = path.resolve(__dirname, "..");

/** dist folders whose README is the repository README.md */
const ROOT_README_FOLDERS = new Set(["core", "cli", "angular-cli", "react-cli", "vue-cli"]);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function subdirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
    .map((entry) => path.join(dir, entry.name))
    .filter((folder) => fs.existsSync(path.join(folder, "package.json")));
}

/** source folders of every workspace package: packages/<dir>/ and packages/plugins/<dir>/ */
function workspaceFolders(root) {
  const packagesDir = path.join(root, "packages");
  return [...subdirs(packagesDir), ...subdirs(path.join(packagesDir, "plugins"))];
}

/** package name -> source folder of every workspace package */
function workspaceSources(root) {
  const sources = new Map();
  for (const folder of workspaceFolders(root)) {
    const { name } = readJson(path.join(folder, "package.json"));
    if (name) sources.set(name, folder);
  }
  return sources;
}

function distPackages(root) {
  const distDir = path.join(root, "dist");
  if (!fs.existsSync(distDir)) return [];
  return fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(distDir, entry.name))
    .filter((folder) => fs.existsSync(path.join(folder, "package.json")));
}

/**
 * The README to copy for one dist folder, or undefined when there is none.
 * dirName is the dist folder name, pkg its parsed package.json.
 */
function readmeSourceFor(dirName, pkg, sources, root) {
  if (ROOT_README_FOLDERS.has(dirName)) return path.join(root, "README.md");
  const sourceFolder = sources.get(pkg.name);
  return sourceFolder ? path.join(sourceFolder, "README.md") : undefined;
}

function hasReadme(folder) {
  const file = path.join(folder, "README.md");
  return fs.existsSync(file) && fs.readFileSync(file, "utf8").trim() !== "";
}

/**
 * Copy mode. Returns { copied, skipped, missing } where each entry is a label
 * string ("name (dist/<folder>)"); copied entries are [label, sourcePath] pairs.
 */
function copyReadmes(root = DEFAULT_ROOT) {
  const sources = workspaceSources(root);
  const result = { copied: [], skipped: [], missing: [] };

  for (const folder of distPackages(root)) {
    const dirName = path.basename(folder);
    const pkg = readJson(path.join(folder, "package.json"));
    const label = `${pkg.name} (dist/${dirName})`;

    if (pkg.private) {
      result.skipped.push(label);
      continue;
    }

    const source = readmeSourceFor(dirName, pkg, sources, root);
    if (source && fs.existsSync(source)) {
      fs.copyFileSync(source, path.join(folder, "README.md"));
      result.copied.push([label, path.relative(root, source)]);
    }

    if (!fs.existsSync(path.join(folder, "README.md"))) {
      result.missing.push(label);
    }
  }
  return result;
}

/**
 * Check mode. Returns the publishable workspace packages (not private) whose
 * source folder has no non-empty README.md, as "name (relative/folder)" labels.
 */
function checkReadmes(root = DEFAULT_ROOT) {
  const offenders = [];
  for (const folder of workspaceFolders(root)) {
    const pkg = readJson(path.join(folder, "package.json"));
    if (pkg.private) continue;
    if (!hasReadme(folder)) {
      offenders.push(`${pkg.name} (${path.relative(root, folder)})`);
    }
  }
  return offenders;
}

function main(argv) {
  if (argv.includes("--check")) {
    const offenders = checkReadmes();
    if (offenders.length > 0) {
      console.error(
        `copy-readmes --check: publishable packages without a non-empty README.md:\n  ${offenders.join("\n  ")}`,
      );
      process.exit(1);
    }
    console.log("copy-readmes --check: every publishable workspace package has a README.md");
    return;
  }

  if (!fs.existsSync(path.join(DEFAULT_ROOT, "dist"))) {
    console.error("copy-readmes: dist/ does not exist; run the build first.");
    process.exit(1);
  }

  const result = copyReadmes();
  for (const label of result.skipped) console.log(`skip   ${label}: private`);
  for (const [label, source] of result.copied) console.log(`copy   ${label} <- ${source}`);
  for (const label of result.missing) console.log(`none   ${label}: no README.md source`);

  if (result.missing.length > 0) {
    console.error(
      `\ncopy-readmes: publishable packages without README.md:\n  ${result.missing.join("\n  ")}`,
    );
    process.exit(1);
  }
  console.log("\ncopy-readmes: every publishable package has a README.md");
}

module.exports = { ROOT_README_FOLDERS, readmeSourceFor, copyReadmes, checkReadmes };

if (require.main === module) {
  main(process.argv.slice(2));
}
