import { ICliExecutionContext } from '@qodalis/cli-core';
import { SyntaxHighlightEngine, SyntaxHighlighterRegistry, defaultSyntaxTheme } from '../../editor/syntax';
import { SyntaxHighlighterRegistry_TOKEN } from '../../tokens';
import { getAccelerator } from '../../wasm';

const ALIASES: Record<string, string> = { markdown: 'md', yml: 'yaml', htm: 'html' };

/**
 * Highlights code blocks with the editor's highlighters (json, yaml, html,
 * markdown, and any a plugin registers); other languages stay plain.
 */
export function codeHighlighter(context: ICliExecutionContext): (lines: string[], language: string) => string[] | null {
    return (lines, language) => {
        try {
            const registry = context.services?.get<SyntaxHighlighterRegistry>(SyntaxHighlighterRegistry_TOKEN);
            const lang = language.toLowerCase();
            const highlighter = registry?.getByExtension(`.${ALIASES[lang] ?? lang}`);
            if (!highlighter) return null;
            const engine = new SyntaxHighlightEngine(highlighter, defaultSyntaxTheme, getAccelerator());
            return lines.map((line, i) => engine.renderLine(i, line, 100_000));
        } catch {
            return null;
        }
    };
}
