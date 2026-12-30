/**
 * Unit tests for tools/build-assistant-guide.js, run with:
 *   node --test tools/build-assistant-guide.test.js
 *
 * Each test writes a fake guide folder and vectors file into a temp folder.
 */
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const { buildGuide, toolProblem } = require("./build-assistant-guide.js");

let dir;
let vectors;

function write(name, content) {
  fs.writeFileSync(path.join(dir, name), content);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-guide-"));
  vectors = path.join(dir, "vectors.json");
  fs.writeFileSync(vectors, JSON.stringify({ toolClasses: { flows_list: "read", flows_save_draft: "change", "reports_run-status": "read", server_info: "read" } }));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("one entry per file, in file order, topic without number and extension", () => {
  write("02-flows.md", "# Flows\n\nUse `flows_list`.\n");
  write("01-overview.md", "# Overview\n\nHello.\n");
  write("notes.txt", "ignored");
  const guide = buildGuide(dir, vectors);
  assert.deepEqual(guide.map((g) => [g.topic, g.title]), [["overview", "Overview"], ["flows", "Flows"]]);
  assert.equal(guide[1].text, "# Flows\n\nUse `flows_list`.\n");
});

test("a file without a first-level heading fails and names the file", () => {
  write("01-overview.md", "No heading here.\n");
  assert.throws(() => buildGuide(dir, vectors), /01-overview\.md.*first-level heading/);
});

test("a backticked tool name that is not in toolClasses fails with the name and the file", () => {
  write("03-flows.md", "# Flows\n\nCall `flows_save_draf` first.\n");
  assert.throws(() => buildGuide(dir, vectors), /flows_save_draf.*03-flows\.md|03-flows\.md.*flows_save_draf/);
});

test("known tools, the plugin's own tools, hyphenated names, YAML keys and fenced code pass", () => {
  write(
    "01-a.md",
    "# A\n\n`flows_list`, `tools_search`, `guide_search`, `guide_read`, `reports_run-status`, `flows_*`, `expectedRevision`, `qd.yaml`, `flows_save_draft { name }`.\n\n```yaml\nuse: flows_nope\n```\n",
  );
  assert.equal(buildGuide(dir, vectors).length, 1);
});

for (const [name, text, pattern] of [
  ["a typo in the first part of a name", "`flow_save_draft`", /flow_save_draft/],
  ["a family that does not exist yet", "`plugins_install`", /plugins_install/],
  ["a wildcard that matches no tool", "`nothing_*`", /nothing_\*.*no tool/],
  ["a snake_case word that is no tool (a YAML key)", "`on_error`", /on_error/],
  ["the old built-in names", "`docs_search`", /docs_search/],
]) {
  test(`${name} fails with the word and the file`, () => {
    write("04-x.md", `# X\n\n${text}\n`);
    assert.throws(() => buildGuide(dir, vectors), (e) => pattern.test(e.message) && /04-x\.md/.test(e.message));
  });
}

test("toolProblem: names, families and NOT_TOOLS", () => {
  const known = new Set(["flows_list", "flows_runs"]);
  assert.equal(toolProblem("flows_list", known), "");
  assert.equal(toolProblem("flows_*", known), "");
  assert.equal(toolProblem("flows_run_x", known) === "", false);
  assert.equal(toolProblem("flows", known), "");
  assert.equal(toolProblem("expectedRevision", known), "");
});

test("an empty folder fails", () => {
  assert.throws(() => buildGuide(dir, vectors), /no topic files/i);
});

test("the command writes the JSON to --out", () => {
  write("01-a.md", "# A\n\nText.\n");
  const out = path.join(dir, "guide.json");
  execFileSync("node", [path.join(__dirname, "build-assistant-guide.js"), "--dir", dir, "--vectors", vectors, "--out", out]);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), [{ topic: "a", title: "A", text: "# A\n\nText.\n" }]);
});

test("the command exits non-zero on a bad guide", () => {
  write("01-a.md", "text only\n");
  const r = spawnSync("node", [path.join(__dirname, "build-assistant-guide.js"), "--dir", dir, "--vectors", vectors, "--out", path.join(dir, "x.json")], { encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /01-a\.md/);
});
