import type { ICliTranslationService } from '../interfaces/services';

/**
 * Translation keys of what a command shows, following the key style of command descriptions
 * (`cli.<command path>.description`, the path joined with dots: `cli.data-explorer.query.description`):
 *
 * | Text | Key |
 * | --- | --- |
 * | command or sub-command description | `cli.<path>.description` |
 * | long description | `cli.<path>.long_description` |
 * | example line `n` (from 0) | `cli.<path>.examples.<n>` |
 * | option description | `cli.<path>.options.<name>.description` |
 * | example value `n` of an option | `cli.<path>.options.<name>.examples.<n>` |
 * | label of a choice | `cli.<path>.options.<name>.choices.<value>` |
 *
 * An option key is also looked up on the parent commands (`cli.data-explorer.options.source.description` serves every
 * sub-command that has `--source`); the most specific one wins. The order is always: derived key, the descriptor's
 * explicit `descriptionKey`, the literal text. A plugin that carries no translations shows its literal (English) text.
 */
const MISSING = '\u0000missing\u0000';

function lookup(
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

/** The keys of an option's text, most specific command first, then its parents. */
function optionKeys(path: string[], name: string, suffix: string): string[] {
    const keys: string[] = [];
    for (let i = path.length; i >= 1; i--) {
        keys.push(`cli.${path.slice(0, i).join('.')}.options.${name}.${suffix}`);
    }
    return keys;
}

/** A command's or sub-command's description. */
export function translateCommandDescription(
    translator: ICliTranslationService,
    path: string[],
    command: { description?: string; descriptionKey?: string },
): string {
    if (!command.description && !command.descriptionKey) return '';
    return lookup(translator, [`cli.${path.join('.')}.description`, command.descriptionKey], command.description ?? '');
}

/** A command's long description. */
export function translateLongDescription(
    translator: ICliTranslationService,
    path: string[],
    command: { longDescription?: string },
): string | undefined {
    if (command.longDescription === undefined) return undefined;
    return lookup(translator, [`cli.${path.join('.')}.long_description`], command.longDescription);
}

/** One example line of a command. */
export function translateExample(translator: ICliTranslationService, path: string[], index: number, text: string): string {
    return lookup(translator, [`cli.${path.join('.')}.examples.${index}`], text);
}

/** An option's description. */
export function translateOptionDescription(
    translator: ICliTranslationService,
    path: string[],
    option: { name: string; description: string; descriptionKey?: string },
): string {
    return lookup(translator, [...optionKeys(path, option.name, 'description'), option.descriptionKey], option.description);
}

/** One example value of an option. */
export function translateOptionExample(
    translator: ICliTranslationService,
    path: string[],
    optionName: string,
    index: number,
    text: string,
): string {
    return lookup(translator, optionKeys(path, optionName, `examples.${index}`), text);
}

/** The label of one value an option accepts, or `undefined` when no language pack has one. */
export function translateChoiceLabel(
    translator: ICliTranslationService,
    path: string[],
    optionName: string,
    value: string,
): string | undefined {
    const label = lookup(translator, optionKeys(path, optionName, `choices.${value}`), MISSING);
    return label === MISSING ? undefined : label;
}

/**
 * Run `read` with the translator switched to `locale` (when it is not the current one), then switch back; the one
 * place that reads another language's text, e.g. `describe({ locale: 'en' })`.
 */
export function withLocale<T>(translator: ICliTranslationService, locale: string | undefined, read: () => T): T {
    if (!locale || locale === translator.getLocale()) return read();
    const current = translator.getLocale();
    translator.setLocale(locale);
    try {
        return read();
    } finally {
        translator.setLocale(current);
    }
}

/**
 * A translator that reads `locale` while leaving the real one's locale alone (it uses `tIn`), or `undefined` when
 * `locale` is the current one (use the translator itself) or the translator has no `tIn` (use {@link withLocale}).
 */
export function translatorForLocale(
    translator: ICliTranslationService,
    locale: string | undefined,
): ICliTranslationService | undefined {
    if (!locale || locale === translator.getLocale() || !translator.tIn) return undefined;
    return {
        t: (key, defaultValue, params) => translator.tIn!(locale, key, defaultValue, params),
        tIn: (other, key, defaultValue, params) => translator.tIn!(other, key, defaultValue, params),
        getLocale: () => locale,
        setLocale: () => undefined,
        addTranslations: (l, translations) => translator.addTranslations(l, translations),
        getAvailableLocales: () => translator.getAvailableLocales(),
    };
}
