import { ICliLazyCommandProcessor, lazyCommands } from '@qodalis/cli-core';
import { manifest } from '../commands.manifest';
import { configureStateConfiguration } from '../services/cli-configure-restore';

/**
 * Stubs of the built-in commands that load their code on first use (`pkg`,
 * `configure`, `theme`, `font-size`, `snippet`). The code is one chunk, `commands.ts`.
 */
export function lazyBuiltinProcessors(): ICliLazyCommandProcessor[] {
    const stubs = lazyCommands(manifest, () => import('../commands'));
    for (const stub of stubs) {
        // The default font size depends on the viewport: the generated manifest has the one of Node, not of this page
        if (stub.command === 'configure') {
            stub.stateConfiguration = configureStateConfiguration();
        }
    }
    return stubs;
}
