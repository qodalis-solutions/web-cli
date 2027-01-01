import { mdText, tsString } from '../templates/escape';
import type { ConsoleAnswers } from '../names';

/** The Console extension API (`consoleApi`) the page is written for: 2 is the shared runtime (React and the kit come from the Console, Console 3.8.0). */
export const CONSOLE_API = 2;
/** The kit, as the Console's own modules pin it: the first version with the Vite plugin `@qodalis/console-kit/vite`. */
export const KIT_VERSION = '^3.8.0';

const json = (value: unknown): string => JSON.stringify(value, null, 4) + '\n';

export function packageJsonTemplate(a: ConsoleAnswers): string {
    return json({
        name: a.packageName,
        version: '0.0.1',
        description: a.description,
        license: 'MIT',
        type: 'module',
        keywords: [
            'qodalis',
            'qodalis-console',
            'qodalis-console-plugin',
            'console',
        ],
        files: ['dist'],
        exports: {
            './extension.js': './dist/extension.js',
            './extension.css': './dist/extension.css',
            './package.json': './package.json',
        },
        scripts: {
            build: 'vite build',
            test: 'vitest run',
            typecheck: 'tsc --noEmit',
        },
        devDependencies: {
            '@qodalis/console-kit': KIT_VERSION,
            '@testing-library/dom': '^10.4.2',
            '@testing-library/react': '^16.3.3',
            '@types/react': '^18.3.12',
            '@types/react-dom': '^18.3.1',
            '@vitejs/plugin-react': '^4.3.4',
            autoprefixer: '^10.4.20',
            jsdom: '^26.1.0',
            postcss: '^8.5.31',
            react: '^18.3.1',
            'react-dom': '^18.3.1',
            tailwindcss: '^3.4.15',
            typescript: '~5.6.3',
            vite: '^6.4.5',
            vitest: '^3.2.7',
        },
        qodalis: {
            kind: 'console',
            consoleApi: CONSOLE_API,
            title: a.title,
            icon: a.icon,
            extension: { js: 'dist/extension.js', css: 'dist/extension.css' },
        },
    });
}

export function viteConfigTemplate(a: ConsoleAnswers): string {
    return `import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { qodalisConsoleRuntime } from '@qodalis/console-kit/vite';

/**
 * The build of a Console plugin for the Console's shared runtime: one ES module, \`dist/extension.js\`, and its
 * stylesheet \`dist/extension.css\`. React and the kit are not in it, the Console gives them (\`qodalisConsoleRuntime\`),
 * so the file holds only your own code and libraries. Exactly these two files: the plugin store records only them. An
 * app build rather than library mode, which leaves ES output unminified; the entry keeps its exports (the extension).
 */
export default defineConfig(({ command }) => ({
    plugins: [
        react(),
        // The id in tailwind.config.js (\`extensionScope(...)\`): the kit puts it in \`data-qd-ext\` at run time. It is the id the server registers the page under.
        ...(command === 'build' ? [qodalisConsoleRuntime({ ids: [${tsString(a.name)}] })] : []),
    ],
    // The bundle runs in the Console's page, which has no \`process\`; tests keep React's development build
    define: command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {},
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        rollupOptions: {
            input: 'src/index.tsx',
            preserveEntrySignatures: 'exports-only',
            output: {
                format: 'es',
                entryFileNames: 'extension.js',
                inlineDynamicImports: true,
                assetFileNames: (asset) => (asset.names?.some((n) => n.endsWith('.css')) ? 'extension.css' : '[name]-[hash][extname]'),
            },
        },
    },
    test: { environment: 'jsdom' },
}));
`;
}

export function tailwindConfigTemplate(a: ConsoleAnswers): string {
    return `import kit, { extensionScope } from '@qodalis/console-kit/tailwind-preset';

/** The kit's preset (the Console's theme tokens as colors); no preflight: the Console has its own base styles. */
export default {
    presets: [kit],
    content: ['./src/**/*.{ts,tsx}', './node_modules/@qodalis/console-kit/dist/**/*.js'],
    corePlugins: { preflight: false },
    // Utilities apply only inside the elements the Console mounts this page into (the class \`qd-extension\` and the
    // id \`data-qd-ext\`), so they never override the Console's own classes or another page's. Keep the id equal to
    // the one in vite.config.ts.
    important: extensionScope(${tsString(a.name)}),
};
`;
}

export function postcssConfigTemplate(): string {
    return `export default { plugins: { tailwindcss: {}, autoprefixer: {} } };\n`;
}

