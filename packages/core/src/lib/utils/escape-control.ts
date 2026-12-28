/**
 * Show control characters instead of sending them to the terminal: ESC
 * becomes `␛`, other C0/C1 controls (but tab and newline) become `�`.
 * Carriage returns are dropped. For text from an untrusted source (a
 * server), which must be shown, never interpreted: it cannot move the
 * cursor, change the title or fake a prompt.
 */
export function escapeControl(value: unknown): string {
    const text = value === null || value === undefined ? '' : String(value);
    return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (ch) =>
        ch === '\x1b' ? '␛' : ch === '\r' ? '' : '�',
    );
}
