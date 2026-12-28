#!/usr/bin/env node
/**
 * This tool wrote the list of commands of 2.16 (`packages/cli/src/tests/fixtures/commands-2.16.json`) from the engine's
 * command lists (`builtinProcessors`, `miscProcessors`, `systemProcessors`), before any command moved to a package.
 *
 * Those lists no longer exist (the engine lists the processors of its core module itself, and the commands live in the
 * `@qodalis/cli-*` command packages), so the tool cannot run any more. The 2.16 list is frozen: it is the reference
 * the specs compare the commands of 3.0 with, and it is never regenerated.
 */
console.error(
    'tools/dump-commands.mjs cannot run: the engine no longer has the command lists (builtinProcessors, miscProcessors, ' +
        'systemProcessors) it read. The 2.16 list, packages/cli/src/tests/fixtures/commands-2.16.json, is frozen and never regenerated.',
);
process.exit(1);
