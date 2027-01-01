import { CliViewCell, CliViewTreeNode, visibleLength } from '@qodalis/cli-core';
import { cellText, cellView, muted, paintStatus, strong, ViewEnv } from './view-style';
import { truncate, wrapCell } from './view-table';

const pad = (n: number) => ' '.repeat(Math.max(0, n));
const trimEnd = (line: string) => line.replace(/ +$/, '');
const titled = (title: string | undefined, env: ViewEnv): string[] => (title ? ['', strong(title, env)] : []);

/** Muted keys padded to the widest, two spaces, the values; a long value wraps under its own column. */
export function renderKeyValue(
    entries: [string, CliViewCell][] | Record<string, CliViewCell>,
    options: { title?: string } | undefined,
    env: ViewEnv,
): string[] {
    const pairs = Array.isArray(entries) ? entries : Object.entries(entries);
    const keyWidth = pairs.reduce((w, [k]) => Math.max(w, visibleLength(k)), 0);
    const room = Math.max(1, env.cols - keyWidth - 2);
    const out = titled(options?.title, env);
    for (const [key, value] of pairs) {
        const v = cellView(value, env);
        wrapCell(v.text, room).forEach((part, i) => {
            const head = i === 0 ? muted(key, env) + pad(keyWidth - visibleLength(key)) : pad(keyWidth);
            out.push(trimEnd(`${head}  ${v.paint(part)}`));
        });
    }
    return out;
}

interface TreeLine {
    prefix: string;
    label: CliViewCell;
    detail?: string;
}

function flatten(nodes: CliViewTreeNode[], indent: string, top: boolean, out: TreeLine[]): void {
    nodes.forEach((node, i) => {
        const last = i === nodes.length - 1;
        out.push({ prefix: top ? '' : indent + (last ? '└─ ' : '├─ '), label: node.label, detail: node.detail });
        if (node.children) flatten(node.children, top ? '' : indent + (last ? '   ' : '│  '), false, out);
    });
}

/** Connectors in muted, details (muted) in one column; a detail is cut to the width, or left out when it has no room. */
export function renderTree(nodes: CliViewTreeNode[], options: { title?: string } | undefined, env: ViewEnv): string[] {
    const lines: TreeLine[] = [];
    flatten(nodes, '', true, lines);
    const views = lines.map((l) => cellView(l.label, env));
    const widths = lines.map((l, i) => visibleLength(l.prefix) + visibleLength(views[i].text));
    const column = Math.max(0, ...widths) + 2;
    const out = titled(options?.title, env);
    lines.forEach((l, i) => {
        let line = muted(l.prefix, env) + views[i].paint(views[i].text);
        if (l.detail) {
            const room = env.cols - column;
            if (room >= 8) line += pad(column - widths[i]) + muted(truncate(l.detail, room, 'end'), env);
        }
        out.push(trimEnd(line));
    });
    return out;
}

/** `• ` (muted) or `1. ` numbers right-aligned to the widest. */
export function renderList(items: CliViewCell[], options: { ordered?: boolean; title?: string } | undefined, env: ViewEnv): string[] {
    const width = String(items.length).length;
    return [
        ...titled(options?.title, env),
        ...items.map((item, i) => `${options?.ordered ? `${String(i + 1).padStart(width)}. ` : muted('• ', env)}${cellText(item, env)}`),
    ];
}

/** A strong line with a blank line before it. */
export function renderSection(title: string, env: ViewEnv): string[] {
    return ['', strong(title, env)];
}

/** `✕` in red, the message strong, muted detail lines and a `→` hint line, both indented. */
export function renderError(message: string, options: { detail?: string | string[]; hint?: string } | undefined, env: ViewEnv): string[] {
    const detail = options?.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
    return [
        `${paintStatus('error', '✕', env)} ${strong(message, env)}`,
        ...detail.map((d) => `  ${muted(d, env)}`),
        ...(options?.hint ? [`  ${muted('→', env)} ${options.hint}`] : []),
    ];
}

/** A muted `→ text` line. */
export function renderHint(text: string, env: ViewEnv): string[] {
    return [muted(`→ ${text}`, env)];
}
