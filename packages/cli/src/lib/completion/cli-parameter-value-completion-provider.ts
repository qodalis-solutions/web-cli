import {
    ICliCompletionContext,
    ICliCompletionProvider,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    isLazyCommand,
} from '@qodalis/cli-core';
import { getAccelerator } from '../wasm';
import { findParameter, resolveCompletionPath } from './cli-completion-path';

/**
 * Tab-completion of a parameter's allowed values (`allowedValues`): after
 * `--format ` it offers `table`, `json`; in `--format=j` it offers
 * `--format=json`. Priority 190, before parameter names.
 */
export class CliParameterValueCompletionProvider implements ICliCompletionProvider {
    priority = 190;

    constructor(private readonly registry: ICliCommandProcessorRegistry) {}

    async getCompletions(context: ICliCompletionContext): Promise<string[]> {
        const { tokens, token } = context;
        if (tokens.length === 0) return [];
        // Not a value: a parameter name, or nothing to complete
        if (token.startsWith('-') && !/^(--?)([^\s=]+)=(.*)$/.test(token)) return [];

        const found = this.complete(context);
        if (found.values?.length) return found.matches;
        // A command that loads on first use (a stub) may declare the values only in its code
        if (!found.lazy) return found.matches;
        try {
            await this.registry.resolveProcessor(found.lazy);
        } catch {
            return [];
        }
        return this.complete(context).matches;
    }

    /** The matches for the value at the cursor, the values they come from and the stub that declares the parameter, if any. */
    private complete(context: ICliCompletionContext): {
        matches: string[];
        values?: string[];
        lazy?: ICliCommandProcessor;
    } {
        const { tokens, tokenIndex, token } = context;
        const lazyOf = (processor?: ICliCommandProcessor) => (processor && isLazyCommand(processor) ? processor : undefined);

        // --name=value: complete the value inside the word
        const inline = /^(--?)([^\s=]+)=(.*)$/.exec(token);
        if (inline) {
            const path = resolveCompletionPath(tokens, tokenIndex, this.registry.processors, token);
            const values = findParameter(inline[2], path.descriptors)?.allowedValues;
            if (!values?.length) {
                // A flag the manifest declares without allowed values is free text; only an undeclared one may be declared by the code
                const declared = !!findParameter(inline[2], path.descriptors);
                return { matches: [], lazy: declared ? undefined : lazyOf(path.processor) };
            }
            const prefix = `${inline[1]}${inline[2]}=`;
            return { matches: matchIgnoringCase(values, inline[3]).map((v) => `${prefix}${v}`), values };
        }

        const path = resolveCompletionPath(tokens, tokenIndex, this.registry.processors, token);
        if (!path.isFlagValue) return { matches: [] };
        const values = path.flag?.allowedValues;
        if (values?.length) return { matches: matchIgnoringCase(values, token), values };
        // Declared without allowed values: free text, nothing to load
        return { matches: [], lazy: path.flag ? undefined : lazyOf(path.processor) };
    }
}

/** The values that start with `prefix`, ignoring case (exact-case matches through the accelerator first). */
function matchIgnoringCase(values: string[], prefix: string): string[] {
    const exact = getAccelerator().prefixMatch(values, prefix);
    if (exact.length) return exact;
    const lower = prefix.toLowerCase();
    return values.filter((v) => v.toLowerCase().startsWith(lower));
}
