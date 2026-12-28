/**
 * The command lists of the docs, grouped by the package that owns the commands (spec 5.1 of the minimal core).
 * `pkg` is the argument of `pkg add` (empty for the engine, which is always there); `preset` says which preset
 * brings the package. Keep it in step with `packages/cli/src/lib/executor/moved-commands.ts`.
 */
export interface CommandGroup {
    label: string;
    commands: string[];
}

export const BUILT_IN_GROUPS: CommandGroup[] = [
    {
        label: '@qodalis/cli',
        commands: [
            'help', 'clear', 'echo', 'history', 'version', 'alias', 'unalias', 'export', 'unset', 'env',
            'test', 'true', 'false', 'sleep', 'hotkeys',
            'pkg', 'configure', 'theme', 'font-size', 'snippet',
        ],
    },
    { label: '@qodalis/cli-nano', commands: ['nano'] },
    { label: '@qodalis/cli-htop', commands: ['htop'] },
    { label: '@qodalis/cli-text', commands: ['string', 'json', 'diff', 'lorem', 'random', 'seq', 'yes'] },
    { label: '@qodalis/cli-datetime', commands: ['cal', 'time', 'timestamp'] },
    { label: '@qodalis/cli-convert', commands: ['convert', 'color'] },
    { label: '@qodalis/cli-browser', commands: ['open', 'clipboard', 'capture', 'ping', 'eval'] },
    { label: '@qodalis/cli-system', commands: ['ps', 'kill', 'services', 'uname', 'uptime', 'screen'] },
    { label: '@qodalis/cli-debug', commands: ['debug', 'events', 'feedback'] },
    { label: '@qodalis/cli-server', commands: ['server', 'ssh'] },
];

export const TOTAL_COMMAND_COUNT = BUILT_IN_GROUPS.reduce(
    (sum, g) => sum + g.commands.length,
    0
);

export interface CommandInfo {
    command: string;
    description: string;
    aliases?: string;
}

export interface CommandCategory {
    /** The package name */
    label: string;
    /** What goes after `pkg add`; empty when the package is always there */
    pkg: string;
    /** Which preset brings the package ('core' = always there) */
    preset: 'core' | 'standard' | 'full' | 'none';
    /** One line: what the package is */
    summary: string;
    commands: CommandInfo[];
}

