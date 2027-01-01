import type {
    CliCompletionItem,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliCompletionContext,
    ICliTranslationService,
} from '@qodalis/cli-core';

// Copies of eager logic (`resolveCompletionPath`, `flagTakesNextWord`, `translateCommandDescription`, ...), kept here
// on purpose: a module a lazy chunk shares with the entry is split out of it, which costs bytes on the critical
// path. `describe-parity.spec.ts` feeds both the same input and compares.

const bare = (s: string) => s.replace(/^-+/, '');
const MISSING = '\u0000missing\u0000';

/** The first translation a language pack has for `keys`, else `literal` (an empty translation is a translation). */
export function textOf(
    translator: ICliTranslationService,
    keys: (string | undefined)[],
    literal: string,
): string {
    for (const key of keys) {
        if (!key) continue;
        const value = translator.t(key, MISSING);
        if (value !== MISSING) return value;
    }
    return literal;
}

const find = (
    name: string,
    descriptors: ICliCommandParameterDescriptor[],
): ICliCommandParameterDescriptor | undefined =>
    descriptors.find(
        (d) => d.name === name || d.aliases?.some((a) => a === name),
    );

interface Flag {
    name: string;
    hasEquals: boolean;
    short: boolean;
}

const asFlag = (text: string): Flag | undefined => {
    const m = /^(--?)([a-zA-Z0-9_][^\s=]*)(=.*)?$/.exec(text);
    return m
        ? { name: m[2], hasEquals: m[3] !== undefined, short: m[1] === '-' }
        : undefined;
};

/** Whether `flag` takes the word after it as its value (`--sides 6`, `-rn 5`). */
const takesNextWord = (
    flag: Flag,
    descriptors: ICliCommandParameterDescriptor[],
): boolean => {
    if (flag.hasEquals) return false;
    const descriptor = find(flag.name, descriptors);
    if (descriptor) return descriptor.type !== 'boolean';
    if (!flag.short || flag.name.length < 2 || !/^[a-zA-Z]+$/.test(flag.name)) {
        return false;
    }
    const letters = [...flag.name].map((l) => find(l, descriptors));
    return (
        letters.every(
            (d, i) => d && (i === letters.length - 1 || d.type === 'boolean'),
        ) && letters[letters.length - 1]!.type !== 'boolean'
    );
};

/** What the words before the cursor resolve to, read left to right like the executor reads them. */
export function resolvePath(
    tokens: string[],
    tokenIndex: number,
    processors: ICliCommandProcessor[],
    currentToken = '',
): {
    chain: ICliCommandProcessor[];
    descriptors: ICliCommandParameterDescriptor[];
    subCommands?: ICliCommandProcessor[];
    isFlagValue: boolean;
} {
    const words = tokens.slice(0, tokenIndex);
    const chain: ICliCommandProcessor[] = [];
    let descriptors: ICliCommandParameterDescriptor[] = [];
    let candidates: ICliCommandProcessor[] | undefined = processors;
    let isFlagValue = false;
    for (let i = 0; i < words.length; i++) {
        const flag = asFlag(words[i]);
        if (flag) {
            if (!takesNextWord(flag, descriptors)) continue;
            if (i + 1 < words.length) {
                if (!asFlag(words[i + 1])) i++;
            } else if (!currentToken.startsWith('-')) {
                isFlagValue = true;
            }
            continue;
        }
        const name = words[i].toLowerCase();
        const match: ICliCommandProcessor | undefined = candidates?.find(
            (p) =>
                p.command.toLowerCase() === name ||
                p.aliases?.some((a) => a.toLowerCase() === name),
        );
        if (match) {
            chain.push(match);
            descriptors = [...(match.parameters ?? []), ...descriptors];
        }
        candidates = match?.processors?.length ? match.processors : undefined;
    }
    return { chain, descriptors, subCommands: candidates, isFlagValue };
}

/**
 * Adds the description and kind of commands, sub-commands and options (the global ones included) to items that
 * carry none, from what the registry holds in memory (a lazy stub describes itself from its manifest entry; no chunk
 * is loaded).
 */
export function describeCandidates(
    items: CliCompletionItem[],
    context: ICliCompletionContext,
    registry: ICliCommandProcessorRegistry,
    translator: ICliTranslationService,
    globals: ICliCommandParameterDescriptor[] = [],
): CliCompletionItem[] {
    const { token, tokens, tokenIndex } = context;
    const at = resolvePath(tokens, tokenIndex, registry.processors, token);
    const path = at.chain.map((p) => p.command);
    const isOption = token.startsWith('-');
    const commands =
        tokenIndex === 0
            ? registry.processors
            : isOption || at.isFlagValue
              ? undefined
              : at.subCommands;
    // Nearest command first, then the global ones, each name once
    const seen = new Set<string>();
    const options = isOption
        ? [...at.descriptors, ...globals].filter(
              (d) => !seen.has(d.name) && !!seen.add(d.name),
          )
        : [];

    return items.map((item) => {
        if (item.description || item.kind) {
            return item;
        }
        const value = item.value.toLowerCase();
        const command = commands?.find(
            (p) =>
                p.command.toLowerCase() === value ||
                p.aliases?.some((a) => a.toLowerCase() === value),
        );
        if (command) {
            return {
                ...item,
                kind: 'command',
                description:
                    textOf(
                        translator,
                        [
                            `cli.${[...path, command.command].join('.')}.description`,
                            command.descriptionKey,
                        ],
                        command.description ?? '',
                    ) || undefined,
            };
        }
        const option = options.find(
            (o) =>
                o.name === bare(item.value) ||
                o.aliases?.some((a) => bare(a) === bare(item.value)),
        );
        if (option) {
            const keys: string[] = [];
            for (let i = path.length; i >= 1; i--) {
                keys.push(
                    `cli.${path.slice(0, i).join('.')}.options.${option.name}.description`,
                );
            }
            return {
                ...item,
                kind: 'option',
                description:
                    textOf(
                        translator,
                        [...keys, option.descriptionKey],
                        option.description,
                    ) || undefined,
            };
        }
        return item;
    });
}