export function tsconfigTemplate(): string {
    return json({
        compilerOptions: {
            target: 'ES2020',
            lib: ['ES2020', 'DOM', 'DOM.Iterable'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            skipLibCheck: true,
            isolatedModules: true,
            noEmit: true,
            types: ['vite/client'],
        },
        include: ['src'],
    });
}

export function stylesCssTemplate(): string {
    return `@tailwind components;\n@tailwind utilities;\n`;
}

export function gitignoreTemplate(): string {
    return `node_modules/\ndist/\n*.log\n`;
}

export function indexTemplate(): string {
    return `import './styles.css';
import { defineExtension } from '@qodalis/console-kit';
import Page from './Page';

/** The page: the Console loads this module at \`/x/<id>\` and mounts it with its context. */
export default defineExtension(Page);
`;
}

export function messagesTemplate(a: ConsoleAnswers): string {
    return `import { defineMessages } from '@qodalis/console-kit';

/** The page's own texts, in the Console's language. Add \`de\`, \`ro\`, ... next to \`en\`: a missing language falls back to English. */
export const messages = {
    page: defineMessages({
        en: {
            title: ${tsString(a.title)},
            subtitle: ${tsString(a.description)},
            commands: 'Commands',
            user: 'Signed-in user',
            name: 'Name',
            description: 'Description',
            empty: 'The server has no commands.',
            error: 'Could not load the commands',
        },
    }),
};
`;
}

export function pageTemplate(): string {
    return `import {
    Badge,
    DataTable,
    EmptyState,
    ErrorState,
    PageHeader,
    Spinner,
    StatCard,
    useApi,
    useAsync,
    useConsole,
    useTranslations,
} from '@qodalis/console-kit';
import { messages } from './messages';

interface Command {
    command: string;
    description?: string;
}

/** A demo page: the server's commands, styled and translated like the Console's own pages. Replace the body with your own. */
export default function Page() {
    const { user } = useConsole(); // the signed-in user, permissions, theme, language, navigate(), ...
    const api = useApi(); // JSON over the Console's session
    const { t } = useTranslations(messages); // the Console's language, plural rules, dates
    const commands = useAsync(() => api.get<Command[]>('/api/v1/qd/commands'), [api]);
    const rows = commands.data ?? [];

    return (
        <>
            <PageHeader title={t('page.title')} subtitle={t('page.subtitle')} />
            {/* The Console's page padding */}
            <div className="p-4 sm:p-6 space-y-4">
                {commands.loading ? (
                    <Spinner />
                ) : commands.error ? (
                    <ErrorState title={t('page.error')} error={commands.error} onRetry={commands.refetch} />
                ) : (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <StatCard label={t('page.commands')} value={rows.length} />
                            <StatCard label={t('page.user')} value={user.name} />
                        </div>
                        {rows.length === 0 ? (
                            <EmptyState message={t('page.empty')} />
                        ) : (
                            <DataTable
                                data={rows}
                                keyExtractor={(c) => c.command}
                                columns={[
                                    {
                                        key: 'command',
                                        header: t('page.name'),
                                        sortValue: (c) => c.command,
                                        render: (c) => <span className="font-mono text-primary">{c.command}</span>,
                                    },
                                    {
                                        key: 'description',
                                        header: t('page.description'),
                                        render: (c) => c.description ?? <Badge variant="neutral">-</Badge>,
                                    },
                                ]}
                            />
                        )}
                    </>
                )}
            </div>
        </>
    );
}
`;
}

export function testTemplate(a: ConsoleAnswers): string {
    return `import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { ConsoleExtension } from '@qodalis/console-kit';
import { fakeConsole, json, mountExtension } from '@qodalis/console-kit/testing';
import extension from './index';

const module = extension as ConsoleExtension;

let unmount: (() => void) | undefined;
afterEach(() => {
    unmount?.();
    unmount = undefined;
    cleanup();
});

describe('page', () => {
    it('lists the server commands', async () => {
        const fake = fakeConsole(${tsString(a.name)}, {
            server: (path) => (path === '/api/v1/qd/commands' ? json([{ command: 'echo', description: 'Prints text' }]) : json({ error: 'not found' }, 404)),
        });
        unmount = await mountExtension(module, fake.context);

        expect(await screen.findByText('echo')).toBeTruthy();
        expect(screen.getByText('Prints text')).toBeTruthy();
        expect(fake.state.requests.map((r) => r.path)).toContain('/api/v1/qd/commands');
    });

    it('says so when the commands cannot be loaded', async () => {
        const fake = fakeConsole(${tsString(a.name)}, { server: () => json({ error: 'boom' }, 500) });
        unmount = await mountExtension(module, fake.context);

        expect(await screen.findByText('Could not load the commands')).toBeTruthy();
    });
});
`;
}

export function readmeTemplate(a: ConsoleAnswers): string {
    return `# ${mdText(a.packageName)}

${mdText(a.description)}

A page for the Qodalis Console, the admin UI of the Qodalis CLI servers (Node, .NET, Python), built with \`@qodalis/console-kit\`. It is shipped as two files, \`dist/extension.js\` and \`dist/extension.css\`, and installed from a server's Console (Plugins, then Store).

## Develop

\`\`\`bash
npm install
npm run build       # vite build -> dist/extension.js + dist/extension.css
npm test            # vitest, with the kit's fake Console (@qodalis/console-kit/testing)
npm run typecheck
\`\`\`

\`src/Page.tsx\` is a demo that lists the server's commands: replace it with your page. Texts live in \`src/messages.ts\` (add languages next to \`en\`). To try the build in a Console, register the files from a server plugin of your own (\`addConsoleExtension\`, \`AddConsoleExtension\`, \`add_console_extension\`) and serve \`dist/\`, or publish a prerelease and install it from the Plugin store.

## How it is built

The page is built for the Console's shared runtime: the Console gives React, React DOM and \`@qodalis/console-kit\` to every page, and \`qodalisConsoleRuntime\` (\`@qodalis/console-kit/vite\`, in \`vite.config.ts\`) leaves them out of \`dist/extension.js\`, which holds only your own code and libraries. Write \`import { useState } from 'react'\` and \`import { ... } from '@qodalis/console-kit'\` as usual. The page needs Console 3.8.0 or newer, and a Console at least as new as the kit version it was built with; an older one says so on the page. Keep the page id (\`${a.name}\`) the same in \`vite.config.ts\` and \`tailwind.config.js\`.

## Publish

\`\`\`bash
qd login
qd publish --dry-run    # checks package.json and the two files, publishes nothing
qd publish
\`\`\`

\`package.json\` carries the \`qodalis\` block the Plugin store reads:

- \`kind: "console"\` and the keyword \`qodalis-console-plugin\` make it a Console plugin.
- \`consoleApi\` is the version of the Console extension API the page is written for (positive integer; ${CONSOLE_API} is the shared runtime). The store only offers the plugin to Consoles that have it.
- \`extension\` names the built files, at most 5 MB each. \`title\` and \`icon\` (one emoji) are shown in the store.
- \`serverPackages\` (optional, not set here because this page needs no server plugin) lists the server packages the page depends on: a list, or \`{ "node", "dotnet", "python" }\`. Add it when your page calls a server plugin's API.
- \`qodalis.config.entries\` (optional) declares settings with defaults, read in the page with \`useExtensionConfig()\`.

Docs: https://console.qodalis.com/docs/console
`;
}

export function agentsMdTemplate(a: ConsoleAnswers): string {
    const fence = '`'.repeat(3);
    return `# AGENTS.md

\`${a.packageName}\` is a page for the Qodalis Console (the admin UI of the Qodalis CLI servers): ${mdText(a.description)}. It is built with \`@qodalis/console-kit\` and shipped as \`dist/extension.js\` + \`dist/extension.css\`.

Docs: https://console.qodalis.com/docs/console

## Commands

${fence}bash
npm install
npm run build        # vite build -> dist/extension.js + dist/extension.css (exactly these two files)
npm test             # vitest + jsdom, the kit's fakeConsole/mountExtension
npm run typecheck
qd publish --dry-run # check before publishing; qd login first for the real publish
${fence}

## Structure

| Path | Purpose |
|---|---|
| \`src/index.tsx\` | Entry: \`export default defineExtension(Page)\` |
| \`src/Page.tsx\` | The page (React), built from the kit's components |
| \`src/messages.ts\` | The page's texts per language (\`defineMessages\`); only \`en\` to start |
| \`src/styles.css\` | Tailwind layers; becomes \`dist/extension.css\` |
| \`vite.config.ts\` | Build into the two files for the Console's shared runtime (\`qodalisConsoleRuntime\`), and the vitest setup |
| \`tailwind.config.js\` | The kit's preset, no preflight, utilities scoped to the page (\`extensionScope\`) |
| \`package.json\` | The \`qodalis\` block (\`kind\`, \`consoleApi\`, \`title\`, \`icon\`, \`extension\`) read by the Plugin store |

## Rules

- Import components, hooks and the extension API only from \`@qodalis/console-kit\` (\`useConsole\`, \`useApi\`, \`useTranslations\`, \`useAsync\`, \`PageHeader\`, \`DataTable\`, ...). Tests use \`@qodalis/console-kit/testing\`.
- Keep \`important: extensionScope(...)\` and \`preflight: false\` in \`tailwind.config.js\`, and the same page id there and in \`qodalisConsoleRuntime({ ids })\` in \`vite.config.ts\`: the Console loads every extension's stylesheet into its own page.
- React and \`@qodalis/console-kit\` are not bundled: the Console provides them at run time, so the page needs Console 3.8.0 or newer and one at least as new as the kit version in \`package.json\`. Do not bundle your own copy.
- The build must stay two files: no extra chunks, no assets next to \`extension.js\`.
- Show texts through \`useTranslations\`, not string literals; add languages in \`src/messages.ts\`.
- Do not add \`publisher\` to package.json by hand: \`qd publish\` does. Do not raise \`consoleApi\` unless the page needs a newer Console API.
- Never keep a secret in the page: it runs in the browser.
- Build, test and typecheck before you report a change as done.
`;
}
