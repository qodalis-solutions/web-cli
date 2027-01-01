import type {
    CliCompletionItem,
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliCompletionContext,
    ICliTranslationService,
} from '@qodalis/cli-core';

const bare = (s: string) => s.replace(/^-+/, '');
const MISSING = '\u0000';

/** A translation, or the literal text when no language pack has it (keys as in `translateCommandDescription`). */
const translate = (
    translator: ICliTranslationService,
    keys: (string | undefined)[],
    literal: string,
): string => {
    for (const key of keys) {
        const value = key && translator.t(key, MISSING);
        if (value && value !== MISSING) return value;
    }
    return literal;
};

/**
 * Adds the description and kind of commands, sub-commands and options to items that carry none, from what the
 * registry holds in memory (a lazy stub describes itself from its manifest entry; no chunk is loaded).
 * Written without the eager path resolver and translation helpers: sharing modules with the entry would split them out of it.
 */
export function describeCandidates(
    items: CliCompletionItem[],
    context: ICliCompletionContext,
    registry: ICliCommandProcessorRegistry,
    translator: ICliTranslationService,
): CliCompletionItem[] {
    const { token, tokens, tokenIndex } = context;
    // The command the words before the cursor name, word by word (flags are skipped)
    const chain: ICliCommandProcessor[] = [];
    let level: ICliCommandProcessor[] | undefined = registry.processors;
    for (const word of tokens.slice(0, tokenIndex)) {
        if (word.startsWith('-')) continue;
        const w = word.toLowerCase();
        const match: ICliCommandProcessor | undefined = level?.find(
            (p) =>
                p.command.toLowerCase() === w ||
                p.aliases?.some((a) => a.toLowerCase() === w),
        );
        if (match) chain.push(match);
        level = match?.processors;
    }
    const path = chain.map((p) => p.command);
    const isOption = token.startsWith('-');
    // After a flag the word is its value, not a command
    const candidates =
        isOption || tokens[tokenIndex - 1]?.startsWith('-') ? undefined : level;
    const options: ICliCommandParameterDescriptor[] = isOption
        ? chain.flatMap((p) => p.parameters ?? [])
        : [];

    return items.map((item) => {
        if (item.description || item.kind) {
            return item;
        }
        const value = item.value.toLowerCase();
        const command = candidates?.find(
            (p) =>
                p.command.toLowerCase() === value ||
                p.aliases?.some((a) => a.toLowerCase() === value),
        );
        if (command) {
            return {
                ...item,
                kind: 'command',
                description:
                    translate(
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
                    translate(
                        translator,
                        [...keys, option.descriptionKey],
                        option.description,
                    ) || undefined,
            };
        }
        return item;
    });
}
