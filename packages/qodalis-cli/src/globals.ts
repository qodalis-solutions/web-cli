import type { FlagSpec } from './command';

/** Flags every command accepts. */
export const globalFlags: FlagSpec[] = [
    { name: 'json', type: 'boolean', description: 'Print one JSON document and nothing else' },
    { name: 'registry', type: 'string', valueName: 'url', description: 'Plugin store to use (default: https://plugins.qodalis.com)' },
    { name: 'token', type: 'string', valueName: 't', description: 'API token for this run (wins over QODALIS_TOKEN and the saved token)' },
    { name: 'yes', short: 'y', type: 'boolean', description: 'Answer yes to confirmations' },
    { name: 'quiet', short: 'q', type: 'boolean', description: 'Only errors and results' },
    { name: 'verbose', type: 'boolean', description: 'Also print debug lines (requests) on stderr' },
    { name: 'help', short: 'h', type: 'boolean', description: 'Show help for the command' },
    { name: 'version', short: 'v', type: 'boolean', description: 'Print the version' },
];

export const envVars: { name: string; description: string }[] = [
    { name: 'QODALIS_TOKEN', description: 'API token (wins over the saved token; for CI)' },
    { name: 'QODALIS_REGISTRY', description: 'Plugin store URL (wins over ~/.qodalisrc)' },
    { name: 'NO_COLOR', description: 'Set to turn colours off' },
    { name: 'CI', description: 'Set to turn prompts and spinners off' },
];

export interface ErrorCodeSpec {
    code: string;
    meaning: string;
    /** `{prog}` is replaced by the program name. */
    whatToDo: string;
}

export const errorCodes: ErrorCodeSpec[] = [
    { code: 'ENEEDAUTH', meaning: 'Not signed in, or the token was rejected', whatToDo: 'Run: {prog} login (or pass --token / set QODALIS_TOKEN)' },
    { code: 'EOWNER', meaning: 'The package is not claimed by this account, or the name is reserved', whatToDo: 'Run: {prog} publish (it claims the package), or {prog} owner claim <package>' },
    { code: 'ECLAIM', meaning: 'The claim failed: the published package lacks your claim code, or another account holds the scope or name', whatToDo: 'Add the code shown by "{prog} owner code" to package.json, bump the version, run {prog} publish again; if another account holds the name, use another scope' },
    { code: 'EMANIFEST', meaning: 'package.json fails the store checks (keywords, qodalis block, bundle)', whatToDo: 'Read the message, fix package.json, run: {prog} publish --dry-run' },
    { code: 'ETHEME', meaning: 'A site theme fails the site engine\'s theme check, or its package.json "files" do not match the theme', whatToDo: 'Fix the errors listed (file and line), run: {prog} doctor, then {prog} publish --dry-run' },
    { code: 'EENGINE', meaning: 'The site engine (@qodalis/site-engine) could not be run to check a theme', whatToDo: 'Run: npm install --save-dev @qodalis/site-engine in the theme folder (or set QD_SITE_ENGINE to a built checkout)' },
    { code: 'ENOTFOUND', meaning: 'The plugin, package or token does not exist in the store', whatToDo: 'Check the name; run: {prog} search <text>' },
    { code: 'ERATE', meaning: 'Too many requests', whatToDo: 'Wait a little and retry' },
    { code: 'ENETWORK', meaning: 'The plugin store could not be reached', whatToDo: 'Check your connection and --registry; run: {prog} doctor' },
    { code: 'EUSAGE', meaning: 'Wrong command, flag or argument (exit code 2)', whatToDo: 'Run: {prog} help <command>' },
    { code: 'ECONFIG', meaning: '~/.qodalisrc cannot be read or is not valid JSON', whatToDo: 'Fix or delete ~/.qodalisrc' },
    { code: 'EEXIST', meaning: 'The folder to create already exists', whatToDo: 'Pick another name or remove the folder' },
    { code: 'EFORBIDDEN', meaning: 'The token may not do this (missing permission, or the action needs a browser sign-in)', whatToDo: 'Use the store\'s site, signed in with GitHub, to manage tokens and release claims' },
    { code: 'EREMOTE', meaning: 'The plugin store answered with an error', whatToDo: 'Read the message; if it says internal error, retry later' },
    { code: 'ENPM', meaning: '"npm publish" failed', whatToDo: 'Read npm\'s output above; if the version is already on npm, run: {prog} publish --skip-npm' },
    { code: 'ETIMEOUT', meaning: 'The browser sign-in was not completed in time', whatToDo: 'Run: {prog} login again, or {prog} login --token <token>' },
];

export const exitCodes: { code: number; meaning: string }[] = [
    { code: 0, meaning: 'Success' },
    { code: 1, meaning: 'Failure (see the error code)' },
    { code: 2, meaning: 'Usage error (EUSAGE)' },
];
