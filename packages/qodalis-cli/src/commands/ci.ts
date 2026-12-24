import * as fs from 'fs';
import * as path from 'path';
import { CommandSpec } from '../command';
import { QdError } from '../errors';
import { LIBRARY_VERSION } from '../lib/version';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';

export function detectPackageManager(dir: string): PackageManager {
    if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
    return 'npm';
}

/** The workflow's text. Action versions are the majors this repository's own workflows use. */
export function renderWorkflow(manager: PackageManager, trustedPublishing: boolean): string {
    const install = manager === 'pnpm' ? 'pnpm install --frozen-lockfile' : manager === 'yarn' ? 'yarn install --frozen-lockfile' : 'npm ci';
    const publish =
        manager === 'pnpm'
            ? `pnpm publish --access public --no-git-checks${trustedPublishing ? ' --provenance' : ''}`
            : `npm publish --access public${trustedPublishing ? ' --provenance' : ''}`;
    const lines = [
        '# Publishes the plugin when you push a version tag (git tag v1.0.0 && git push --tags):',
        '# npm first, then the Qodalis plugin store (the secret QODALIS_TOKEN is created on the store\'s site: Account > Tokens).',
        'name: Publish',
        '',
        'on:',
        '  push:',
        '    tags:',
        "      - 'v*'",
        '',
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: read',
        ...(trustedPublishing ? ['      id-token: write # npm trusted publishing and provenance'] : []),
        '    steps:',
        '      - uses: actions/checkout@v7',
        ...(manager === 'pnpm' ? ['      - uses: pnpm/action-setup@v6', '        with:', '          version: latest'] : []),
        '      - uses: actions/setup-node@v7',
        '        with:',
        '          node-version: 22',
        '          registry-url: https://registry.npmjs.org',
        `          cache: ${manager}`,
        ...(trustedPublishing ? ['      - run: npm install -g npm@latest # trusted publishing needs npm 11.5.1 or newer'] : []),
        `      - run: ${install}`,
        '      - run: npm run build --if-present',
        `      - run: ${publish}`,
        ...(trustedPublishing ? [] : ['        env:', '          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}']),
        `      - run: npx qodalis@${LIBRARY_VERSION.split('.')[0]} publish --skip-npm`,
        '        env:',
        '          QODALIS_TOKEN: ${{ secrets.QODALIS_TOKEN }}',
        '',
    ];
    return lines.join('\n');
}

const github: CommandSpec = {
    name: 'github',
    group: 'Publish',
    summary: 'Write a GitHub Actions workflow that publishes on a tag',
    usage: 'github [--dir <dir>] [--force] [--trusted-publishing]',
    description:
        'Writes .github/workflows/publish.yml: on a version tag (v*) it builds, runs "npm publish" (with the secret NPM_TOKEN, or with npm trusted\n' +
        'publishing and provenance when --trusted-publishing is given) and then "qodalis publish --skip-npm" with the secret QODALIS_TOKEN.\n' +
        'pnpm and Yarn projects are detected from their lockfile. An existing file is never overwritten without --force.',
    flags: [
        { name: 'dir', type: 'string', valueName: 'dir', description: 'The plugin\'s folder (default: the current folder)' },
        { name: 'force', type: 'boolean', description: 'Overwrite an existing workflow file' },
        { name: 'trusted-publishing', type: 'boolean', description: 'Publish to npm with trusted publishing (OIDC) and provenance instead of NPM_TOKEN' },
    ],
    examples: ['{prog} ci github', '{prog} ci github --trusted-publishing --force'],
    docs: 'qd/tokens',
    async run(ctx, { flags }) {
        const dir = path.resolve(ctx.cwd, typeof flags.dir === 'string' ? flags.dir : '.');
        const relative = path.join('.github', 'workflows', 'publish.yml');
        const file = path.join(dir, relative);
        if (fs.existsSync(file) && flags.force !== true) {
            throw new QdError('EEXIST', `${relative} already exists`, { hint: `Pass --force to overwrite it: ${ctx.prog} ci github --force` });
        }
        const trusted = flags['trusted-publishing'] === true;
        const manager = detectPackageManager(dir);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, renderWorkflow(manager, trusted), 'utf-8');

        let version = '1.0.0';
        try {
            const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'));
            if (typeof parsed.version === 'string') version = parsed.version;
        } catch {
            // no package.json yet: the example tag stays generic
        }
        const steps = [
            `Create a token at ${ctx.registry}/account/tokens (signed in with GitHub) and add it as the repository secret QODALIS_TOKEN`,
            ...(trusted ? ['Enable trusted publishing for the package on npmjs.com (package settings), pointing at this repository and workflow'] : ['Add an npm automation token as the repository secret NPM_TOKEN']),
            `Publish by pushing a tag: git tag v${version} && git push --tags`,
        ];
        ctx.emit({ file: path.relative(ctx.cwd, file) || relative, created: true, packageManager: manager, trustedPublishing: trusted, steps }, [
            `Wrote ${relative} (${manager}${trusted ? ', trusted publishing' : ''}).`,
            '',
            'Next:',
            ...steps.map((step, i) => `  ${i + 1}. ${step}`),
        ]);
    },
};

export const ciCommand: CommandSpec = {
    name: 'ci',
    group: 'Publish',
    summary: 'Set up publishing from CI',
    usage: 'ci <github>',
    description: 'Helpers for publishing from a CI system.',
    flags: [],
    examples: ['{prog} ci github', '{prog} ci github --force'],
    docs: 'qd/tokens',
    subcommands: [github],
    async run(ctx) {
        throw new QdError('EUSAGE', 'ci needs a subcommand: github', { hint: `Run: ${ctx.prog} help ci` });
    },
};
