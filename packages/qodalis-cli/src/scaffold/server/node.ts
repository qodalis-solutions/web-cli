import { pnpmWorkspaceTemplate } from '../templates/pnpm-workspace';
import { DOCS_URL, NODE_TYPES_RANGE, PLUGIN_VERSION, SERVER_NPM_VERSION, TYPESCRIPT_RANGE, VITEST_RANGE } from './versions';
import { tsString } from './escape';
import type { ServerVars } from './vars';

/** The node package, at the project root: what `qd publish` publishes and the store lists. */
export function nodeFiles(v: ServerVars): Record<string, string> {
    return {
        'package.json': packageJson(v),
        'tsconfig.json': tsconfig(),
        'pnpm-workspace.yaml': pnpmWorkspaceTemplate(),
        '.gitignore': 'node_modules/\ndist/\n*.tsbuildinfo\n',
        [`src/${v.name}-processor.ts`]: processor(v),
        [`src/${v.name}-module.ts`]: module(v),
        'src/plugin.ts': pluginEntry(v),
        'src/index.ts': index(v),
        [`tests/${v.name}.test.ts`]: test(v),
    };
}

function packageJson(v: ServerVars): string {
    const platforms: Record<string, string> = {};
    if (v.hasPython) platforms.python = v.pythonPackage;
    if (v.hasDotnet) platforms.dotnet = v.dotnetPackage;
    const qodalis: Record<string, unknown> = {
        kind: 'server',
        plugin: v.name,
        title: v.title,
        icon: v.icon,
        ...(Object.keys(platforms).length ? { platforms } : {}),
        entry: './dist/plugin.js',
        autoInstall: true,
    };
    const pkg = {
        name: v.packageName,
        version: PLUGIN_VERSION,
        description: v.description,
        main: 'dist/index.js',
        types: 'dist/index.d.ts',
        // Only the built package and its README: the python/ and dotnet/ folders of the project are never published to npm
        files: ['dist', 'README.md'],
        scripts: {
            build: 'tsc -p tsconfig.json',
            test: 'vitest run',
            prepublishOnly: 'npm run build',
        },
        keywords: ['qodalis', 'qodalis-server-plugin', 'cli-server', 'plugin'],
        peerDependencies: { '@qodalis/cli-server-abstractions': `^${SERVER_NPM_VERSION}` },
        devDependencies: {
            '@qodalis/cli-server-abstractions': `^${SERVER_NPM_VERSION}`,
            '@types/node': NODE_TYPES_RANGE,
            typescript: TYPESCRIPT_RANGE,
            vitest: VITEST_RANGE,
        },
        qodalis,
    };
    return JSON.stringify(pkg, null, 4) + '\n';
}

export function tsconfig(): string {
    return (
        JSON.stringify(
            {
                compilerOptions: {
                    target: 'ES2022',
                    module: 'commonjs',
                    lib: ['ES2022'],
                    outDir: './dist',
                    rootDir: './src',
                    strict: true,
                    esModuleInterop: true,
                    skipLibCheck: true,
                    forceConsistentCasingInFileNames: true,
                    declaration: true,
                    sourceMap: true,
                },
                include: ['src'],
                exclude: ['node_modules', 'dist'],
            },
            null,
            4,
        ) + '\n'
    );
}

function processor(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `import {
    CliCommandParameterDescriptor,
    CliCommandProcessor,
    col,
    getPositionalText,
    type CliProcessCommand,
    type ICliCommandProcessor,
    type ICliOutput,
} from '@qodalis/cli-server-abstractions';

/** Sample data of \`${v.name} list\`: replace it with your own. */
export const SAMPLE_ITEMS = [
    { name: 'alpha', score: 3, done: true },
    { name: 'beta', score: 5, done: false },
    { name: 'gamma', score: 8, done: true },
    { name: 'delta', score: 13, done: false },
];

/** \`${v.name} list\`: a typed table. Rows hold raw values (numbers, booleans); the terminal formats them. */
class ListProcessor extends CliCommandProcessor {
    command = 'list';
    description = 'Lists the sample items as a table';
    examples = [{ command: ${tsString(`${v.name} list --limit 2`)}, description: 'The first two items' }];
    parameters = [new CliCommandParameterDescriptor('limit', 'How many items to show', false, 'number', undefined, SAMPLE_ITEMS.length)];

    async handleOutputAsync(command: CliProcessCommand, out: ICliOutput): Promise<number> {
        const asked = Number(command.args?.limit ?? SAMPLE_ITEMS.length);
        const limit = Number.isFinite(asked) && asked > 0 ? Math.floor(asked) : SAMPLE_ITEMS.length;
        out.heading('Items', { level: 2 });
        out.table(SAMPLE_ITEMS.slice(0, limit), [col.text('Name'), col.number('Score'), col.bool('Done')]);
        return 0;
    }
}

/** \`${v.name}\` greets the value, \`${v.name} list\` shows a table. Output v2: the server downgrades it for older clients. */
export class ${cls} extends CliCommandProcessor {
    command = ${tsString(v.name)};
    description = ${tsString(v.description || `The ${v.title} command`)};
    module = ${tsString(v.name)};
    icon = ${tsString(v.icon)};
    acceptsValue = true;
    examples = [
        { command: ${tsString(`${v.name} Ada`)}, description: 'Greets Ada' },
        { command: ${tsString(`${v.name} list`)}, description: 'Shows the sample items' },
    ];
    documentation = 'Give a name as the value to be greeted. The list sub-command shows how a typed table is written.';
    processors: ICliCommandProcessor[] = [new ListProcessor()];

    async handleOutputAsync(command: CliProcessCommand, out: ICliOutput): Promise<number> {
        const who = (getPositionalText(command) ?? '').trim() || 'world';
        out.heading(${tsString(v.title)}, { level: 2 });
        out.text(\`Hello, \${who}!\`);
        return 0;
    }
}
`;
}

