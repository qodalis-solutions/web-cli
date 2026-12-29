import {
    CliCommandDescription,
    CliDescribeOptions,
    CliParameterDescription,
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliLazyCommandProcessor,
    ICliTranslationService,
    isLazyCommand,
    translateChoiceLabel,
    translateCommandDescription,
    translateExample,
    translateLongDescription,
    translateOptionDescription,
    translateOptionExample,
    translatorForLocale,
    withLocale,
} from '@qodalis/cli-core';

/** Deterministic order, whatever the language of the host. */
function byName(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** A value as plain JSON, or `undefined` when it is not data (a function, a cycle, a symbol). */
function jsonValue(value: unknown): unknown {
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
    try {
        const text = JSON.stringify(value);
        return text === undefined ? undefined : JSON.parse(text);
    } catch {
        return undefined;
    }
}

export class CliCommandProcessorRegistry implements ICliCommandProcessorRegistry {
    public readonly processors: ICliCommandProcessor[] = [];

    /** Called with the processors a lazy chunk delivered, before `resolveProcessor` returns (the boot initializes them). */
    public onProcessorsLoaded?: (processors: ICliCommandProcessor[]) => Promise<void>;

    /** The swap running for a group, so concurrent resolves of one chunk wait for the same one. */
    private readonly swapping = new Map<object, Promise<void>>();

    /** Processors a chunk delivered whose initialization has not finished (it failed), per group. */
    private readonly pendingInit = new Map<object, ICliCommandProcessor[]>();

    /** The sub-commands each swapped stub had of its own, put back when the stub is registered again. */
    private readonly forwarded = new Map<ICliCommandProcessor, ICliCommandProcessor['processors']>();

    /** The commands each group registered a stub for, so a chunk processor that lost its stub to another registration stays out. */
    private readonly stubbed = new WeakMap<object, Set<string>>();

    /** The top-level processors each group's chunk put in the registry. */
    private readonly delivered = new WeakMap<object, ICliCommandProcessor[]>();

    /**
     * The copy of each lazy stub this registry registered. A module creates its stubs once, so every engine of a page
     * (and every test harness) is handed the same objects: what the registry attaches to a stub or changes on it
     * (forwarded sub-commands, merged extensions, parents) is done on its own copy, never on what the module holds.
     */
    private readonly stubCopies = new WeakMap<ICliCommandProcessor, ICliCommandProcessor>();

    /** The translator `describe()` reads descriptions through (set by the engine); without one, the literal text. */
    public translator?: ICliTranslationService;

    /**
     * Sub-commands each extension (`extendsProcessor`) merged into an
     * existing command, removed again when the extension is unregistered.
     */
    private readonly mergedByExtension = new Map<
        ICliCommandProcessor,
        { target: ICliCommandProcessor; subs: ICliCommandProcessor[] }
    >();

    /** What this registry made for itself: copies of stubs (null) and views of a chunk's commands (the shared command they stand for). */
    private readonly ownObjects = new WeakMap<ICliCommandProcessor, ICliCommandProcessor | null>();

    constructor(initialProcessors?: ICliCommandProcessor[]) {
        if (initialProcessors) {
            this.processors.push(...initialProcessors);
        }
    }

    /** A copy of a stub (deep for its sub-commands) that keeps `lazy`, `group`, `load` and the manifest data. */
    private copyStub(stub: ICliCommandProcessor, parent?: ICliCommandProcessor): ICliCommandProcessor {
        const copy: ICliCommandProcessor = { ...stub };
        this.ownObjects.set(copy, null);
        if (parent) (copy as ICliCommandChildProcessor).parent = parent;
        if (stub.processors) copy.processors = stub.processors.map((sub) => this.copyStub(sub, copy));
        return copy;
    }

    /**
     * What a sub-command's `parent` is set to when `host` holds it in this registry. Processors of a module
     * are shared by every engine of the page, so a shared sub-command points at the shared command (not at
     * the view this registry holds for it; a stub's copy stays the parent until the chunk replaces it): the engine that sets it last cannot change what the
     * others see. A sub-command this registry made itself (a copy of a stub's) points at its own host.
     */
    public parentFor(child: ICliCommandProcessor, host: ICliCommandProcessor): ICliCommandProcessor {
        if (this.ownObjects.has(child)) return host;
        return this.ownObjects.get(host) ?? host; // a view stands for its shared command; a stub copy (null) is kept
    }

    /** What this registry holds for a processor: its own copy of a stub, the processor itself otherwise. */
    public registeredFor(processor: ICliCommandProcessor): ICliCommandProcessor {
        return isLazyCommand(processor) ? (this.stubCopies.get(processor) ?? processor) : processor;
    }

    public registerProcessor(processor: ICliCommandProcessor): void {
        if (isLazyCommand(processor)) {
            let copy = this.stubCopies.get(processor) as ICliLazyCommandProcessor | undefined;
            if (!copy) {
                copy = this.copyStub(processor) as ICliLazyCommandProcessor;
                this.stubCopies.set(processor, copy);
            }
            processor = copy;
            const commands = this.stubbed.get(copy.group) ?? new Set<string>();
            commands.add(copy.command.toLowerCase());
            this.stubbed.set(copy.group, commands);
        }
        const existingProcessor = this.getProcessorByName(processor.command);

        if (existingProcessor) {
            // Same instance registered again (e.g. via multiple DI paths) — skip silently
            if (existingProcessor === processor) {
                return;
            }
            // The same stubs registered again after their chunk replaced them: the loaded commands stay
            if (isLazyCommand(processor) && this.delivered.get(processor.group)?.includes(existingProcessor)) {
                return;
            }

            const existingIndex = this.processors.findIndex(
                (p) => p.command === processor.command,
            );

            if (processor.extendsProcessor) {
                // Extension: merge sub-processors into the existing processor
                // instead of replacing it, so existing sub-commands remain available
                if (processor.processors?.length) {
                    if (!existingProcessor.processors) {
                        existingProcessor.processors = [];
                    }
                    const added: ICliCommandProcessor[] = [];
                    for (const sub of processor.processors) {
                        const exists = existingProcessor.processors.find(
                            (p) => p.command === sub.command,
                        );
                        if (!exists) {
                            existingProcessor.processors.push(sub);
                            added.push(sub);
                        }
                    }
                    if (added.length > 0) {
                        this.mergedByExtension.set(processor, {
                            target: existingProcessor,
                            subs: added,
                        });
                    }
                }
                return;
            }

            if (existingProcessor.metadata?.sealed) {
                console.warn(
                    `Processor with command: ${processor.command} is sealed and cannot be replaced.`,
                );

                return;
            }

            if (existingProcessor.extendsProcessor) {
                // The extension arrived before its host: it was kept as a
                // placeholder, the host takes its place and inherits the
                // sub-commands of every extension merged into it
                this.processors[existingIndex] = processor;
                this.adoptPlaceholder(existingProcessor, processor);
                return;
            }

            // Replace the existing processor
            this.processors[existingIndex] = processor;
        } else {
            this.processors.push(processor);
        }
    }

    public async resolveProcessor(processor: ICliCommandProcessor): Promise<ICliCommandProcessor> {
        if (!isLazyCommand(processor)) return processor;

        const path = [...processor.groupPath];
        const chunk = await processor.load();

        // Concurrent resolves of one chunk wait for the same swap (and its initialization)
        const group = processor.group;
        let swap = this.swapping.get(group);
        if (!swap) {
            swap = this.swapStubs(group, chunk).finally(() => this.swapping.delete(group));
            this.swapping.set(group, swap);
        }
        await swap;

        // What is registered for the requested path now (a registration that landed meanwhile counts), never
        // something that is not registered
        let real = chunk.find((p) => p.command.toLowerCase() === path[0].toLowerCase());
        for (const word of path.slice(1)) {
            real = real?.processors?.find((p) => p.command.toLowerCase() === word.toLowerCase());
        }
        if (real && this.isRegistered(real)) return real;
        const registered = this.findRegisteredPath(path);
        if (registered && !isLazyCommand(registered)) return registered;
        const owner = (processor.metadata?.module ?? path[0]) as string;
        if (!real) {
            console.warn(`The commands loaded for "${owner}" have no "${path.join(' ')}" command.`);
        }
        throw Object.assign(new Error(`The loaded commands have no "${path.join(' ')}"`), { missing: true });
    }

    public loadedProcessorsOf(processor: ICliCommandProcessor): ICliCommandProcessor[] {
        return isLazyCommand(processor) ? [...(this.delivered.get(processor.group) ?? [])] : [];
    }

    /** Whether `target` is a registered command or sub-command. */
    private isRegistered(target: ICliCommandProcessor): boolean {
        const visit = (list: ICliCommandProcessor[]): boolean =>
            list.some((p) => p === target || (p.processors ? visit(p.processors) : false));
        return visit(this.processors);
    }

    /** The processor registered under these command names (no aliases), if any. */
    private findRegisteredPath(path: string[]): ICliCommandProcessor | undefined {
        let level: ICliCommandProcessor[] | undefined = this.processors;
        let found: ICliCommandProcessor | undefined;
        for (const word of path) {
            found = level?.find((p) => p.command.toLowerCase() === word.toLowerCase());
            level = found?.processors;
            if (!found) return undefined;
        }
        return found;
    }

    /**
     * Replaces every stub of the group with its real processor (matched by `command`) and registers the rest.
     * Extension stubs go through the extension merge, as eager ones do.
     */
    private async swapStubs(group: object, chunk: ICliCommandProcessor[]): Promise<void> {
        const loaded: ICliCommandProcessor[] = [];
        const delivered = this.delivered.get(group) ?? [];
        const pending = this.pendingInit.get(group) ?? [];
        const matched = new Set<ICliCommandProcessor>();
        const find = (command: string) => chunk.find((p) => p.command.toLowerCase() === command.toLowerCase());

        // Lazy extensions: their sub-commands sit in the host they extend; the real extension takes their place
        // through the same merge as an eager one
        for (const [ext] of [...this.mergedByExtension.entries()]) {
            if (!isLazyCommand(ext) || ext.group !== group) continue;
            const real = find(ext.command);
            if (!real?.extendsProcessor) {
                console.warn(`The commands loaded for "${ext.metadata?.module ?? ext.command}" have no extension "${ext.command}".`);
                continue;
            }
            matched.add(real);
            this.unregisterProcessor(ext);
            this.registerProcessor(real);
            delivered.push(real);
            loaded.push(real);
        }

        for (let i = 0; i < this.processors.length; i++) {
            const stub = this.processors[i];
            if (!isLazyCommand(stub) || stub.group !== group) continue;
            const real = find(stub.command);
            if (!real) continue; // no real processor: it stays a stub, and running it fails
            // Not through `registerProcessor`: a sealed processor may replace its stub, nothing else may
            const registered = this.adoptStubExtensions(stub, real);
            this.processors[i] = registered;
            matched.add(real);
            delivered.push(registered);
            loaded.push(registered);
        }
        for (const real of chunk) {
            if (matched.has(real) || this.processors.includes(real) || delivered.includes(real)) continue;
            // Its stub was replaced by another registration meanwhile: that one stays
            if (this.stubbed.get(group)?.has(real.command.toLowerCase())) continue;
            // In the chunk but without a stub: registered as any processor is
            this.registerProcessor(real);
            // An extension merges into its host instead of taking a place of its own
            if (this.processors.includes(real) || this.mergedByExtension.has(real)) {
                delivered.push(real);
                loaded.push(real);
            }
        }
        if (delivered.length) this.delivered.set(group, delivered);
        // What a failed initialization left over is initialized by the next swap that runs
        const toInit = [...pending, ...loaded.filter((p) => !pending.includes(p))];
        if (toInit.length) {
            this.pendingInit.set(group, toInit);
            await this.onProcessorsLoaded?.(toInit);
            this.pendingInit.delete(group);
        }
    }

    /**
     * Sub-commands that extensions merged into a stub move onto the processor that replaces it. The real processors
     * of a chunk are shared by every registry of the page, so when extensions merged into this registry's stub it gets
     * a view of the real one (its prototype, with a `processors` list of its own) and the real one stays untouched.
     * Returns what to register in the stub's place.
     */
    private adoptStubExtensions(stub: ICliCommandProcessor, real: ICliCommandProcessor): ICliCommandProcessor {
        const entries = [...this.mergedByExtension.entries()].filter(([, merged]) => merged.target === stub);
        let target = real;
        if (entries.length > 0) {
            // State `initialize` writes with `this.x = …` lands on the view (the object this registry runs); the real
            // sub-commands keep the real processor as `parent`, as they are shared by every registry
            target = Object.create(real) as ICliCommandProcessor;
            this.ownObjects.set(target, real);
            target.processors = [...(real.processors ?? [])];
            for (const [ext, merged] of entries) {
                const added: ICliCommandProcessor[] = [];
                for (const sub of merged.subs) {
                    if (target.processors.some((p) => p.command === sub.command)) continue;
                    target.processors.push(sub);
                    (sub as ICliCommandChildProcessor).parent = this.parentFor(sub, target);
                    added.push(sub);
                }
                this.mergedByExtension.set(ext, { target, subs: added });
            }
        }
        // A stub still held (the context processor of a terminal) sees the real sub-commands as they change
        this.forwarded.set(stub, stub.processors);
        Object.defineProperty(stub, 'processors', {
            configurable: true,
            enumerable: true,
            get: () => target.processors,
            set: (value) => {
                target.processors = value;
            },
        });
        return target;
    }

    /**
     * Moves the sub-commands of an extension placeholder (and of the
     * extensions merged into it) onto the host that replaces it. The host's
     * own sub-commands win on name clashes.
     */
    private adoptPlaceholder(
        placeholder: ICliCommandProcessor,
        host: ICliCommandProcessor,
    ): void {
        const others = [...this.mergedByExtension.entries()].filter(
            ([, m]) => m.target === placeholder,
        );
        const otherSubs = new Set(others.flatMap(([, m]) => m.subs));
        const groups: [ICliCommandProcessor, ICliCommandProcessor[]][] = [
            [
                placeholder,
                (placeholder.processors ?? []).filter(
                    (sub) => !otherSubs.has(sub),
                ),
            ],
            ...others.map(
                ([ext, m]) =>
                    [ext, m.subs] as [ICliCommandProcessor, ICliCommandProcessor[]],
            ),
        ];

        for (const [ext] of others) {
            this.mergedByExtension.delete(ext);
        }

        for (const [ext, subs] of groups) {
            const added: ICliCommandProcessor[] = [];
            for (const sub of subs) {
                if (!host.processors) {
                    host.processors = [];
                }
                if (host.processors.some((p) => p.command === sub.command)) {
                    continue;
                }
                host.processors.push(sub);
                (sub as ICliCommandChildProcessor).parent = this.parentFor(sub, host);
                added.push(sub);
            }
            if (added.length > 0) {
                this.mergedByExtension.set(ext, { target: host, subs: added });
            }
        }
    }

    /**
     * Remove a command. A sealed one is refused, unless `options.owner` says the
     * caller is unloading the module that owns it (the boot service's unload
     * path): then the module's own object, its lazy stub's copy and what the
     * stub's chunk delivered are removed even when sealed.
     */
    public unregisterProcessor(processor: ICliCommandProcessor, options?: { owner?: boolean }): void {
        const own: ICliCommandProcessor[] = options?.owner ? [processor] : [];
        if (isLazyCommand(processor)) {
            const group = processor.group;
            if (options?.owner) {
                const copy = this.stubCopies.get(processor);
                if (copy) own.push(copy);
                own.push(...(this.delivered.get(group) ?? []));
            }
            processor = this.stubCopies.get(processor) ?? processor;
            this.delivered.delete(group);
            this.pendingInit.delete(group);
            for (const [stub, own] of [...this.forwarded.entries()]) {
                if (!isLazyCommand(stub) || stub.group !== group) continue;
                Object.defineProperty(stub, 'processors', { configurable: true, enumerable: true, writable: true, value: own });
                this.forwarded.delete(stub);
            }
        }
        // An extension only removes the sub-commands it added, never the
        // command it extended (e.g. `pkg remove server-logs` removes
        // `server logs`, not `server`)
        const merged = this.mergedByExtension.get(processor);
        if (merged) {
            this.mergedByExtension.delete(processor);
            merged.target.processors = (merged.target.processors ?? []).filter(
                (sub) => !merged.subs.includes(sub),
            );
            return;
        }
        if (processor.extendsProcessor) {
            // Merged nothing (all its sub-commands already existed)
            const existing = this.getProcessorByName(processor.command);
            if (existing && existing !== processor) return;
        }

        const existingProcessor = this.getProcessorByName(processor.command);

        if (existingProcessor) {
            if (
                existingProcessor.metadata?.sealed &&
                !existingProcessor.originalProcessor &&
                !own.includes(existingProcessor)
            ) {
                console.warn(
                    `Processor with command: ${processor.command} is sealed and cannot be removed.`,
                );
                return;
            }
        }

        const index = this.processors.findIndex(
            (p) => p.command === processor.command,
        );

        if (index !== -1) {
            const current = this.processors[index];
            for (const [ext, m] of [...this.mergedByExtension.entries()]) {
                if (m.target === current && !current.originalProcessor) {
                    this.mergedByExtension.delete(ext);
                }
            }
            if (current.originalProcessor) {
                // Restore the original processor instead of removing
                this.processors[index] = current.originalProcessor;
            } else {
                this.processors.splice(index, 1);
            }
        }
    }

    public findProcessor(
        mainCommand: string,
        chainCommands: string[],
    ): ICliCommandProcessor | undefined {
        return this.findProcessorInCollection(
            mainCommand,
            chainCommands,
            this.processors,
        );
    }

    /**
     * Recursively searches for a processor matching the given command.
     * @param mainCommand The main command name.
     * @param chainCommands The remaining chain commands (if any).
     * @param processors The list of available processors.
     * @returns The matching processor or undefined if not found.
     */
    public findProcessorInCollection(
        mainCommand: string,
        chainCommands: string[],
        processors: ICliCommandProcessor[],
    ): ICliCommandProcessor | undefined {
        const lowerCommand = mainCommand.toLowerCase();
        const processor = processors.find(
            (p) =>
                p.command.toLowerCase() === lowerCommand ||
                p.aliases?.some((a) => a.toLowerCase() === lowerCommand),
        );

        if (!processor) {
            return undefined;
        }

        if (chainCommands.length === 0) {
            return processor;
        }

        if (processor.processors && processor.processors.length > 0) {
            return this.findProcessorInCollection(
                chainCommands[0],
                chainCommands.slice(1),
                processor.processors,
            );
        } else if (processor.acceptsRawInput || processor.valueRequired) {
            return processor;
        }

        return undefined;
    }

    public getRootProcessor(
        child: ICliCommandChildProcessor,
    ): ICliCommandProcessor {
        return child.parent ? this.getRootProcessor(child.parent) : child;
    }

    private getProcessorByName(name: string): ICliCommandProcessor | undefined {
        return this.processors.find(
            (p) => p.command.toLowerCase() === name.toLowerCase(),
        );
    }

    /**
     * A JSON-serialisable description of the registered commands (and nested sub-commands): what a program needs to
     * call them. `options.command` limits it to one command path.
     */
    public describe(options: CliDescribeOptions = {}): CliCommandDescription[] {
        const translator = options.translator ?? this.translator;
        if (!translator) return this.describeIn(options);
        // Another language is read through the translator's `tIn`, which leaves its locale alone; a translator
        // without it is switched for the duration of the read
        const view = translatorForLocale(translator, options.locale);
        if (view) return this.describeIn(options, view);
        return withLocale(translator, options.locale, () => this.describeIn(options, translator));
    }

    private describeIn(options: CliDescribeOptions, translator?: ICliTranslationService): CliCommandDescription[] {
        const includeHidden = options.includeHidden === true;
        const describeAll = (
            processors: ICliCommandProcessor[],
            parent: string[],
            module?: string,
        ): CliCommandDescription[] =>
            // Sorted by name, so the order does not depend on which plugin loaded first
            [...processors]
                .filter((p) => includeHidden || !p.metadata?.hidden)
                .sort((a, b) => byName(a.command, b.command))
                .map((p) => this.describeProcessor(p, parent, module, includeHidden, describeAll, translator));

        const words = (options.command ?? '').split(/\s+/).filter(Boolean);
        if (words.length === 0) return describeAll(this.processors, []);

        const found = this.findProcessor(words[0], words.slice(1));
        if (!found) return [];
        // The path as the processors are named (aliases resolved), so a nested command is described under its parents
        const path: string[] = [];
        let level: ICliCommandProcessor[] = this.processors;
        let current: ICliCommandProcessor | undefined;
        for (const word of words) {
            current = level.find(
                (p) => p.command.toLowerCase() === word.toLowerCase() || p.aliases?.some((a) => a.toLowerCase() === word.toLowerCase()),
            );
            if (!current) break;
            path.push(current.command);
            level = current.processors ?? [];
        }
        if (current !== found) return [];
        const parentPath = path.slice(0, -1);
        const root = this.getRootProcessor(found as ICliCommandChildProcessor);
        return [this.describeProcessor(found, parentPath, root.metadata?.module, includeHidden, describeAll, translator)];
    }

    private describeProcessor(
        p: ICliCommandProcessor,
        parent: string[],
        inheritedModule: string | undefined,
        includeHidden: boolean,
        describeAll: (list: ICliCommandProcessor[], parent: string[], module?: string) => CliCommandDescription[],
        translator?: ICliTranslationService,
    ): CliCommandDescription {
        const path = [...parent, p.command];
        const text = {
            description: translator ? translateCommandDescription(translator, path, p) : p.description,
            longDescription: translator ? translateLongDescription(translator, path, p) : p.longDescription,
        };
        const module = p.metadata?.module ?? inheritedModule;
        const parameters: CliParameterDescription[] = [...(p.parameters ?? [])].sort((a, b) => byName(a.name, b.name)).map((d) => ({
            name: d.name,
            ...(d.aliases?.length ? { aliases: [...d.aliases].sort(byName) } : {}),
            type: d.type,
            required: d.required === true,
            ...(jsonValue(d.defaultValue) !== undefined ? { default: jsonValue(d.defaultValue) } : {}),
            description: translator ? translateOptionDescription(translator, path, d) : d.description,
            ...(d.allowedValues?.length ? { allowedValues: [...d.allowedValues] } : {}),
            ...(() => {
                if (!translator || !d.allowedValues?.length) return {};
                const labels: Record<string, string> = {};
                for (const v of d.allowedValues) {
                    const label = translateChoiceLabel(translator, path, d.name, v);
                    if (label) labels[v] = label;
                }
                return Object.keys(labels).length ? { allowedValueLabels: labels } : {};
            })(),
            ...(d.examples?.length ? { examples: translator ? d.examples.map((e, i) => translateOptionExample(translator, path, d.name, i, e)) : [...d.examples] } : {}),
            repeatable: d.type === 'array' || d.repeatable === true,
        }));
        return {
            name: p.command,
            path,
            ...(p.aliases?.length ? { aliases: [...p.aliases].sort(byName) } : {}),
            ...(text.description ? { description: text.description } : p.description !== undefined ? { description: p.description } : {}),
            ...(text.longDescription ? { longDescription: text.longDescription } : {}),
            ...(module ? { module } : {}),
            ...(p.version ? { version: p.version } : {}),
            parameters,
            acceptsValue: p.acceptsRawInput === true || p.valueRequired === true,
            ...(p.examples?.length ? { examples: translator ? p.examples.map((e, i) => translateExample(translator, path, i, e)) : [...p.examples] } : {}),
            structuredOutput: p.supportsJsonOutput === true,
            ...(p.metadata?.hidden ? { hidden: true } : {}),
            commands: describeAll(p.processors ?? [], path, module),
        };
    }
}
