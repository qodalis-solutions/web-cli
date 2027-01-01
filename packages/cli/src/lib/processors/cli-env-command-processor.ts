import {
    CliProcessCommand,
    CliStateConfiguration,
    DefaultLibraryAuthor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import {
    applyEnvironmentChange,
    CliEnvironment,
    CliEnvironmentSnapshot,
    ICliEnvironment,
    ICliEnvironment_TOKEN,
} from '../services/cli-environment';
import { LIBRARY_VERSION } from '../version';
import { lazyBody } from './lazy-body';
import { CLI_ENV_GLOBAL_PERMISSION, parseAssignments } from './cli-env-parse';

export { CLI_ENV_GLOBAL_PERMISSION, parseAssignments } from './cli-env-parse';

/** Where the code of `export`, `unset` and `env` loads from (replaceable for specs). */
export const envChunks = {
    body: () => import('./cli-env-body').then((m) => (m.share(parseAssignments, CLI_ENV_GLOBAL_PERMISSION), m.envBody)),
};

const env = lazyBody(envChunks, 'the environment commands');
const [runExport, runUnset, runEnv] = [env.run('exportCommand'), env.run('unset'), env.run('env')];
const [describeExport, describeUnset, describeEnv] = [
    env.describe('writeExportDescription'),
    env.describe('writeUnsetDescription'),
    env.describe('writeEnvDescription'),
];

interface EnvironmentState {
    /** Each user's own variables ('' when signed out). */
    profiles: CliEnvironmentSnapshot;
    /** Shared variables (`export --global`). */
    global?: Record<string, string>;
}

const GLOBAL_PARAMETER: ICliCommandParameterDescriptor = {
    name: 'global',
    aliases: ['g'],
    description: `Shared by every user (needs ${CLI_ENV_GLOBAL_PERMISSION} with the users plugin)`,
    required: false,
    type: 'boolean',
};

/**
 * `export` — set environment variables.
 *
 * Usage:
 *   export VAR=value
 *   export VAR="value with spaces" OTHER=1
 *
 * Variables are saved for the signed-in user (`--global`: for everyone) and
 * restored on the next visit. `NAME=value` alone is for this terminal only.
 */
export class CliExportCommandProcessor implements ICliCommandProcessor {
    command = 'export';

    version = LIBRARY_VERSION;
    description = 'Set environment variables';
    author = DefaultLibraryAuthor;
    acceptsRawInput = true;
    metadata = { icon: '📦', module: 'shell' };

    parameters = [GLOBAL_PARAMETER];

    stateConfiguration: CliStateConfiguration = {
        storeName: 'environment',
        initialState: { profiles: {}, global: {} } as EnvironmentState,
    };

    /**
     * Restore saved variables, save every later change (export, unset) and
     * follow changes saved in other tabs and terminals.
     */
    async initialize(context: ICliExecutionContext): Promise<void> {
        const env = context.services.get<ICliEnvironment>(ICliEnvironment_TOKEN);
        if (!(env instanceof CliEnvironment)) return;
        const store = context.state;
        const apply = (state: EnvironmentState | undefined) =>
            env.load(state?.profiles, state?.global);
        apply(store.getState<EnvironmentState>());
        // Each change is applied to the latest saved state, under the cross-tab
        // lock: two tabs (or two users) changing variables keep both changes
        // While this terminal's own changes are being saved, the store can
        // emit a state without the later ones (`export A=1 B=2`): apply the
        // saved state once they are all written
        let saving = 0;
        env.onChange = (change) => {
            saving++;
            void store
                .update((state) =>
                    applyEnvironmentChange(state as EnvironmentState, change),
                )
                .finally(() => {
                    if (--saving === 0) apply(store.getState<EnvironmentState>());
                });
        };
        store.subscribe((state) => {
            if (saving === 0) apply(state as EnvironmentState);
        });
    }

    processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        return runExport(command, context);
    }

    loadBody: (context: ICliExecutionContext) => Promise<unknown> = env.loadBody;

    writeDescription(context: ICliExecutionContext): void {
        describeExport(context);
    }
}

/**
 * `unset` — remove environment variables.
 */
export class CliUnsetCommandProcessor implements ICliCommandProcessor {
    command = 'unset';

    version = LIBRARY_VERSION;
    description = 'Remove environment variables';
    author = DefaultLibraryAuthor;
    acceptsRawInput = true;
    metadata = { icon: '🗑️', module: 'shell' };
    parameters = [{ ...GLOBAL_PARAMETER, description: `Remove the shared value (needs ${CLI_ENV_GLOBAL_PERMISSION} with the users plugin)` }];

    processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        return runUnset(command, context);
    }

    loadBody: (context: ICliExecutionContext) => Promise<unknown> = env.loadBody;

    writeDescription(context: ICliExecutionContext): void {
        describeUnset(context);
    }
}

/**
 * `env` / `printenv` — display environment variables.
 */
export class CliEnvCommandProcessor implements ICliCommandProcessor {
    command = 'env';

    version = LIBRARY_VERSION;
    aliases = ['printenv'];
    description = 'Display environment variables';
    author = DefaultLibraryAuthor;
    acceptsRawInput = true;
    metadata = { icon: '🌍', module: 'shell' };

    processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        return runEnv(command, context);
    }

    loadBody: (context: ICliExecutionContext) => Promise<unknown> = env.loadBody;

    writeDescription(context: ICliExecutionContext): void {
        describeEnv(context);
    }
}
