import type { CommandSpec } from './command';
import { ciCommand } from './commands/ci';
import { completionCommand } from './commands/completion';
import { configCommand } from './commands/config';
import { doctorCommand } from './commands/doctor';
import { helpCommand } from './commands/help';
import { initCommand } from './commands/init';
import { loginCommand } from './commands/login';
import { logoutCommand } from './commands/logout';
import { lsCommand } from './commands/ls';
import { ownerCommand } from './commands/owner';
import { publishCommand } from './commands/publish';
import { searchCommand } from './commands/search';
import { tokenCommand } from './commands/token';
import { viewCommand } from './commands/view';
import { whoamiCommand } from './commands/whoami';

export { globalFlags, envVars, errorCodes, exitCodes } from './globals';

/**
 * The ONE table of commands. Everything else (help, completion, validation, the docs reference) reads it.
 * To add or implement a command: edit src/commands/<name>.ts (metadata and `run` live together) and list it here.
 */
export const commandTable: CommandSpec[] = [
    initCommand,
    searchCommand,
    viewCommand,
    publishCommand,
    lsCommand,
    ownerCommand,
    ciCommand,
    loginCommand,
    logoutCommand,
    whoamiCommand,
    tokenCommand,
    configCommand,
    completionCommand,
    doctorCommand,
    helpCommand,
];
