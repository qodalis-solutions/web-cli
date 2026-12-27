import {
    CliCommandDescription,
    CliDescribeOptions,
    CliParameterDescription,
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliTranslationService,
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

    constructor(initialProcessors?: ICliCommandProcessor[]) {
        if (initialProcessors) {
            this.processors.push(...initialProcessors);
        }
    }

    public registerProcessor(processor: ICliCommandProcessor): void {
        const existingProcessor = this.getProcessorByName(processor.command);

        if (existingProcessor) {
            // Same instance registered again (e.g. via multiple DI paths) — skip silently
            if (existingProcessor === processor) {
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
                (sub as ICliCommandChildProcessor).parent = host;
                added.push(sub);
            }
            if (added.length > 0) {
                this.mergedByExtension.set(ext, { target: host, subs: added });
            }
        }
    }

    public unregisterProcessor(processor: ICliCommandProcessor): void {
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
                !existingProcessor.originalProcessor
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
