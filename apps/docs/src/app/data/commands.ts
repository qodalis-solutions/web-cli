export interface CommandGroup {
    label: string;
    commands: string[];
}

export const BUILT_IN_GROUPS: CommandGroup[] = [
    {
        label: 'Dev Tools',
        commands: [
            'eval',
            'json',
            'diff',
            'color',
            'ping',
            'snippet',
        ],
    },
    {
        label: 'Utilities',
        commands: [
            'random',
            'lorem',
            'timestamp',
            'convert',
            'cal',
            'seq',
            'echo',
            'yes',
            'sleep',
            'open',
            'clipboard',
            'capture',
        ],
    },
    {
        label: 'System',
        commands: [
            'help',
            'version',
            'clear',
            'history',
            'uname',
            'uptime',
            'screen',
            'debug',
            'hotkeys',
            'feedback',
            'events',
        ],
    },
    {
        label: 'Scripting',
        commands: [
            'test',
            'true',
            'false',
        ],
    },
    {
        label: 'Processes',
        commands: [
            'ps',
            'kill',
            'services',
        ],
    },
    {
        label: 'Environment',
        commands: [
            'env',
            'export',
            'unset',
            'alias',
            'unalias',
        ],
    },
    {
        label: 'Editors & Files',
        commands: [
            'nano',
            'ls',
            'cat',
            'mkdir',
            'touch',
            'rm',
            'cp',
            'mv',
            'tree',
            'head',
            'tail',
            'wc',
            'find',
            'grep',
            'chmod',
            'cd',
            'pwd',
        ],
    },
    {
        label: 'Packages',
        commands: [
            'pkg browse',
            'pkg search',
            'pkg info',
            'pkg add',
            'pkg ls',
            'pkg remove',
            'pkg check',
            'pkg update',
            'pkg publish',
        ],
    },
    {
        label: 'Servers',
        commands: [
            'server',
            'server status',
            'server commands',
            'server reconnect',
            'server default',
            'ssh',
        ],
    },
    {
        label: 'Configuration',
        commands: [
            'configure',
            'configure list',
            'configure get',
            'configure set',
        ],
    },
    {
        label: 'Theming',
        commands: [
            'theme apply',
            'theme current',
            'theme list',
            'font-size',
        ],
    },
    {
        label: 'Users',
        commands: [
            'whoami',
            'adduser',
            'passwd',
            'login',
            'logout',
            'su',
            'who',
            'id',
        ],
    },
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
    label: string;
    commands: CommandInfo[];
}

