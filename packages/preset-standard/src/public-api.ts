/*
 * Public API Surface of @qodalis/cli-preset-standard: one array of the modules of the everyday commands.
 * Importing it loads only the stubs of the commands; each command's code arrives on first use.
 */
import type { ICliModule } from '@qodalis/cli-core';
import { nanoModule } from '@qodalis/cli-nano';
import { htopModule } from '@qodalis/cli-htop';
import { textModule } from '@qodalis/cli-text';
import { datetimeModule } from '@qodalis/cli-datetime';
import { convertModule } from '@qodalis/cli-convert';
import { browserModule } from '@qodalis/cli-browser';
import { systemModule } from '@qodalis/cli-system';
import { debugModule } from '@qodalis/cli-debug';

/** nano, htop, text, datetime, convert, browser, system and debug: pass it as `modules: [...standardPreset]`. */
export const standardPreset: ICliModule[] = [
    nanoModule,
    htopModule,
    textModule,
    datetimeModule,
    convertModule,
    browserModule,
    systemModule,
    debugModule,
];
