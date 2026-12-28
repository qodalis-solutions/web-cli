/*
 * Public API Surface of @qodalis/cli-preset-full: one array of the modules of every command that was built into the
 * 2.x engine. Importing it loads only the stubs of the commands (and the server's eager part); each command's code
 * arrives on first use.
 */
import type { ICliModule } from '@qodalis/cli-core';
import { standardPreset } from '@qodalis/cli-preset-standard';
import { serverModule } from '@qodalis/cli-server';

/** The standard preset and the server commands: pass it as `modules: [...fullPreset]`. */
export const fullPreset: ICliModule[] = [...standardPreset, serverModule];
