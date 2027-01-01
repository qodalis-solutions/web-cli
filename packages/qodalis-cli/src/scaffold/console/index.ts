import * as fs from 'fs';
import * as path from 'path';
import { QdError } from '../../errors';
import { pnpmWorkspaceTemplate } from '../templates/pnpm-workspace';
import type { ConsoleAnswers } from '../names';
import type { ScaffoldResult } from '../index';
import {
    agentsMdTemplate,
    gitignoreTemplate,
    indexTemplate,
    messagesTemplate,
    packageJsonTemplate,
    pageTemplate,
    postcssConfigTemplate,
    readmeTemplate,
    stylesCssTemplate,
    tailwindConfigTemplate,
    testTemplate,
    tsconfigTemplate,
    viteConfigTemplate,
} from './templates';

export { CONSOLE_API, KIT_VERSION } from './templates';

/** Writes a Console page project into `<cwd>/qodalis-console-<name>`: a page built with `@qodalis/console-kit`, shipped as dist/extension.js + dist/extension.css. */
export function scaffoldConsolePlugin(
    answers: ConsoleAnswers,
    cwd: string,
): ScaffoldResult {
    const dir = path.join(cwd, `qodalis-console-${answers.name}`);
    if (fs.existsSync(dir)) {
        throw new QdError('EEXIST', `directory already exists: ${dir}`, {
            hint: 'Pick another name, or remove the folder',
        });
    }

    const files: string[] = [];
    const write = (relative: string, content: string) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, 'utf-8');
        files.push(relative);
    };

    write('package.json', packageJsonTemplate(answers));
    write('pnpm-workspace.yaml', pnpmWorkspaceTemplate());
    write('vite.config.ts', viteConfigTemplate(answers));
    write('tailwind.config.js', tailwindConfigTemplate(answers));
    write('postcss.config.js', postcssConfigTemplate());
    write('tsconfig.json', tsconfigTemplate());
    write('.gitignore', gitignoreTemplate());
    write('README.md', readmeTemplate(answers));
    write('AGENTS.md', agentsMdTemplate(answers));
    write('src/index.tsx', indexTemplate());
    write('src/Page.tsx', pageTemplate());
    write('src/messages.ts', messagesTemplate(answers));
    write('src/styles.css', stylesCssTemplate());
    write('src/page.test.tsx', testTemplate(answers));

    return { dir, files, updated: [] };
}
