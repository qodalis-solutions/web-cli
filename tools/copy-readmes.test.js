/**
 * Unit tests for tools/copy-readmes.js, run with:
 *   node --test tools/copy-readmes.test.js
 *
 * Each test builds a fake repository (packages/, packages/plugins/, dist/) in a
 * temp folder, so the real workspace is never read or written.
 */
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { readmeSourceFor, copyReadmes, checkReadmes } = require("./copy-readmes.js");

let root;

function write(relative, content) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function pkgJson(name, extra = {}) {
  return JSON.stringify({ name, version: "1.0.0", ...extra }, null, 2);
}

/**
 * A workspace with a root README, two root libraries, one plugin whose dist
 * folder name differs from its source folder (server-jobs -> dist/jobs), one
 * ordinary plugin, and one private plugin.
 */
function fakeRepo() {
  write("README.md", "root readme");

  write("packages/core/package.json", pkgJson("@qodalis/cli-core"));
  write("packages/core/README.md", "core package readme");

  write("packages/plugins/server-jobs/package.json", pkgJson("@qodalis/cli-server-jobs"));
  write("packages/plugins/server-jobs/README.md", "server-jobs readme");

  write("packages/plugins/guid/package.json", pkgJson("@qodalis/cli-guid"));
  write("packages/plugins/guid/README.md", "guid readme");

  write("packages/plugins/internal/package.json", pkgJson("@qodalis/internal", { private: true }));

  // dist as tsup/ng-packagr produce it
  write("dist/core/package.json", pkgJson("@qodalis/cli-core"));
  write("dist/jobs/package.json", pkgJson("@qodalis/cli-server-jobs"));
  write("dist/guid/package.json", pkgJson("@qodalis/cli-guid"));
  write("dist/internal/package.json", pkgJson("@qodalis/internal", { private: true }));
}

const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "copy-readmes-test-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test("readmeSourceFor maps a dist folder to its source package by package name", () => {
  fakeRepo();
  const sources = new Map([
    ["@qodalis/cli-server-jobs", path.join(root, "packages/plugins/server-jobs")],
  ]);
  const pkg = { name: "@qodalis/cli-server-jobs" };

  assert.equal(
    readmeSourceFor("jobs", pkg, sources, root),
    path.join(root, "packages/plugins/server-jobs/README.md"),
  );
});

test("readmeSourceFor gives the root libraries the repository README", () => {
  fakeRepo();
  for (const dirName of ["core", "cli", "angular-cli", "react-cli", "vue-cli"]) {
    assert.equal(
      readmeSourceFor(dirName, { name: "x" }, new Map(), root),
      path.join(root, "README.md"),
      dirName,
    );
  }
});

test("readmeSourceFor returns undefined for a package with no workspace source", () => {
  fakeRepo();
  assert.equal(readmeSourceFor("ghost", { name: "@qodalis/ghost" }, new Map(), root), undefined);
});

test("copyReadmes copies each README into its dist folder, including dist/jobs <- server-jobs", () => {
  fakeRepo();
  const result = copyReadmes(root);

  assert.equal(read("dist/jobs/README.md"), "server-jobs readme");
  assert.equal(read("dist/guid/README.md"), "guid readme");
  assert.equal(read("dist/core/README.md"), "root readme");
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.skipped, ["@qodalis/internal (dist/internal)"]);
  assert.ok(!fs.existsSync(path.join(root, "dist/internal/README.md")));
});

test("copyReadmes reports a dist package whose source has no README", () => {
  fakeRepo();
  fs.rmSync(path.join(root, "packages/plugins/guid/README.md"));
  const result = copyReadmes(root);

  assert.deepEqual(result.missing, ["@qodalis/cli-guid (dist/guid)"]);
  assert.ok(!fs.existsSync(path.join(root, "dist/guid/README.md")));
});

test("checkReadmes passes when every publishable workspace package has a README", () => {
  fakeRepo();
  assert.deepEqual(checkReadmes(root), []);
});

test("checkReadmes lists a publishable package with no README.md", () => {
  fakeRepo();
  fs.rmSync(path.join(root, "packages/plugins/server-jobs/README.md"));
  assert.deepEqual(checkReadmes(root), ["@qodalis/cli-server-jobs (packages/plugins/server-jobs)"]);
});

test("checkReadmes lists a publishable package whose README.md is empty or blank", () => {
  fakeRepo();
  write("packages/plugins/guid/README.md", "   \n\n");
  assert.deepEqual(checkReadmes(root), ["@qodalis/cli-guid (packages/plugins/guid)"]);
});

test("checkReadmes skips private packages even without a README", () => {
  fakeRepo();
  // packages/plugins/internal is private and has no README.md in fakeRepo()
  assert.deepEqual(checkReadmes(root), []);
});

test("checkReadmes ignores node_modules folders", () => {
  fakeRepo();
  write("packages/plugins/node_modules/some-dep/package.json", pkgJson("some-dep"));
  assert.deepEqual(checkReadmes(root), []);
});
