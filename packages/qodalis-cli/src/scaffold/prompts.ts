import type { Prompter } from '../deps';

export function toPascalCase(str: string): string {
    return str
        .split(/[-_\s]+/)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join('');
}

export interface PluginAnswers {
    name: string;
    description: string;
    processorName: string;
    /** The npm package name; standalone plugins only (the monorepo always uses `@qodalis/cli-<name>`). */
    packageName?: string;
}

/** The rules for a plugin name (the package is `<scope>/cli-<name>`, or `<name>-qodalis-plugin` without a scope; `@qodalis/cli-<name>` in the web-cli monorepo): true, or the reason it is wrong. */
export function validatePluginName(value: string): true | string {
    if (!value) return 'Plugin name is required';
    if (value !== value.toLowerCase()) return 'Must be lowercase';
    if (/\s/.test(value)) return 'Must not contain spaces';
    if (value.startsWith('cli-')) return 'Do not prefix with "cli-" (added automatically)';
    if (!/^[a-z][a-z0-9-]*$/.test(value)) return 'Must start with a letter, only lowercase letters, numbers, and hyphens';
    return true;
}

/** The class name goes into `Cli<Name>CommandProcessor` and file contents: PascalCase letters and digits only. */
export function validateProcessorName(value: string): true | string {
    return /^[A-Z][A-Za-z0-9]*$/.test(value) ? true : 'Must start with an uppercase letter and contain only letters and digits (PascalCase, e.g. Weather)';
}

export async function promptForPluginInfo(prompt: Prompter): Promise<PluginAnswers> {
    const name = await prompt.input({
        message: 'Plugin name (lowercase, e.g. "mylib"):',
        validate: validatePluginName,
    });

    const description = await prompt.input({
        message: 'Description:',
        default: `CLI extension for ${name}`,
    });

    const processorName = await prompt.input({
        message: `Processor class name (Cli___CommandProcessor):`,
        default: toPascalCase(name),
        validate: validateProcessorName,
    });

    return { name, description, processorName };
}
