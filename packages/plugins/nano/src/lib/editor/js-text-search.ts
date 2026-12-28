import { ICliWasmAccelerator } from '@qodalis/cli-core';

/** The two routines the editor needs from the accelerator. */
export type NanoTextSearch = Pick<ICliWasmAccelerator, 'textSearch' | 'textReplaceAll'>;

/**
 * JavaScript search and replace, used when the CLI offers no accelerator service
 * (same results as the engine's JavaScript fallback).
 */
export const jsTextSearch: NanoTextSearch = {
    textSearch(text, needle, startRow, startCol, caseSensitive, wrap) {
        if (!needle) return [-1, -1];

        const lines = text.split('\n');
        const search = caseSensitive ? needle : needle.toLowerCase();

        for (let row = startRow; row < lines.length; row++) {
            const line = caseSensitive ? lines[row] : lines[row].toLowerCase();
            const col = row === startRow ? startCol + 1 : 0;
            const idx = line.indexOf(search, col);
            if (idx !== -1) {
                return [row, idx];
            }
        }

        if (!wrap) return [-1, -1];

        for (let row = 0; row <= startRow; row++) {
            const line = caseSensitive ? lines[row] : lines[row].toLowerCase();
            const endCol = row === startRow ? startCol : line.length;
            const idx = line.indexOf(search);
            if (idx !== -1 && idx < endCol) {
                return [row, idx];
            }
        }

        return [-1, -1];
    },

    textReplaceAll(text, needle, replacement, caseSensitive) {
        if (!needle) return { count: 0, text };

        const lines = text.split('\n');
        let count = 0;

        for (let row = 0; row < lines.length; row++) {
            const line = lines[row];
            let newLine = '';
            let searchFrom = 0;

            while (searchFrom <= line.length) {
                const haystack = caseSensitive ? line : line.toLowerCase();
                const search = caseSensitive ? needle : needle.toLowerCase();
                const idx = haystack.indexOf(search, searchFrom);
                if (idx === -1) {
                    newLine += line.slice(searchFrom);
                    break;
                }
                newLine += line.slice(searchFrom, idx) + replacement;
                searchFrom = idx + needle.length;
                count++;
            }

            if (lines[row] !== newLine) {
                lines[row] = newLine;
            }
        }

        return { count, text: lines.join('\n') };
    },
};