function module(v: ServerVars): string {
    return `import { CliModule, type ICliCommandProcessor } from '@qodalis/cli-server-abstractions';
import { Cli${v.pascal}CommandProcessor } from './${v.name}-processor';

/** The commands of the plugin, registered together (\`builder.addModule(new ${v.pascal}Module())\`). */
export class ${v.pascal}Module extends CliModule {
    name = ${tsString(v.name)};
    version = ${tsString(PLUGIN_VERSION)};
    description = ${tsString(v.description || `The ${v.title} commands`)};
    icon = ${tsString(v.icon)};
    processors: ICliCommandProcessor[] = [new Cli${v.pascal}CommandProcessor()];
}
`;
}

function pluginEntry(v: ServerVars): string {
    return `/**
 * The entry point a server loads when the plugin is installed at runtime (\`qodalis.entry\` of package.json): from the
 * Console's Plugin store or \`admin plugins install\`. For a server built in code use \`builder.addModule(new ${v.pascal}Module())\`.
 * More about what an entry can do (settings, an API, a Console page): ${DOCS_URL}
 */
import type { CliPluginContext, CliPluginEntryInfo, CliPluginEntryResult } from '@qodalis/cli-server-abstractions';
import { ${v.pascal}Module } from './${v.name}-module';

/** Who the plugin is, for \`builder.addPlugin(entry, options)\`. */
export const plugin: CliPluginEntryInfo = { id: ${tsString(v.name)}, package: ${tsString(v.packageName)}, title: ${tsString(v.title)}, icon: ${tsString(v.icon)} };

export async function createPlugin(_context: CliPluginContext): Promise<CliPluginEntryResult> {
    return new ${v.pascal}Module();
}
`;
}

function index(v: ServerVars): string {
    return `export { Cli${v.pascal}CommandProcessor, SAMPLE_ITEMS } from './${v.name}-processor';
export { ${v.pascal}Module } from './${v.name}-module';
export * as ${v.name.replace(/-+([a-z0-9])/g, (_m, c: string) => c.toUpperCase())}PluginEntry from './plugin';
`;
}

function test(v: ServerVars): string {
    const cls = `Cli${v.pascal}CommandProcessor`;
    return `import { describe, expect, it } from 'vitest';
import { CliCollectingOutput, type CliProcessCommand } from '@qodalis/cli-server-abstractions';
import { ${cls} } from '../src/${v.name}-processor';
import { ${v.pascal}Module } from '../src/${v.name}-module';

const command = (value: string, args: Record<string, unknown> = {}): CliProcessCommand => ({
    command: ${tsString(v.name)},
    chainCommands: [],
    rawCommand: ${tsString(v.name)} + (value ? ' ' + value : ''),
    value,
    args,
});

async function run(processor: ${cls}, value: string): Promise<string> {
    const out = new CliCollectingOutput({ version: 2 });
    const code = await processor.handleOutputAsync(command(value), out);
    expect(code).toBe(0);
    return JSON.stringify(out.blocks);
}

describe(${tsString(v.name)}, () => {
    it('greets the value', async () => {
        expect(await run(new ${cls}(), 'Ada')).toContain('Hello, Ada!');
    });

    it('greets the world without a value', async () => {
        expect(await run(new ${cls}(), '')).toContain('Hello, world!');
    });

    it('lists the sample items', async () => {
        const list = new ${cls}().processors![0];
        const out = new CliCollectingOutput({ version: 2 });
        await list.handleOutputAsync!(command('', { limit: 2 }), out);
        const text = JSON.stringify(out.blocks);
        expect(text).toContain('alpha');
        expect(text).not.toContain('gamma');
    });

    it('is registered by its module', () => {
        expect(new ${v.pascal}Module().processors.map((p) => p.command)).toEqual([${tsString(v.name)}]);
    });
});
`;
}
