#!/usr/bin/env node
/**
 * Builds the operator guide of the AI assistant: docs/assistant/NN-<topic>.md -> JSON
 * `[{ topic, title, text }]` (spec 2026-12-30-ai-assistant-design.md, section 4.5). The servers bundle the result as
 * `plugins/ai/assistant-guide.json` and the assistant reads it with its `guide_search` and `guide_read` tools.
 *
 *   node tools/build-assistant-guide.js [--out <file>] [--dir <guide folder>] [--vectors <vectors file>]
 *
 * Without --out the JSON goes to the standard output. The build fails (exit 1, the file named on stderr) when:
 *   - a topic file has no first-level heading ("# Title") as its first non-blank line: the title is that heading;
 *   - a backticked tool name is not a key of `toolClasses` in the vectors file (the real tool list).
 *
 * What counts as a tool name: the whole text of an inline `code` span (outside fenced blocks) that is lowercase snake_case
 * with at least one underscore (`flows_save_draft`, `reports_run-status`). Every such span must be a key of `toolClasses`
 * or one of the assistant's own tools (OWN_TOOLS), unless it is listed in NOT_TOOLS (words that are snake_case but no
 * tool, such as a YAML key like `on_error`; empty today). A span that ends in `_*` (`config_*`) names a family: it must be
 * the prefix of at least one tool. Not checked: camelCase, file names, spans with arguments (`flows_run { name }`) and
 * fenced code.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const OWN_TOOLS = ["tools_search", "guide_search", "guide_read", "server_info"];
/** snake_case words in the guide that are not tools (YAML keys and the like). */
const NOT_TOOLS = [];
const NAME_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+(?:-[a-z0-9]+)*)+$/;
const FAMILY_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+(?:-[a-z0-9]+)*)*_\*$/;

/** Why `token` is not acceptable in the guide, or "" when it is fine (see the header for the rule). */
function toolProblem(token, known) {
  if (NOT_TOOLS.includes(token)) return "";
  if (FAMILY_SHAPE.test(token)) {
    const prefix = token.slice(0, -1);
    return [...known].some((n) => n.startsWith(prefix)) ? "" : "matches no tool";
  }
  if (NAME_SHAPE.test(token) && !known.has(token)) return "is not a tool of this server (not in toolClasses)";
  return "";
}

/** The inline code spans of a Markdown text, fenced blocks skipped. */
function inlineSpans(text) {
  const spans = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    for (const m of line.matchAll(/`([^`]+)`/g)) spans.push(m[1]);
  }
  return spans;
}

/** Reads the topic files of `dir` (NN-name.md, file order) and returns `[{ topic, title, text }]`; throws on a bad guide. */
function buildGuide(dir, vectorsFile) {
  const toolClasses = JSON.parse(fs.readFileSync(vectorsFile, "utf8")).toolClasses;
  if (!toolClasses || typeof toolClasses !== "object") throw new Error(`${vectorsFile} has no toolClasses`);
  const known = new Set([...Object.keys(toolClasses), ...OWN_TOOLS]);
  const files = fs.readdirSync(dir).filter((f) => /^\d+-.+\.md$/.test(f)).sort();
  if (files.length === 0) throw new Error(`no topic files (NN-name.md) in ${dir}`);
  return files.map((file) => {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const first = text.split("\n").find((l) => l.trim() !== "");
    const heading = first && /^# (\S.*)$/.exec(first);
    if (!heading) throw new Error(`${file}: the first line must be a first-level heading ("# Title")`);
    for (const span of inlineSpans(text)) {
      const problem = toolProblem(span, known);
      if (problem) throw new Error(`${file}: \`${span}\` ${problem}`);
    }
    return { topic: file.replace(/^\d+-/, "").replace(/\.md$/, ""), title: heading[1].trim(), text };
  });
}

function main(argv) {
  const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
  const guide = buildGuide(
    path.resolve(opt("--dir", path.join(root, "docs/assistant"))),
    path.resolve(opt("--vectors", path.join(root, "docs/superpowers/specs/2026-12-30-ai-assistant-vectors.json"))),
  );
  const json = JSON.stringify(guide, null, 2) + "\n";
  const out = opt("--out");
  if (out) fs.writeFileSync(path.resolve(out), json);
  else process.stdout.write(json);
}

module.exports = { buildGuide, toolProblem, OWN_TOOLS, NOT_TOOLS };

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`build-assistant-guide: ${err.message}\n`);
    process.exit(1);
  }
}
