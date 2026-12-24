/**
 * What other tools may import: `require('qodalis/api')`. No side effects, no process access.
 * The docs generator reads the table; the create-cli-plugin wrapper calls `run`.
 */
export { run, programName } from './main';
export { commandTable, globalFlags, envVars, errorCodes, exitCodes } from './command-table';
export { renderReferenceJson } from './reference';
export { QdError } from './errors';
export { ConfigStore, DEFAULT_REGISTRY, normalizeRegistry } from './config';
export { scaffoldPlugin, detectMonorepo, toPascalCase, validatePluginName } from './scaffold';
export { LIBRARY_VERSION as version } from './lib/version';
export type { CommandSpec, FlagSpec, ArgSpec, Parsed, CommandGroup } from './command';
export type { Context, ResolvedToken } from './context';
export type { Deps, Prompter, SpawnResult } from './deps';
export type { ErrorCodeSpec } from './globals';
