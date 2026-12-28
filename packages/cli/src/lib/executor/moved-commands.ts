/**
 * The commands the 2.16 engine had built in that now live in a package, by the package's short name
 * (`datetime` is `@qodalis/cli-datetime`). A user who types one of them without the package gets
 * "it is part of @qodalis/cli-<name>" instead of a bare "command not found". `string` is not here: it was a plugin
 * in 2.x. Kept in step with `packages/cli/src/tests/fixtures/commands-2.16.json` by `moved-commands.spec.ts`
 * and with each package's `commands.manifest.ts` by the golden spec of `@qodalis/cli-preset-full`.
 */
export const MOVED_COMMANDS: Readonly<Record<string, string>> = {
    nano: 'nano',
    htop: 'htop',
    json: 'text',
    diff: 'text',
    lorem: 'text',
    random: 'text',
    seq: 'text',
    yes: 'text',
    cal: 'datetime',
    time: 'datetime',
    timestamp: 'datetime',
    convert: 'convert',
    color: 'convert',
    open: 'browser',
    clipboard: 'browser',
    capture: 'browser',
    ping: 'browser',
    eval: 'browser',
    ps: 'system',
    kill: 'system',
    services: 'system',
    uname: 'system',
    uptime: 'system',
    screen: 'system',
    debug: 'debug',
    events: 'debug',
    feedback: 'debug',
    server: 'server',
    ssh: 'server',
};

/** The aliases of the moved commands (a user can type them as the command name), by the command they stand for. */
export const MOVED_COMMAND_ALIASES: Readonly<Record<string, string>> = {
    calendar: 'cal',
    'export-output': 'capture',
    cb: 'clipboard',
    pbcopy: 'clipboard',
    colour: 'color',
    conv: 'convert',
    calc: 'eval',
    js: 'eval',
    support: 'feedback',
    lipsum: 'lorem',
    edit: 'nano',
    rand: 'random',
    display: 'screen',
    sequence: 'seq',
    servers: 'server',
    srv: 'server',
    svc: 'services',
    shell: 'ssh',
    date: 'time',
    epoch: 'timestamp',
    ts: 'timestamp',
    sysinfo: 'uname',
};

/** The short package name a command word moved to, or `undefined` when it did not move. */
export function movedCommandPackage(word: string): string | undefined {
    const lower = word.toLowerCase();
    const has = (table: Readonly<Record<string, string>>, key: string) => Object.prototype.hasOwnProperty.call(table, key);
    if (has(MOVED_COMMANDS, lower)) return MOVED_COMMANDS[lower];
    if (has(MOVED_COMMAND_ALIASES, lower)) return MOVED_COMMANDS[MOVED_COMMAND_ALIASES[lower]];
    return undefined;
}

/**
 * The lines to print for a moved command that is not registered (translation key `cli.run.command_moved`), or
 * `undefined` when the word is not a moved command. The caller decides whether anything registered under the name
 * wins over it.
 */
export function movedCommandLines(
    translator: { t(key: string, fallback: string, params?: Record<string, string>): string },
    word: string,
): string[] | undefined {
    const name = movedCommandPackage(word);
    if (!name) return undefined;
    const text = translator.t(
        'cli.run.command_moved',
        '{command}: command not found. It is part of {package}.\nInstall it for this browser:  pkg add {name}',
        { command: word, package: `@qodalis/cli-${name}`, name },
    );
    return text.split('\n');
}
