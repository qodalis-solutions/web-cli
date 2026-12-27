/**
 * A piece of JSON that must reach the server exactly as written: a number beyond 2^53 or with many digits
 * would not survive `JSON.parse` and `JSON.stringify`, so the text is spliced into the request body as it is.
 */
export class RawJson {
    constructor(readonly text: string) {}
}

/** `JSON.stringify` that writes every {@link RawJson} in the value as its own text. */
export function serializeBody(value: unknown): string {
    const nonce = `__raw_${Math.random().toString(36).slice(2)}_`;
    const raws: string[] = [];
    const text = JSON.stringify(value, (_key, v) => {
        if (v instanceof RawJson) {
            raws.push(v.text);
            return `${nonce}${raws.length - 1}`;
        }
        return v;
    });
    if (raws.length === 0) return text;
    return text.replace(new RegExp(`"${nonce}(\\d+)"`, 'g'), (_m, i) => raws[Number(i)]);
}
