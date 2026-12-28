import type {
    ICliCommandChildProcessor,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliConfigurationOption,
} from '../interfaces/command-processor';
import type { CliProcessorMetadata, CliStateConfiguration } from '../models';

/** What help, completion and configure read about a command. No functions. */
export interface CliLazyCommandManifest {
    command: string;
    aliases?: string[];
    description?: string;
    descriptionKey?: string;
    longDescription?: string;
    examples?: string[];
    version?: string;
    acceptsRawInput?: boolean;
    valueRequired?: boolean;
    /** The command adds sub-commands to the command of the same name (`extendsProcessor`). */
    extendsProcessor?: boolean;
    supportsJsonOutput?: boolean;
    metadata?: CliProcessorMetadata;
    parameters?: Omit<ICliCommandParameterDescriptor, 'validator'>[];
    stateConfiguration?: CliStateConfiguration;
    configurationOptions?: Omit<ICliConfigurationOption, 'validator'>[];
    processors?: CliLazyCommandManifest[];
}

/** The module a lazy chunk exports: the real processors, matched to the stubs by `command`. */
export interface CliLazyCommandsModule {
    processors: ICliCommandProcessor[];
}

/** A command stub: everything the manifest says, no command code. The registry swaps it for the real processor. */
export interface ICliLazyCommandProcessor extends ICliCommandProcessor {
    readonly lazy: true;
    /** Identity of the `lazyCommands` call that made the stub: all its stubs share one. Reading it loads nothing. */
    readonly group: object;
    /** The command words from the top-level command of the call down to this stub (`['server', 'logs']`). */
    readonly groupPath: readonly string[];
    /** Loads the chunk once (shared by all stubs of the call) and returns its processors. */
    load(): Promise<ICliCommandProcessor[]>;
}

/**
 * Stubs for the commands of a manifest. `load` (typically `() => import('./commands')`) runs once, on the first use of
 * any stub; a failed load is tried again on the next use. The registry replaces the stubs with the loaded processors.
 */
export function lazyCommands(
    manifest: CliLazyCommandManifest[],
    load: () => Promise<CliLazyCommandsModule>,
): ICliLazyCommandProcessor[] {
    const group = {};
    let pending: Promise<ICliCommandProcessor[]> | undefined;
    // The same promise for every caller until it fails, so callers can tell which stubs share one load
    const shared = (): Promise<ICliCommandProcessor[]> => {
        if (!pending) {
            const attempt = Promise.resolve()
                .then(load)
                .then((m) => m.processors);
            pending = attempt;
            attempt.catch(() => {
                if (pending === attempt) pending = undefined;
            });
        }
        return pending;
    };

    const build = (entry: CliLazyCommandManifest, parent?: ICliLazyCommandProcessor): ICliLazyCommandProcessor => {
        const stub: ICliLazyCommandProcessor & ICliCommandChildProcessor = {
            lazy: true,
            group,
            groupPath: parent ? [...parent.groupPath, entry.command] : [entry.command],
            command: entry.command,
            load: shared,
            processCommand: () => {
                throw new Error('lazy command was not resolved');
            },
        };
        const { processors: subs, ...fields } = entry;
        for (const [key, value] of Object.entries(fields)) {
            if (value !== undefined && key !== 'command') (stub as unknown as Record<string, unknown>)[key] = value;
        }
        if (parent) stub.parent = parent;
        if (subs) stub.processors = subs.map((s) => build(s, stub));
        return stub;
    };
    return manifest.map((entry) => build(entry));
}

export function isLazyCommand(p: ICliCommandProcessor): p is ICliLazyCommandProcessor {
    return (p as Partial<ICliLazyCommandProcessor>).lazy === true && typeof (p as ICliLazyCommandProcessor).load === 'function';
}
