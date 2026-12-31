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
import { CLI_ENV_GLOBAL_PERMISSION } from './cli-env-parse';

export { CLI_ENV_GLOBAL_PERMISSION, parseAssignments } from './cli-env-parse';

/** Where the code of `export`, `unset` and `env` loads from (replaceable for specs). */
export const envChunks = {
    body: () => import('./cli-env-body').then((m) => m.envBody),
};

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
    private body = lazyBody(() => envChunks.body(), 'the environment commands');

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

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await (await this.body.get(context))?.exportCommand(command, context);
    }

    /** Sync by contract: written at once once the chunk is loaded, else when it arrives. */
    writeDescription(context: ICliExecutionContext): void {
        const loaded = this.body.peek();
        if (loaded) loaded.writeExportDescription(context);
        else void this.body.get(context).then((b) => b?.writeExportDescription(context));
    }
}

/**
 * `unset` — remove environment variables.
 */
export class CliUnsetCommandProcessor implements ICliCommandProcessor {
    private body = lazyBody(() => envChunks.body(), 'the environment commands');

    command = 'unset';

    version = LIBRARY_VERSION;
    description = 'Remove environment variables';
    author = DefaultLibraryAuthor;
    acceptsRawInput = true;
    metadata = { icon: '🗑️', module: 'shell' };
    parameters = [{ ...GLOBAL_PARAMETER, description: `Remove the shared value (needs ${CLI_ENV_GLOBAL_PERMISSION} with the users plugin)` }];

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await (await this.body.get(context))?.unset(command, context);
    }

    /** Sync by contract: written at once once the chunk is loaded, else when it arrives. */
    writeDescription(context: ICliExecutionContext): void {
        const loaded = this.body.peek();
        if (loaded) loaded.writeUnsetDescription(context);
        else void this.body.get(context).then((b) => b?.writeUnsetDescription(context));
    }
}

/**
 * `env` / `printenv` — display environment variables.
 */
export class CliEnvCommandProcessor implements ICliCommandProcessor {
    private body = lazyBody(() => envChunks.body(), 'the environment commands');

    command = 'env';

    version = LIBRARY_VERSION;
    aliases = ['printenv'];
    description = 'Display environment variables';
    author = DefaultLibraryAuthor;
    acceptsRawInput = true;
    metadata = { icon: '🌍', module: 'shell' };

    async processCommand(command: CliProcessCommand, context: ICliExecutionContext): Promise<void> {
        await (await this.body.get(context))?.env(command, context);
    }

    /** Sync by contract: written at once once the chunk is loaded, else when it arrives. */
    writeDescription(context: ICliExecutionContext): void {
        const loaded = this.body.peek();
        if (loaded) loaded.writeEnvDescription(context);
        else void this.body.get(context).then((b) => b?.writeEnvDescription(context));
    }
}
