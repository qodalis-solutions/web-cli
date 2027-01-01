import { IInputMode } from '../lib/input/input-mode';

/** A key as a browser reports it, and the data xterm 6 emits for it. */
interface KeyDef {
    key: string;
    code: string;
    /** The data xterm emits for the plain key; with Shift it may differ (`shift`). */
    data: string;
    shift?: string;
    ctrl?: string;
    alt?: string;
}

const arrow = (letter: string, name: string): KeyDef => ({
    key: name,
    code: name,
    data: `\x1b[${letter}`,
    shift: `\x1b[1;2${letter}`,
    ctrl: `\x1b[1;5${letter}`,
    alt: `\x1b[1;3${letter}`,
});

const KEYS: Record<string, KeyDef> = {
    Enter: { key: 'Enter', code: 'Enter', data: '\r', alt: '\x1b\r' },
    Tab: { key: 'Tab', code: 'Tab', data: '\t', shift: '\x1b[Z' },
    Escape: { key: 'Escape', code: 'Escape', data: '\x1b' },
    Backspace: { key: 'Backspace', code: 'Backspace', data: '\x7f' },
    Space: { key: ' ', code: 'Space', data: ' ' },
    ArrowUp: arrow('A', 'ArrowUp'),
    ArrowDown: arrow('B', 'ArrowDown'),
    ArrowRight: arrow('C', 'ArrowRight'),
    ArrowLeft: arrow('D', 'ArrowLeft'),
    Home: { ...arrow('H', 'Home') },
    End: { ...arrow('F', 'End') },
    PageUp: { key: 'PageUp', code: 'PageUp', data: '\x1b[5~', shift: '\x1b[5;2~' },
    PageDown: { key: 'PageDown', code: 'PageDown', data: '\x1b[6~', shift: '\x1b[6;2~' },
    Delete: { key: 'Delete', code: 'Delete', data: '\x1b[3~' },
};

export interface KeyChord {
    /** `Enter`, `Tab`, `ArrowUp`, `PageDown`, ... or a single character (`a`, `J`). */
    key: string;
    shift?: boolean;
    ctrl?: boolean;
    alt?: boolean;
}

/** What xterm 6 emits on keydown for the chord (`null`: nothing). */
function dataFor(chord: KeyChord, def: KeyDef | undefined): string | null {
    if (def) {
        if (chord.ctrl && def.key === 'Enter') return '\r';
        if (chord.alt && def.alt) return def.alt;
        if (chord.shift && def.shift) return def.shift;
        if (chord.ctrl && def.ctrl) return def.ctrl;
        return def.data;
    }
    const ch = chord.key;
    if (chord.ctrl && /^[a-z]$/i.test(ch)) return String.fromCharCode(ch.toLowerCase().charCodeAt(0) - 96);
    if (chord.alt) return '\x1b' + ch;
    return ch;
}

/**
 * Presses a key the way the real terminal does: a `keydown` goes to the mode's
 * `handleKeyEvent` first. When it returns `false` xterm emits nothing for the
 * keydown; otherwise the data xterm emits reaches `handleInput`. A browser
 * also fires `keypress` for Enter when the keydown was not cancelled; xterm
 * turns it into `\r` unless Ctrl/Alt/Meta is held. Only keydown reaches the
 * mode's key handler (the engine drops other event types).
 * Returns what `handleKeyEvent` returned.
 */
export async function pressKey(mode: IInputMode, chord: KeyChord | string): Promise<boolean> {
    const c: KeyChord = typeof chord === 'string' ? { key: chord } : chord;
    const def = KEYS[c.key];
    const upper = c.key.length === 1 ? c.key.toUpperCase() : '';
    const event = new KeyboardEvent('keydown', {
        key: def ? def.key : c.key,
        code: def ? def.code : /^[a-z]$/i.test(c.key) ? `Key${upper}` : '',
        shiftKey: !!c.shift,
        ctrlKey: !!c.ctrl,
        altKey: !!c.alt,
        cancelable: true,
    });
    const passed = mode.handleKeyEvent(event);
    if (passed) {
        const data = dataFor(c, def);
        if (data) await mode.handleInput(data);
    } else if (c.key === 'Enter' && !event.defaultPrevented && !c.ctrl && !c.alt) {
        await mode.handleInput('\r');
    }
    return passed;
}
