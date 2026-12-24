/** Exit codes: 0 ok, 1 failure, 2 usage error. */
export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export interface QdErrorOptions {
    /** What to run or fix next; `{prog}` is replaced by the program name. Printed on a second line. */
    hint?: string;
    /** Defaults to 2 for EUSAGE and 1 for every other code. */
    exitCode?: number;
    /** The store's `code` when the error came from a store answer (`claim_code_missing`, ...). */
    storeCode?: string;
}

/** Every failure a command reports: a code from `errorCodes`, a message and a hint. */
export class QdError extends Error {
    readonly code: string;
    readonly hint?: string;
    readonly exitCode: number;
    readonly storeCode?: string;

    constructor(code: string, message: string, options: QdErrorOptions = {}) {
        super(message);
        this.name = 'QdError';
        this.code = code;
        this.hint = options.hint;
        this.exitCode = options.exitCode ?? (code === 'EUSAGE' ? EXIT_USAGE : EXIT_FAILURE);
        this.storeCode = options.storeCode;
    }
}

/** Levenshtein distance, for "Did you mean". */
export function distance(a: string, b: string): number {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let prev = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = tmp;
        }
    }
    return row[b.length];
}

/** The closest candidate to `input`, or undefined when none is close enough. */
export function closest(input: string, candidates: string[]): string | undefined {
    let best: string | undefined;
    let bestDistance = Infinity;
    for (const candidate of candidates) {
        const d = distance(input.toLowerCase(), candidate.toLowerCase());
        if (d < bestDistance) {
            best = candidate;
            bestDistance = d;
        }
    }
    if (best === undefined) return undefined;
    const prefix = input.length >= 3 && best.startsWith(input.toLowerCase());
    return prefix || bestDistance <= Math.max(2, Math.floor(input.length / 3)) ? best : undefined;
}
