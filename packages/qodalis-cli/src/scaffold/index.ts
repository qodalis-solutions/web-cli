import * as fs from 'fs';
import * as path from 'path';
import { QdError } from '../errors';
import { TemplateVars } from './templates/types';
import { packageJsonTemplate } from './templates/package-json';
import { tsupConfigStandaloneTemplate } from './templates/tsup-config-standalone';
import { tsupConfigMonorepoTemplate } from './templates/tsup-config-monorepo';
import { tsconfigStandaloneTemplate } from './templates/tsconfig-standalone';
import { tsconfigMonorepoTemplate } from './templates/tsconfig-monorepo';
import { processorTemplate } from './templates/processor';
import { publicApiTemplate } from './templates/public-api';
import { cliEntrypointTemplate } from './templates/cli-entrypoint';
import { versionTemplate } from './templates/version';
import { testTemplate } from './templates/test';
import { gitignoreTemplate } from './templates/gitignore';
import { pnpmWorkspaceTemplate } from './templates/pnpm-workspace';
import { readmeTemplate } from './templates/readme';
import { agentsMdTemplate } from './templates/agents-md';
import { projectJsonTemplate } from './templates/project-json';
import { tsconfigSpecTemplate } from './templates/tsconfig-spec';
import type { MonorepoInfo } from './detect-monorepo';
import type { PluginAnswers } from './prompts';

export { detectMonorepo } from './detect-monorepo';
export type { MonorepoInfo } from './detect-monorepo';
export { derivePackageName, isReservedPackageName, normalizeScope, npmUserScope, validateFullPackageName } from './package-name';
export { toPascalCase, validatePluginName, validateProcessorName, promptForPluginInfo } from './prompts';
export type { PluginAnswers } from './prompts';

export interface ScaffoldResult {
    /** Absolute path of the new plugin folder. */
    dir: string;
    /** Files created, relative to `dir`. */
    files: string[];
    /** Files of the monorepo that were changed, relative to the monorepo root. */
    updated: string[];
}

/** `my-lib` -> `myLib`: a valid identifier for a plugin name (lower-case letters, digits and hyphens, starting with a letter). */
export function toIdentifier(name: string): string {
    return name.replace(/-+([a-z0-9])/g, (_m, c: string) => c.toUpperCase()).replace(/-+$/, '');
}

/** Writes a web plugin (`answers.packageName` names a standalone one): standalone in `<cwd>/qodalis-cli-<name>`, or under packages/plugins in the web-cli monorepo. */
export function scaffoldPlugin(answers: PluginAnswers, monorepo: MonorepoInfo | null, cwd: string): ScaffoldResult {
    const vars: TemplateVars = {
        name: answers.name,
        identifier: toIdentifier(answers.name),
        packageName: monorepo ? `@qodalis/cli-${answers.name}` : (answers.packageName ?? `${answers.name}-qodalis-plugin`),
        processorName: answers.processorName,
        processorFileName: `cli-${answers.name}-command-processor`,
        description: answers.description,
        version: '0.0.1',
    };

    const isMonorepo = monorepo !== null;
    const dir = isMonorepo ? path.join(monorepo!.pluginsDir, vars.name) : path.join(cwd, `qodalis-cli-${vars.name}`);

    if (fs.existsSync(dir)) {
        throw new QdError('EEXIST', `directory already exists: ${dir}`, { hint: 'Pick another name, or remove the folder' });
    }

    const files: string[] = [];
    const updated: string[] = [];
    const write = (relative: string, content: string) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, 'utf-8');
        files.push(relative.split(path.sep).join('/'));
    };

    write('package.json', packageJsonTemplate(vars, isMonorepo));
    write('tsup.config.ts', isMonorepo ? tsupConfigMonorepoTemplate(vars) : tsupConfigStandaloneTemplate(vars));
    write('tsconfig.json', isMonorepo ? tsconfigMonorepoTemplate(vars) : tsconfigStandaloneTemplate(vars));
    write('README.md', readmeTemplate(vars));
    write(path.join('src', 'public-api.ts'), publicApiTemplate(vars));
    write(path.join('src', 'cli-entrypoint.ts'), cliEntrypointTemplate(vars));
    write(path.join('src', 'lib', 'version.ts'), versionTemplate(vars));
    write(path.join('src', 'lib', 'index.ts'), `export * from './processors/${vars.processorFileName}';\nexport * from './version';\n`);
    write(path.join('src', 'lib', 'processors', `${vars.processorFileName}.ts`), processorTemplate(vars));
    write(path.join('src', 'tests', 'index.spec.ts'), testTemplate(vars));

    if (isMonorepo) {
        write('project.json', projectJsonTemplate(vars));
        write('tsconfig.spec.json', tsconfigSpecTemplate(vars));
        if (updateTsconfigPaths(monorepo!.root, vars.name)) updated.push('tsconfig.base.json');
        if (registerKarmaProject(monorepo!.root, vars.name)) updated.push('angular.json');
    } else {
        write('.gitignore', gitignoreTemplate());
        write('pnpm-workspace.yaml', pnpmWorkspaceTemplate());
        write('AGENTS.md', agentsMdTemplate(vars));
    }

    return { dir, files, updated };
}

function updateTsconfigPaths(monorepoRoot: string, name: string): boolean {
    const tsconfigPath = path.join(monorepoRoot, 'tsconfig.base.json');
    const tsconfig = JSON.parse(fs.readFileSync(tsconfigPath, 'utf-8'));

    const alias = `@qodalis/cli-${name}`;
    if (tsconfig.compilerOptions.paths[alias]) return false;
    tsconfig.compilerOptions.paths[alias] = [`./dist/${name}`];
    fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2) + '\n', 'utf-8');
    return true;
}

/** The Karma test builder runs through angular.json, so the plugin's specs need an entry there. */
function registerKarmaProject(monorepoRoot: string, name: string): boolean {
    const angularJsonPath = path.join(monorepoRoot, 'angular.json');
    if (!fs.existsSync(angularJsonPath)) return false;
    const angularJson = JSON.parse(fs.readFileSync(angularJsonPath, 'utf-8'));
    if (angularJson.projects[name]) return false;

    const root = `packages/plugins/${name}`;
    angularJson.projects[name] = {
        projectType: 'library',
        root,
        sourceRoot: `${root}/src`,
        architect: {
            test: {
                builder: '@angular-devkit/build-angular:karma',
                options: {
                    tsConfig: `${root}/tsconfig.spec.json`,
                    polyfills: ['zone.js', 'zone.js/testing'],
                },
            },
        },
    };
    fs.writeFileSync(angularJsonPath, JSON.stringify(angularJson, null, 2) + '\n', 'utf-8');
    return true;
}
