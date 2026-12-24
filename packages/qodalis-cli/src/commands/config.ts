import { CommandSpec } from '../command';
import { CONFIG_KEYS, DEFAULT_REGISTRY, MASK } from '../config';
import { QdError } from '../errors';

const keyList = CONFIG_KEYS.join(', ');

function unknownKey(prog: string, key: string): QdError {
    return new QdError('EUSAGE', `unknown config key "${key}"`, { hint: `Keys: ${keyList}. Run: ${prog} config ls` });
}

const getCommand: CommandSpec = {
    name: 'get',
    group: 'Tools',
    summary: 'Print one setting',
    usage: 'get <key>',
    description: 'Prints the effective value of a setting. Saved tokens are never printed, only masked.',
    flags: [],
    args: [{ name: 'key', required: true, description: `Setting name (${keyList})` }],
    examples: ['{prog} config get registry', '{prog} config get registry --json'],
    npmEquivalent: 'npm config get <key>',
    docs: 'qd/reference',
    async run(ctx, { args }) {
        const key = args[0];
        if (key === 'tokens' || key.startsWith('tokens.')) {
            const tokens = ctx.config.masked().tokens ?? {};
            const wanted = key === 'tokens' ? tokens : { [key.slice('tokens.'.length)]: tokens[key.slice('tokens.'.length)] };
            const entries = Object.entries(wanted).filter(([, saved]) => saved);
            if (key !== 'tokens' && entries.length === 0) throw unknownKey(ctx.prog, key);
            ctx.emit({ key, value: Object.fromEntries(entries.map(([registry, saved]) => [registry, saved.token])) }, entries.map(([registry]) => `${registry} ${MASK}`));
            return;
        }
        if (!(CONFIG_KEYS as readonly string[]).includes(key)) throw unknownKey(ctx.prog, key);
        ctx.emit({ key, value: ctx.registry }, ctx.registry);
    },
};

const setCommand: CommandSpec = {
    name: 'set',
    group: 'Tools',
    summary: 'Change a setting',
    usage: 'set <key> <value>',
    description: `Saves a setting in ~/.qodalisrc (mode 0600). "registry" must be an http(s) URL; the default is ${DEFAULT_REGISTRY}. Tokens are written by "login", not here.`,
    flags: [],
    args: [
        { name: 'key', required: true, description: `Setting name (${keyList})` },
        { name: 'value', required: true, description: 'New value' },
    ],
    examples: ['{prog} config set registry https://plugins.example.com', '{prog} config set registry https://plugins.qodalis.com'],
    npmEquivalent: 'npm config set <key> <value>',
    docs: 'qd/reference',
    async run(ctx, { args }) {
        const [key, value] = args;
        if (key !== 'registry') {
            throw key === 'tokens' || key.startsWith('tokens.')
                ? new QdError('EUSAGE', 'tokens are not set by hand', { hint: `Run: ${ctx.prog} login` })
                : unknownKey(ctx.prog, key);
        }
        const registry = ctx.config.setRegistry(value);
        ctx.emit({ key, value: registry }, `${key} = ${registry}`);
    },
};

const lsCommand: CommandSpec = {
    name: 'ls',
    aliases: ['list'],
    group: 'Tools',
    summary: 'List every setting',
    usage: 'ls',
    description: 'Prints the effective settings and the registries a token is saved for. Token values are masked.',
    flags: [],
    examples: ['{prog} config ls', '{prog} config ls --json'],
    npmEquivalent: 'npm config ls',
    docs: 'qd/reference',
    async run(ctx) {
        const data = ctx.config.masked();
        const tokens = data.tokens ?? {};
        const human = [`registry = ${ctx.registry}`, ...Object.entries(tokens).map(([registry, saved]) => `tokens.${registry} = ${saved.token}${saved.user ? ` (${saved.user})` : ''}`), `; file: ${ctx.config.file}`];
        ctx.emit({ file: ctx.config.file, registry: ctx.registry, tokens }, human);
    },
};

export const configCommand: CommandSpec = {
    name: 'config',
    group: 'Tools',
    summary: 'Read and change settings',
    usage: 'config <get|set|ls>',
    description: `Settings live in ~/.qodalisrc (JSON, mode 0600): the registry (default ${DEFAULT_REGISTRY}) and the tokens saved by "login".`,
    flags: [],
    examples: ['{prog} config ls', '{prog} config set registry https://plugins.example.com'],
    npmEquivalent: 'npm config',
    docs: 'qd/reference',
    subcommands: [getCommand, setCommand, lsCommand],
    async run(ctx) {
        throw new QdError('EUSAGE', 'config needs a subcommand: get, set or ls', { hint: `Run: ${ctx.prog} help config` });
    },
};
