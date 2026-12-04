#!/usr/bin/env node
/**
 * Copies a README.md into every publishable folder of dist/ so npm shows it
 * on the package page (npm only shows a README that is in the published folder).
 *
 *   node tools/copy-readmes.js
 *
 * Each dist/<folder>/package.json is matched by its "name" to the workspace
 * package with that name (packages/<dir>/ or packages/plugins/<dir>/); the
 * README.md of that source folder is copied in. The dist folder name does not
 * have to equal the source folder (packages/plugins/server-jobs builds into
 * dist/jobs). The root libraries (core, cli, angular-cli, react-cli, vue-cli)
 * get the repository README.md, as they always did.
 *
 * Exits with 1 when a publishable dist package still has no README.md.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");
const packagesDir = path.join(root, "packages");
const pluginsDir = path.join(packagesDir, "plugins");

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

/** package name -> source folder of every workspace package */
function workspaceSources() {
  const sources = new Map();
  for (const folder of [...subdirs(packagesDir), ...subdirs(pluginsDir)]) {
    const { name } = readJson(path.join(folder, "package.json"));
    if (name) sources.set(name, folder);
  }
  return sources;
}

function distPackages() {
  return fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(distDir, entry.name))
    .filter((folder) => fs.existsSync(path.join(folder, "package.json")));
}

function main() {
  if (!fs.existsSync(distDir)) {
    console.error("copy-readmes: dist/ does not exist; run the build first.");
    process.exit(1);
  }

  const sources = workspaceSources();
  const missing = [];

  for (const folder of distPackages()) {
    const dirName = path.basename(folder);
    const pkg = readJson(path.join(folder, "package.json"));
    const label = `${pkg.name} (dist/${dirName})`;

    if (pkg.private) {
      console.log(`skip   ${label}: private`);
      continue;
    }

    let source;
    if (ROOT_README_FOLDERS.has(dirName)) {
      source = path.join(root, "README.md");
    } else {
      const sourceFolder = sources.get(pkg.name);
      source = sourceFolder && path.join(sourceFolder, "README.md");
    }

    if (source && fs.existsSync(source)) {
      fs.copyFileSync(source, path.join(folder, "README.md"));
      console.log(`copy   ${label} <- ${path.relative(root, source)}`);
    } else {
      console.log(`none   ${label}: no README.md source`);
    }

    if (!fs.existsSync(path.join(folder, "README.md"))) {
      missing.push(label);
    }
  }

  if (missing.length > 0) {
    console.error(`\ncopy-readmes: publishable packages without README.md:\n  ${missing.join("\n  ")}`);
    process.exit(1);
  }
  console.log("\ncopy-readmes: every publishable package has a README.md");
}

main();
