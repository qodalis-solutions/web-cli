/**
 * Unit tests for tools/resolve-workspace-deps.js, run with:
 *   node --test tools/resolve-workspace-deps.test.js
 *
 * The end-to-end test builds a fake repository in a temp folder, so the real workspace is never written.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { resolveSpecifier, resolvePackage, resolveWorkspaceDeps } = require("./resolve-workspace-deps.js");

const versions = { "@qodalis/cli-core": "3.0.1", "@qodalis/cli-panel": "3.0.0" };

test("peer dependencies honour workspace:^ and workspace:~, anything else is exact", () => {
  assert.equal(resolveSpecifier("workspace:^", "3.0.0", "peerDependencies"), "^3.0.0");
  assert.equal(resolveSpecifier("workspace:~", "3.0.0", "peerDependencies"), "~3.0.0");
  assert.equal(resolveSpecifier("workspace:*", "3.0.0", "peerDependencies"), "3.0.0");
  assert.equal(resolveSpecifier("workspace:^3.0.0", "3.0.0", "peerDependencies"), "3.0.0");
});

test("dependencies and devDependencies are always exact", () => {
  for (const depType of ["dependencies", "devDependencies"]) {
    for (const spec of ["workspace:^", "workspace:~", "workspace:*"]) {
      assert.equal(resolveSpecifier(spec, "3.0.0", depType), "3.0.0");
    }
  }
});

test("resolvePackage rewrites each section and leaves other specifiers alone", () => {
  const pkg = {
    dependencies: { "@qodalis/cli-core": "workspace:^", rxjs: "^7.0.0" },
    peerDependencies: { "@qodalis/cli-panel": "workspace:^", "@qodalis/cli-core": "workspace:*" },
    devDependencies: { "@qodalis/cli-panel": "workspace:~" },
  };
  const result = resolvePackage(pkg, versions);
  assert.deepEqual(result, { changed: true, unresolved: [] });
  assert.deepEqual(pkg, {
    dependencies: { "@qodalis/cli-core": "3.0.1", rxjs: "^7.0.0" },
    peerDependencies: { "@qodalis/cli-panel": "^3.0.0", "@qodalis/cli-core": "3.0.1" },
    devDependencies: { "@qodalis/cli-panel": "3.0.0" },
  });
});

test("resolvePackage reports unknown packages and leaves them as they are", () => {
  const pkg = { peerDependencies: { "@qodalis/unknown": "workspace:^" } };
  assert.deepEqual(resolvePackage(pkg, versions), { changed: false, unresolved: ["@qodalis/unknown"] });
  assert.equal(pkg.peerDependencies["@qodalis/unknown"], "workspace:^");
});

test("resolvePackage reports no change for a package without workspace specifiers", () => {
  assert.deepEqual(resolvePackage({ dependencies: { rxjs: "^7.0.0" } }, versions), { changed: false, unresolved: [] });
});

test("resolveWorkspaceDeps rewrites dist/*/package.json files of a fake repository", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "resolve-deps-"));
  try {
    const write = (rel, obj) => {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(obj));
    };
    write("dist/core/package.json", { name: "@qodalis/cli-core", version: "3.0.1" });
    write("dist/angular-cli/package.json", {
      name: "@qodalis/angular-cli",
      version: "3.0.1",
      dependencies: { "@qodalis/cli-core": "workspace:*" },
      peerDependencies: { "@qodalis/cli-panel": "workspace:^" },
    });
    // The panel has no dist folder: its version comes from the source fallback.
    write("packages/panel/package.json", { name: "@qodalis/cli-panel", version: "3.0.0" });

    const log = console.log;
    console.log = () => {};
    try {
      resolveWorkspaceDeps(root);
    } finally {
      console.log = log;
    }

    const out = JSON.parse(fs.readFileSync(path.join(root, "dist/angular-cli/package.json"), "utf8"));
    assert.equal(out.dependencies["@qodalis/cli-core"], "3.0.1");
    assert.equal(out.peerDependencies["@qodalis/cli-panel"], "^3.0.0");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
