const LINE_SEPARATORS = new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');

/** A single-quoted TypeScript string literal for any text (quotes, backslashes, line breaks, `${` are all safe). */
export function tsString(value: string): string {
    const escaped = value
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(LINE_SEPARATORS, (char) => '\\u' + char.charCodeAt(0).toString(16));
    return `'${escaped}'`;
}

/** Text for a line of Markdown: one line, with the characters Markdown would act on escaped. */
export function mdText(value: string): string {
    return value.replace(/\s+/g, ' ').trim().replace(/[\\`*_{}[\]<>#|~&]/g, '\\$&');
}
