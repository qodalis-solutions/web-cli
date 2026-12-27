import { stripControlChars } from '@qodalis/cli-core';

/**
 * The one function every text from the server goes through before it reaches the terminal (titles, names, comments, statuses, project names,
 * error messages, refs, dates): escape sequences (CSI, OSC, string sequences) and every control character, carriage return and backspace
 * included, are removed, so a server cannot move the cursor, clear the screen, retitle the terminal or fake output.
 */
export const clean = (text: unknown): string => stripControlChars(text);

/** Text of several lines (a description): each line cleaned, the line breaks kept. */
export const cleanLines = (text: unknown): string[] => String(text ?? '').split(/\r?\n/).map(clean);
