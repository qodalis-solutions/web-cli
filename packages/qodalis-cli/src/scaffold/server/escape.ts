import { tsString, mdText } from '../templates/escape';

export { tsString, mdText };

/** One line: every run of whitespace, control characters and Unicode line breaks becomes a single space. */
export function oneLine(value: string): string {
    return value.replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
}

const escapeChar = (char: string): string => {
    const code = char.charCodeAt(0);
    return code > 0xffff ? char : '\\u' + code.toString(16).padStart(4, '0');
};

/** A double-quoted Python string literal for any text. */
export function pyString(value: string): string {
    const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, escapeChar);
    return `"${escaped}"`;
}

/** A TOML basic string (double-quoted) for any text. */
export function tomlString(value: string): string {
    const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f]/g, escapeChar);
    return `"${escaped}"`;
}

/** A regular (non-verbatim, non-interpolated) C# string literal for any text. */
export function csString(value: string): string {
    const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
    return `"${escaped}"`;
}

/** Text for an XML element or attribute: control characters dropped, `& < > " '` escaped. */
export function xmlText(value: string): string {
    return oneLine(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}
