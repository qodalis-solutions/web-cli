import { ICliCommandParameterDescriptor, ICliCommandProcessor, ICliKeyValueStore } from '@qodalis/cli-core';
import { COMMAND_TOKEN_REGEX, CommandParser, ParsedToken } from '../parsers/command-parser';
import { redactSecretFlagsByName } from './cli-secret-flags';
import { expandShortFlags, findDescriptor, flagTakesNextWord } from '../parsers/reconcile-args';

const MASK = '***';

/** A quoted string (double or single) from the start of the text, closed. */
const CLOSED_QUOTE = /^(?:"(?:[^"\\]|\\.)*"|'[^']*')/;

/** A range of the text to replace with the mask. */
interface Edit {
    start: number;
    end: number;
}

/**
 * Masks the value of every parameter a command declares `secret: true`, in every form the parser accepts:
 * `--name v`, `--name=v`, `-n v`, `-n=v`, `-nv`, quoted with double or single quotes. The line is read like the
 * executor reads it: split into the commands of a pipeline or chain, each resolved to its processor (sub-commands
 * included, lazy stubs too: they carry their parameters), so the value of `-p` is masked for the command that
 * declares it and left alone for one that does not.
 *
 * A value that opens a quote never closed is masked up to the end of its command.
 * Throws when the line cannot be read: callers fall back to {@link redactSecretFlagsByName}.
 */
export function redactDeclaredSecrets(line: string, processors: ICliCommandProcessor[]): string {
    const parts = CommandParser.splitByOperators(line);
    let position = 0;
    let result = '';
    for (const part of parts) {
        const at = line.indexOf(part.value, position);
        if (at === -1) throw new Error('A part of the command line was not found in it');
        result += line.slice(position, at);
        result += part.type === 'command' ? redactCommand(part.value, processors) : part.value;
        position = at + part.value.length;
    }
    return result + line.slice(position);
}

function redactCommand(text: string, processors: ICliCommandProcessor[]): string {
    const tokens = [...text.matchAll(COMMAND_TOKEN_REGEX)].filter(
        (m) => m[2] || m[0] === '-' || !m[0].startsWith('-'),
    );
    const edits: Edit[] = [];
    let candidates: ICliCommandProcessor[] | undefined = processors;
    let descriptors: ICliCommandParameterDescriptor[] = [];

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token[2]) {
            // A word: the next level of the command path, until the words are the command's value
            const name = token[0].toLowerCase();
            const match: ICliCommandProcessor | undefined = candidates?.find(
                (p) => p.command.toLowerCase() === name || p.aliases?.some((a) => a.toLowerCase() === name),
            );
            if (match) descriptors = [...(match.parameters ?? []), ...descriptors];
            candidates = match?.processors?.length ? match.processors : undefined;
            continue;
        }

        const flag = flagOf(token);
        const next = tokens[i + 1];
        const takesNext = flagTakesNextWord(flag, descriptors) && !!next && !next[2];
        const valueStart = token.index! + token[0].length - (token[3]?.length ?? 0);

        const descriptor = findDescriptor(flag.name, descriptors);
        if (descriptor) {
            if (descriptor.secret && descriptor.type !== 'boolean') {
                if (flag.hasEquals) edits.push(valueEdit(text, valueStart));
                else if (takesNext) edits.push(valueEdit(text, next!.index!));
            }
        } else if (flag.short && !flag.hasEquals) {
            const letters = expandShortFlags(flag.name, descriptors);
            const last = letters?.[letters.length - 1];
            if (last?.descriptor.secret && takesNext) {
                edits.push(valueEdit(text, next!.index!));
            } else if (!letters) {
                // `-psecret`: the value stuck to the letter
                const stuck = /^([a-zA-Z])(.+)$/.exec(flag.name);
                const stuckDescriptor = stuck ? findDescriptor(stuck[1], descriptors) : undefined;
                if (stuck && stuckDescriptor?.secret && stuckDescriptor.type !== 'boolean') {
                    const nameStart = token.index! + token[1].length;
                    edits.push({ start: nameStart + 1, end: nameStart + flag.name.length });
                }
            }
        }

        // The word a flag takes as its value is not a sub-command
        if (takesNext) i++;
    }

    // An unclosed quote swallows what follows: edits inside an earlier one are dropped
    const kept: Edit[] = [];
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
        if (!kept.length || edit.start >= kept[kept.length - 1].end) kept.push(edit);
    }
    let result = text;
    for (const edit of kept.reverse()) {
        result = result.slice(0, edit.start) + MASK + result.slice(edit.end);
    }
    return result;
}

/** The range of a value that starts at `start`: to the end of the text when it opens a quote that is never closed. */
function valueEdit(text: string, start: number): Edit {
    const first = text[start];
    if ((first === '"' || first === "'") && !CLOSED_QUOTE.test(text.slice(start))) {
        return { start, end: text.length };
    }
    // A word may continue after a closed quote (`"a b"c`): it ends at the next whitespace outside quotes
    let end = start;
    while (end < text.length) {
        const rest = text.slice(end);
        const quoted = CLOSED_QUOTE.exec(rest);
        if (quoted) end += quoted[0].length;
        else if (/\s/.test(text[end])) break;
        else if (text[end] === '\\' && end + 1 < text.length) end += 2;
        else end++;
    }
    return { start, end };
}

function flagOf(match: RegExpMatchArray): Extract<ParsedToken, { kind: 'flag' }> {
    return {
        kind: 'flag',
        name: match[2],
        value: true,
        hasEquals: match[3] !== undefined,
        ...(match[1] === '-' ? { short: true } : {}),
    };
}

/** The declaration-based redactor over the registry's processors; a line it cannot read is returned as it is. */
export function createDeclaredRedactor(getProcessors: () => ICliCommandProcessor[]): (command: string) => string {
    return (command) => {
        try {
            return redactDeclaredSecrets(command, getProcessors());
        } catch {
            return command;
        }
    };
}

/** Declared secrets first, then the names. */
export function createSecretRedactor(getProcessors: () => ICliCommandProcessor[]): (command: string) => string {
    const declared = createDeclaredRedactor(getProcessors);
    return (command) => redactSecretFlagsByName(declared(command));
}

/** What the clean-up needs from the history it cleans. */
export interface SavedHistoryCleanup {
    store: ICliKeyValueStore;
    /** The storage key of the history */
    key: string;
    /** Version of the rules; the clean-up runs once per version */
    version: number;
    redact: (command: string) => string;
    entries: () => string[];
    /** False once another user's history was loaded: its own load cleans it */
    isCurrent: () => boolean;
    /** Replaces the entries and saves them */
    replace: (entries: string[]) => Promise<void>;
}

/**
 * Rewrites the entries of a saved history that the redactors change, in place and in order (an entry that becomes
 * equal to a later one is dropped, as `addCommand` does), and records the version of the rules in the store so it
 * runs once.
 */
export async function cleanSavedHistory(h: SavedHistoryCleanup): Promise<void> {
    const marker = `${h.key}:redacted`;
    const done = await h.store.get<number>(marker);
    if (typeof done === 'number' && done >= h.version) return;
    if (!h.isCurrent()) return;
    const entries = h.entries();
    const cleaned: string[] = [];
    for (const entry of entries) {
        const redacted = h.redact(entry);
        if (!redacted) continue;
        const existing = cleaned.indexOf(redacted);
        if (existing !== -1) cleaned.splice(existing, 1);
        cleaned.push(redacted);
    }
    if (cleaned.length !== entries.length || cleaned.some((c, i) => c !== entries[i])) await h.replace(cleaned);
    await h.store.set(marker, h.version);
}
