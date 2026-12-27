import { RawJson } from '../raw-json';
/** The contract's names for the type a parameter is bound as (`parameterTypes`). */
export type WireParameterType = 'text' | 'integer' | 'decimal' | 'number' | 'boolean' | 'date' | 'datetime' | 'null' | 'json';
import { OptionsError, ParsedOptions } from './options';

const INTEGER_LITERAL = /^[+-]?\d+$/;
const DECIMAL_LITERAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const NUMBER_LITERAL = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** Whether a double keeps every digit of this number text: at most 15 significant digits, and a whole number within 2^53. */
function isExactNumber(text: string): boolean {
    const n = Number(text);
    if (!Number.isFinite(n)) return false;
    if (INTEGER_LITERAL.test(text)) return Number.isSafeInteger(n);
    if (Number.isInteger(n) && !Number.isSafeInteger(n)) return false;
    const digits = text.replace(/^[+-]/, '').split(/[eE]/)[0].replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
    return digits.length <= 15;
}

/**
 * `name=text` (no type is sent), `name:text=…`, `name:number=5`, `name:integer=…`, `name:decimal=…`, `name:bool=true`,
 * `name:date=2026-01-31`, `name:datetime=…`, `name:null`, `name:json=[1,2]`. The third member is the contract's
 * `parameterTypes` entry. A number a double cannot hold exactly (an integer beyond 2^53, a decimal with more than 15
 * significant digits) is never a JSON number: it travels as its text, typed `integer` or `decimal` by its shape.
 */
export function parseParam(spec: string): [string, unknown, WireParameterType?] {
    const match = /^([^=:\s][^=:]*)(?::([A-Za-z]+))?(?:=([\s\S]*))?$/.exec(spec);
    if (!match) throw new OptionsError(`--param "${spec}" must be name=value (or name:type=value).`);
    const [, name, typeName, value] = match;
    const type = (typeName ?? 'text').toLowerCase();
    if (type === 'null') {
        if (value !== undefined) throw new OptionsError(`--param ${name}:null takes no value.`);
        return [name, null, 'null'];
    }
    if (value === undefined) throw new OptionsError(`--param "${spec}" needs a value: ${name}=value.`);
    const typed = (t: WireParameterType): WireParameterType | undefined => (typeName === undefined ? undefined : t);
    switch (type) {
        case 'text':
        case 'string':
            return [name, value, typed('text')];
        case 'number': {
            const text = value.trim();
            if (!NUMBER_LITERAL.test(text)) {
                throw new OptionsError(`--param ${name}:number needs a number, not "${value}".`);
            }
            if (isExactNumber(text)) return [name, new RawJson(text), 'number'];
            return [name, text, INTEGER_LITERAL.test(text) ? 'integer' : 'decimal'];
        }
        case 'integer': {
            const text = value.trim();
            if (!INTEGER_LITERAL.test(text)) throw new OptionsError(`--param ${name}:integer needs a whole number, not "${value}".`);
            return [name, isExactNumber(text) ? new RawJson(text.replace(/^\+/, '')) : text, 'integer'];
        }
        case 'decimal': {
            const text = value.trim();
            if (!DECIMAL_LITERAL.test(text)) throw new OptionsError(`--param ${name}:decimal needs a decimal number, not "${value}".`);
            // Always the typed text: a decimal keeps its scale (1.10)
            return [name, text, 'decimal'];
        }
        case 'date':
        case 'datetime':
            return [name, value.trim(), type];
        case 'bool':
        case 'boolean':
            if (/^(true|yes|1)$/i.test(value)) return [name, true, 'boolean'];
            if (/^(false|no|0)$/i.test(value)) return [name, false, 'boolean'];
            throw new OptionsError(`--param ${name}:bool needs true or false, not "${value}".`);
        case 'json':
            try {
                JSON.parse(value);
            } catch {
                throw new OptionsError(`--param ${name}:json needs valid JSON.`);
            }
            return [name, new RawJson(value.trim()), 'json'];
        default:
            throw new OptionsError(`--param ${name}: unknown type "${typeName}" (text, number, integer, decimal, bool, date, datetime, null or json).`);
    }
}

/** The `parameterTypes` of the typed `--param name:type=value` options; undefined when none carries a type. */
export function readParameterTypes(opts: ParsedOptions): Record<string, WireParameterType> | undefined {
    const out: Record<string, WireParameterType> = {};
    for (const spec of opts.list('param')) {
        const [name, , type] = parseParam(spec);
        if (type) out[name] = type;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The members of a JSON object text, each value as the text it was written with (a {@link RawJson}), so that merging
 * parameters never turns a 64-bit integer into a rounded number. The text must be a JSON object.
 */
export function splitJsonObject(text: string): Record<string, RawJson> {
    const bad = (): never => {
        throw new OptionsError('--params must be a JSON object, for example \'{"id":5}\'.');
    };
    let i = 0;
    const skip = (): void => {
        while (i < text.length && /\s/.test(text[i])) i++;
    };
    /** The end (exclusive) of the string whose opening quote is at `from`. */
    const stringEnd = (from: number): number => {
        let j = from + 1;
        while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
        return j + 1;
    };
    /** The end (exclusive) of the JSON value that starts at `from`: up to a `,` or `}` outside any nesting. */
    const valueEnd = (from: number): number => {
        let depth = 0;
        let j = from;
        while (j < text.length) {
            const c = text[j];
            if (c === '"') {
                j = stringEnd(j);
                continue;
            }
            if (c === '{' || c === '[') depth++;
            else if (c === '}' || c === ']') {
                if (depth === 0) return j;
                depth--;
            } else if (c === ',' && depth === 0) return j;
            j++;
        }
        return j;
    };
    const out: Record<string, RawJson> = {};
    skip();
    if (text[i] !== '{') bad();
    i++;
    skip();
    while (i < text.length && text[i] !== '}') {
        if (text[i] !== '"') bad();
        const keyEnd = stringEnd(i);
        const key = JSON.parse(text.slice(i, keyEnd)) as string;
        i = keyEnd;
        skip();
        if (text[i] !== ':') bad();
        i++;
        skip();
        const end = valueEnd(i);
        out[key] = new RawJson(text.slice(i, end).trim());
        i = end;
        if (text[i] === ',') i++;
        skip();
    }
    return out;
}

/**
 * The query parameters from `--params '<json object>'` and the repeatable `--param`; a `--param` wins over the
 * same name in `--params`. Without `--param` the `--params` text is sent as written. Undefined when none given.
 */
export function readParameters(opts: ParsedOptions): Record<string, unknown> | RawJson | undefined {
    const json = opts.str('params');
    const list = opts.list('param');
    let fromJson: Record<string, unknown> | undefined;
    if (json !== undefined) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(json);
        } catch {
            throw new OptionsError('--params must be a JSON object, for example \'{"id":5}\'.');
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new OptionsError('--params must be a JSON object, for example \'{"id":5}\'.');
        }
        if (list.length === 0) return new RawJson(json.trim());
        // Merged with --param: the members keep the text they were written with (a 64-bit integer keeps its digits)
        fromJson = splitJsonObject(json);
    }
    if (list.length === 0) return undefined;
    const merged: Record<string, unknown> = { ...(fromJson ?? {}) };
    for (const spec of list) {
        const [name, value] = parseParam(spec);
        merged[name] = value;
    }
    return merged;
}
