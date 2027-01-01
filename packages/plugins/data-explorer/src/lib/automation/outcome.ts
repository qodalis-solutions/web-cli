import { I18nText, MESSAGE_KEY_PREFIX, MESSAGES, english } from './messages';

/** What a command produced: the answer in every shape it can be printed, or why it failed. */
export interface Outcome {
    ok: boolean;
    /** The parsed answer: what `process.output` hands to a calling plugin or the next command of a pipe. */
    data?: unknown;
    /** The answer exactly as the server sent it, when the command passes it through unchanged. */
    raw?: string;
    error?: string;
    /** The failure as a translatable sentence; `error` is its English text until the outcome is localised. */
    message?: I18nText;
    errorCode?: string;
    /** More fields of a failure (`confirmation`, `current`, `available`, ...). */
    extra?: Record<string, unknown>;
    /** The human view (default output). */
    human?: () => void | Promise<void>;
    /** One value per line for `--output ndjson`. */
    lines?: () => unknown[];
    /** The text of `--output csv`. */
    csv?: () => string;
}

export function succeed(data: unknown, parts: Omit<Outcome, 'ok' | 'data'> = {}): Outcome {
    return { ok: true, data, ...parts };
}

export function fail(errorCode: string, error: string | I18nText, extra?: Record<string, unknown>): Outcome {
    if (typeof error === 'string') return { ok: false, errorCode, error, ...(extra ? { extra } : {}) };
    return { ok: false, errorCode, error: english(error), message: error, ...(extra ? { extra } : {}) };
}

/** Where a sentence is translated: the CLI's translation service. */
export interface Translator {
    t(key: string, defaultValue: string, params?: Record<string, string | number>): string;
}

/** The sentence `text` in the current language (English when no language pack has it). */
export function say(translator: Translator | undefined, text: I18nText): string {
    const base = MESSAGES[text.id];
    return translator ? translator.t(MESSAGE_KEY_PREFIX + text.id, base, text.params) : english(text);
}

/** The outcome with its failure sentence in the current language. */
export function localize(outcome: Outcome, translator: Translator | undefined): Outcome {
    if (outcome.ok || !outcome.message) return outcome;
    return { ...outcome, error: say(translator, outcome.message) };
}

/** Exit status of a failed command: 2 when it needs a confirmation (`--yes`) or no source was given, else 1. */
export function exitCodeOf(outcome: Outcome): number {
    if (outcome.ok) return 0;
    return outcome.errorCode === 'confirmation_required' || outcome.errorCode === 'source_required' ? 2 : 1;
}

/**
 * The failure as JSON data: the server's own body when it sent `success: false` with its answer (an
 * `/execute` refusal carries columns, messages and more), else `{ success: false, error, errorCode, ... }`.
 */
export function failureBody(outcome: Outcome): Record<string, unknown> {
    if (outcome.data && typeof outcome.data === 'object') return outcome.data as Record<string, unknown>;
    return {
        success: false,
        error: outcome.error ?? 'The command failed',
        ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
        ...(outcome.extra ?? {}),
    };
}
