import { DEFAULT_SERVER_TEMPLATE, type ServerAnswers, type ServerTemplate } from '../names';
import { toPascalCase } from '../prompts';
import { oneLine } from './escape';

/** Everything the platform templates need, derived once from the answers. */
export interface ServerVars {
    answers: ServerAnswers;
    /** What the plugin is for (`command` unless the answers say otherwise). */
    template: ServerTemplate;
    /** The plugin id and command (`kanban-board`). */
    name: string;
    /** `KanbanBoard`. */
    pascal: string;
    /** One-line texts. */
    title: string;
    description: string;
    icon: string;
    hasPython: boolean;
    hasDotnet: boolean;
    packageName: string;
    pythonPackage: string;
    /** An importable module name: never starts with a digit. */
    pythonModule: string;
    dotnetPackage: string;
    /** A valid C# namespace derived from the NuGet id. */
    dotnetNamespace: string;
}

/** A Python module name from a distribution-derived one: starts with a letter or underscore. */
export const safePythonModule = (module: string): string => (/^[a-z_]/.test(module) ? module : `plugin_${module}`).replace(/^_+$/, 'plugin');

/** A C# namespace from a NuGet id: each dotted segment an identifier (a leading digit gets `_`). */
export function csNamespace(packageId: string): string {
    const segments = packageId
        .split('.')
        .map((segment) => segment.replace(/[^A-Za-z0-9_]/g, ''))
        .filter(Boolean)
        .map((segment) => (/^[0-9]/.test(segment) ? `_${segment}` : segment));
    return segments.length ? segments.join('.') : 'QodalisPlugin';
}

export function serverVars(answers: ServerAnswers): ServerVars {
    return {
        answers,
        template: answers.template ?? DEFAULT_SERVER_TEMPLATE,
        name: answers.name,
        pascal: toPascalCase(answers.name),
        title: oneLine(answers.title) || answers.name,
        description: oneLine(answers.description),
        icon: oneLine(answers.icon),
        hasPython: answers.platforms.includes('python'),
        hasDotnet: answers.platforms.includes('dotnet'),
        packageName: answers.packageName,
        pythonPackage: answers.pythonPackage,
        pythonModule: safePythonModule(answers.pythonModule),
        dotnetPackage: answers.dotnetPackage,
        dotnetNamespace: csNamespace(answers.dotnetPackage),
    };
}
