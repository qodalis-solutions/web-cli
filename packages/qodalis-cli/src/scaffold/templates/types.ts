export interface TemplateVars {
    name: string;
    /** `name` as a valid camelCase identifier (`my-lib` -> `myLib`), used for the exported module constant and the IIFE global. */
    identifier: string;
    /** The npm package name: `@qodalis/cli-<name>` in the monorepo, else the person's own. */
    packageName: string;
    processorName: string;
    processorFileName: string;
    description: string;
    version: string;
}
