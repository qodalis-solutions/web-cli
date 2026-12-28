import { CliServerCommandProcessor } from './cli-server-command-processor';
import { CliSshCommandProcessor } from './cli-ssh-command-processor';

/** The commands of the package; loaded on first use (see `module.ts`). */
export const processors = [new CliServerCommandProcessor(), new CliSshCommandProcessor()];