export const COMMAND_CATEGORIES: CommandCategory[] = [
    {
        label: '@qodalis/cli',
        pkg: '',
        preset: 'core',
        summary: 'The engine and the shell. The first fifteen commands are there at once; the last five load the first time you use them.',
        commands: [
            { command: 'help', description: 'Displays help for a command', aliases: 'man' },
            { command: 'clear', description: 'Clears the terminal', aliases: 'cls' },
            { command: 'echo', description: 'Prints the specified text', aliases: 'print' },
            { command: 'history', description: 'Prints your command history (each signed-in user has their own)', aliases: 'hist' },
            { command: 'version', description: 'Prints the version information', aliases: 'ver' },
            { command: 'alias', description: 'Manage aliases for commands' },
            { command: 'unalias', description: 'Remove aliases for commands' },
            { command: 'export', description: 'Save variables for the user (--global: for everyone)' },
            { command: 'unset', description: 'Remove environment variables' },
            { command: 'env', description: 'Display environment variables' },
            { command: 'test', description: 'Check a condition: strings, numbers, paths (also [ … ])' },
            { command: 'true', description: 'Do nothing, successfully (also :)' },
            { command: 'false', description: 'Do nothing, unsuccessfully' },
            { command: 'sleep', description: 'Sleep for a specified duration', aliases: 'wait' },
            { command: 'hotkeys', description: 'Lists the keyboard shortcuts (line editing, history, cancel)', aliases: 'shortcuts, keys' },
            { command: 'pkg browse', description: 'List the plugins the Plugin store lists (npm and the CDNs when it does not answer), with version, category, verified publisher and whether each fits this CLI' },
            { command: 'pkg search <text>', description: 'Search the Plugin store by name, description and tags' },
            { command: 'pkg info <name>', description: 'A plugin\'s publisher, category, versions and which fit this CLI, links and paired server packages' },
            { command: 'pkg add <name>[@version]', description: 'Install a plugin at runtime: Plugin store versions are checked for fit (a plugin built for CLI 2 is refused) and the bundle against the recorded SHA-384 hash; unlisted packages install with a warning', aliases: 'packages add, pkg install' },
            { command: 'pkg ls', description: 'List installed packages' },
            { command: 'pkg remove', description: 'Remove an installed package' },
            { command: 'pkg check', description: 'Updates that fit this CLI, and warnings about installed versions that were flagged or unlisted' },
            { command: 'pkg update [name][@version]', description: 'Update one or all packages to the newest version that fits' },
            { command: 'pkg publish <npm name>', description: 'Submit an npm package to the Plugin store for indexing and review (it does not publish to npm)' },
            { command: 'configure', description: 'Open the interactive configuration menu' },
            { command: 'configure list', description: 'List all configuration values' },
            { command: 'configure get', description: 'Get a configuration value' },
            { command: 'configure set', description: 'Set a configuration value' },
            { command: 'configure reset', description: 'Reset configuration to defaults' },
            { command: 'theme apply', description: 'Switch to a different theme' },
            { command: 'theme current', description: 'Show the current theme' },
            { command: 'theme list', description: 'List all available themes' },
            { command: 'font-size', description: 'Adjust the terminal font size', aliases: 'fontsize' },
            { command: 'snippet', description: 'Save and reuse parameterized command templates', aliases: 'snip' },
        ],
    },
    {
        label: '@qodalis/cli-nano',
        pkg: 'nano',
        preset: 'standard',
        summary: 'The text editor.',
        commands: [{ command: 'nano', description: 'Open the built-in text editor', aliases: 'edit' }],
    },
    {
        label: '@qodalis/cli-htop',
        pkg: 'htop',
        preset: 'standard',
        summary: 'The process and service monitor.',
        commands: [{ command: 'htop', description: 'Interactive process and service monitor' }],
    },
    {
        label: '@qodalis/cli-text',
        pkg: 'text',
        preset: 'standard',
        summary: 'Produce, change, format and compare text. It replaces the plugin @qodalis/cli-string.',
        commands: [
            { command: 'string', description: 'Transform and inspect text: case, trim, replace, pad, truncate, reverse, count and more', aliases: 'str' },
            { command: 'json', description: 'Format, minify, or validate JSON' },
            { command: 'diff', description: 'Show colored diff between two text inputs' },
            { command: 'lorem', description: 'Generate lorem ipsum placeholder text', aliases: 'lipsum' },
            { command: 'random', description: 'Generate random values (number, string, uuid, color)', aliases: 'rand' },
            { command: 'seq', description: 'Print a sequence of numbers', aliases: 'sequence' },
            { command: 'yes', description: 'Output a string repeatedly' },
        ],
    },
    {
        label: '@qodalis/cli-datetime',
        pkg: 'datetime',
        preset: 'standard',
        summary: 'Dates and times.',
        commands: [
            { command: 'cal', description: 'Display a calendar', aliases: 'calendar' },
            { command: 'time', description: 'Display the current local and UTC time', aliases: 'date' },
            { command: 'timestamp', description: 'Convert between Unix timestamps and dates', aliases: 'ts, epoch' },
        ],
    },
    {
        label: '@qodalis/cli-convert',
        pkg: 'convert',
        preset: 'standard',
        summary: 'Units and colors.',
        commands: [
            { command: 'convert', description: 'Convert between units (length, weight, temperature, data)', aliases: 'conv' },
            { command: 'color', description: 'Convert and preview colors (hex, rgb, hsl)', aliases: 'colour' },
        ],
    },
    {
        label: '@qodalis/cli-browser',
        pkg: 'browser',
        preset: 'standard',
        summary: 'What the browser does for the terminal: tabs, clipboard, downloads, requests, JavaScript.',
        commands: [
            { command: 'open', description: 'Open a URL in a new browser tab' },
            { command: 'clipboard', description: 'Copy to or paste from the clipboard', aliases: 'cb, pbcopy' },
            { command: 'capture', description: 'Export terminal output to a downloadable file', aliases: 'export-output' },
            { command: 'ping', description: 'Send ICMP-like pings to a host' },
            { command: 'eval', description: 'Evaluate a JavaScript expression', aliases: 'calc, js' },
        ],
    },
    {
        label: '@qodalis/cli-system',
        pkg: 'system',
        preset: 'standard',
        summary: 'Processes and information about this terminal.',
        commands: [
            { command: 'ps', description: 'List running and recent processes' },
            { command: 'kill', description: 'Terminate a running process by PID' },
            { command: 'services', description: 'Manage background services and jobs', aliases: 'svc' },
            { command: 'uname', description: 'Prints detailed system and browser information', aliases: 'sysinfo' },
            { command: 'uptime', description: 'Show session uptime' },
            { command: 'screen', description: 'Display screen and terminal information', aliases: 'display' },
        ],
    },
    {
        label: '@qodalis/cli-debug',
        pkg: 'debug',
        preset: 'standard',
        summary: 'Look inside the CLI and report a problem.',
        commands: [
            { command: 'debug', description: 'Display system diagnostics, CLI internals and the boot timings' },
            { command: 'events', description: 'Watch, list and emit events on the event bus' },
            { command: 'feedback', description: 'Send feedback, bug reports, or feature requests', aliases: 'support' },
        ],
    },
    {
        label: '@qodalis/cli-server',
        pkg: 'server',
        preset: 'full',
        summary: 'The server client. It connects to the servers in the engine option servers and adds their commands. Needed for every server command and for the plugins server-logs, server-jobs and data-explorer.',
        commands: [
            { command: 'server', description: 'List the servers with status, version, commands and shell access', aliases: 'servers, srv, server ls' },
            { command: 'server status [name]', description: 'Ping every server (round-trip time), or show one in detail with hints when it is unreachable', aliases: 'server ping, server info' },
            { command: 'server commands [name]', description: 'Commands each server provides, with the name to type (node:echo when a local command has the same name)', aliases: 'server cmds' },
            { command: 'server reconnect [name]', description: 'Connect again and reload commands: the unreachable servers, one server, or all with --all', aliases: 'server rc, server connect' },
            { command: 'server default [name]', description: 'Show or set the server that runs commands several servers have (remembered across reloads); --clear removes it', aliases: 'server use' },
            { command: 'ssh [name] [command]', description: 'Interactive shell on a server, or run one command there', aliases: 'shell' },
        ],
    },
    {
        label: '@qodalis/cli-files',
        pkg: 'files',
        preset: 'none',
        summary: 'An official plugin, not in a preset: a file system in the terminal.',
        commands: [
            { command: 'ls', description: 'List directory contents' },
            { command: 'cat', description: 'Display file contents' },
            { command: 'mkdir', description: 'Create directories' },
            { command: 'touch', description: 'Create empty files' },
            { command: 'rm', description: 'Remove files or directories' },
            { command: 'cp', description: 'Copy files or directories' },
            { command: 'mv', description: 'Move or rename files' },
            { command: 'tree', description: 'Display directory tree structure' },
            { command: 'head', description: 'Display the first lines of a file' },
            { command: 'tail', description: 'Display the last lines of a file' },
            { command: 'wc', description: 'Count lines, words, and characters' },
            { command: 'find', description: 'Search for files by name' },
            { command: 'grep', description: 'Search file contents for a pattern' },
            { command: 'chmod', description: 'Change file permissions' },
            { command: 'cd', description: 'Change current directory' },
            { command: 'pwd', description: 'Print working directory' },
        ],
    },
    {
        label: '@qodalis/cli-users',
        pkg: 'users',
        preset: 'none',
        summary: 'An official plugin, not in a preset: user accounts, sign-in and permissions.',
        commands: [
            { command: 'whoami', description: 'Show current user' },
            { command: 'adduser', description: 'Create a new user account' },
            { command: 'passwd', description: 'Change user password' },
            { command: 'login', description: 'Log in to an account' },
            { command: 'logout', description: 'Log out of the current session (alias: exit; after su, returns to the previous user)' },
            { command: 'su', description: 'Switch user on top of the current session; exit returns (su -c runs one command)' },
            { command: 'who', description: 'List logged-in users' },
            { command: 'id', description: 'Display user identity' },
        ],
    },
    {
        label: '@qodalis/cli-encode',
        pkg: 'encode',
        preset: 'none',
        summary: 'An official plugin, not in a preset: encoders and decoders.',
        commands: [
            { command: 'base64', description: 'Encode or decode Base64 strings', aliases: 'b64' },
            { command: 'hex', description: 'Hex encode/decode and number base conversions' },
            { command: 'url', description: 'Encode or decode URLs' },
            { command: 'hash', description: 'Generate hash digests (sha256, sha512, sha384, sha1)' },
            { command: 'jwt', description: 'Decode and inspect JWT tokens' },
            { command: 'binary', description: 'Encode or decode binary strings', aliases: 'bin' },
            { command: 'rot', description: 'Apply ROT cipher (letter rotation)' },
            { command: 'morse', description: 'Encode or decode Morse code' },
        ],
    },
];