export const COMMAND_CATEGORIES: CommandCategory[] = [
    {
        label: 'Dev Tools',
        commands: [
            { command: 'eval', description: 'Evaluate a JavaScript expression', aliases: 'calc, js' },
            { command: 'json', description: 'Format, minify, or validate JSON' },
            { command: 'diff', description: 'Show colored diff between two text inputs' },
            { command: 'color', description: 'Convert and preview colors (hex, rgb, hsl)', aliases: 'colour' },
            { command: 'ping', description: 'Send ICMP-like pings to a host' },
            { command: 'snippet', description: 'Save and reuse parameterized command templates', aliases: 'snip' },
        ],
    },
    {
        label: 'Utilities',
        commands: [
            { command: 'random', description: 'Generate random values (number, string, uuid, color)' },
            { command: 'lorem', description: 'Generate lorem ipsum placeholder text' },
            { command: 'timestamp', description: 'Convert between Unix timestamps and dates', aliases: 'ts, epoch' },
            { command: 'convert', description: 'Convert between units (length, weight, temperature, data)' },
            { command: 'cal', description: 'Display a calendar', aliases: 'calendar' },
            { command: 'seq', description: 'Print a sequence of numbers', aliases: 'sequence' },
            { command: 'echo', description: 'Prints the specified text', aliases: 'print' },
            { command: 'yes', description: 'Output a string repeatedly' },
            { command: 'sleep', description: 'Sleep for a specified duration', aliases: 'wait' },
            { command: 'open', description: 'Open a URL in a new browser tab' },
            { command: 'clipboard', description: 'Copy to or paste from the clipboard', aliases: 'cb, pbcopy' },
            { command: 'capture', description: 'Export terminal output to a downloadable file' },
        ],
    },
    {
        label: 'System',
        commands: [
            { command: 'help', description: 'Displays help for a command', aliases: 'man' },
            { command: 'version', description: 'Prints the version information', aliases: 'ver' },
            { command: 'clear', description: 'Clears the terminal', aliases: 'cls' },
            { command: 'history', description: 'Prints your command history (each signed-in user has their own)', aliases: 'hist' },
            { command: 'uname', description: 'Prints detailed system and browser information', aliases: 'sysinfo' },
            { command: 'uptime', description: 'Show session uptime' },
            { command: 'screen', description: 'Display screen and terminal information', aliases: 'display' },
            { command: 'debug', description: 'Display system diagnostics and CLI internals' },
            { command: 'hotkeys', description: 'Lists the keyboard shortcuts (line editing, history, cancel)', aliases: 'shortcuts, keys' },
            { command: 'feedback', description: 'Send feedback, bug reports, or feature requests' },
            { command: 'events', description: 'Watch, list and emit events on the event bus' },
        ],
    },
    {
        label: 'Scripting',
        commands: [
            { command: 'test', description: 'Check a condition: strings, numbers, paths (also [ … ])' },
            { command: 'true', description: 'Do nothing, successfully (also :)' },
            { command: 'false', description: 'Do nothing, unsuccessfully' },
        ],
    },
    {
        label: 'Processes',
        commands: [
            { command: 'ps', description: 'List running and recent processes' },
            { command: 'kill', description: 'Terminate a running process by PID' },
            { command: 'services', description: 'Manage background services and jobs' },
        ],
    },
    {
        label: 'Environment',
        commands: [
            { command: 'env', description: 'Display environment variables' },
            { command: 'export', description: 'Save variables for the user (--global: for everyone)' },
            { command: 'unset', description: 'Remove environment variables' },
            { command: 'alias', description: 'Manage aliases for commands' },
            { command: 'unalias', description: 'Remove aliases for commands' },
        ],
    },
    {
        label: 'Editors & Files',
        commands: [
            { command: 'nano', description: 'Open the built-in text editor' },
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
        label: 'Packages',
        commands: [
            { command: 'pkg browse', description: 'List the plugins the plugin store lists (npm and the CDNs when it does not answer), with version, category, verified publisher and whether each fits this CLI' },
            { command: 'pkg search <text>', description: 'Search the plugin store by name, description and tags' },
            { command: 'pkg info <name>', description: 'A plugin\'s publisher, category, versions and which fit this CLI, links and paired server packages' },
            { command: 'pkg add <name>[@version]', description: 'Install a plugin at runtime: plugin store versions are checked for fit and the bundle against the recorded SHA-384 hash; unlisted packages install with a warning', aliases: 'packages add, pkg install' },
            { command: 'pkg ls', description: 'List installed packages' },
            { command: 'pkg remove', description: 'Remove an installed package' },
            { command: 'pkg check', description: 'Updates that fit this CLI, and warnings about installed versions that were flagged or unlisted' },
            { command: 'pkg update [name][@version]', description: 'Update one or all packages to the newest version that fits' },
            { command: 'pkg publish <npm name>', description: 'Submit an npm package to the plugin store for indexing and review (it does not publish to npm)' },
        ],
    },
    {
        label: 'Servers',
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
        label: 'Configuration',
        commands: [
            { command: 'configure', description: 'Open the interactive configuration menu' },
            { command: 'configure list', description: 'List all configuration values' },
            { command: 'configure get', description: 'Get a configuration value' },
            { command: 'configure set', description: 'Set a configuration value' },
            { command: 'configure reset', description: 'Reset configuration to defaults' },
        ],
    },
    {
        label: 'Theming',
        commands: [
            { command: 'theme apply', description: 'Switch to a different theme' },
            { command: 'theme current', description: 'Show the current theme' },
            { command: 'theme list', description: 'List all available themes' },
            { command: 'font-size', description: 'Adjust the terminal font size', aliases: 'fontsize' },
        ],
    },
    {
        label: 'Users',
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
        label: 'Encoding',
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
