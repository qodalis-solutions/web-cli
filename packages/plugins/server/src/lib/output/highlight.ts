import { ICliExecutionContext, ICliSyntaxHighlighterRegistry_TOKEN } from '@qodalis/cli-core';

const ALIASES: Record<string, string> = { markdown: 'md', yml: 'yaml', htm: 'html' };

/**
 * Highlights code blocks with the editor's highlighters (json, yaml, html,
 * markdown, and any a plugin registers); other languages stay plain.
 */
export function codeHighlighter(context: ICliExecutionContext): (lines: string[], language: string) => string[] | null {
    return (lines, language) => {
        try {
            const registry = context.services?.get(ICliSyntaxHighlighterRegistry_TOKEN);
            const lang = language.toLowerCase();
            const engine = registry?.createEngine(`.${ALIASES[lang] ?? lang}`);
            if (!engine) return null;
            return lines.map((line, i) => engine.renderLine(i, line, 100_000));
        } catch {
            return null;
        }
    };
}
