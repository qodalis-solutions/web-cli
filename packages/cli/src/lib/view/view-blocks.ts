import { CliViewCell, CliViewTreeNode, stripAnsi, visibleLength } from '@qodalis/cli-core';
import { capturedLines, cellText, cellView, clean, muted, paintStatus, strong, ViewEnv } from './view-style';
import { truncate, wrapLines } from './view-table';

const pad = (n: number) => ' '.repeat(Math.max(0, n));
const trimEnd = (line: string) => line.replace(/ +$/, '');
const titled = (title: string | undefined, env: ViewEnv): string[] => (title ? ['', strong(title, env)] : []);

/** Muted keys padded to the widest, two spaces, the values; a long value wraps under its own column. */
export function renderKeyValue(
    entries: [string, CliViewCell][] | Record<string, CliViewCell>,
    options: { title?: string } | undefined,
    env: ViewEnv,
): string[] {
    if (env.captured) {
        const lines = (Array.isArray(entries) ? entries : Object.entries(entries)).flatMap(([k, v]) => {
            const [first, ...rest] = capturedLines(v, env);
            return [`${clean(k, env)}: ${first}`, ...rest];
        });
        return [...(options?.title ? [clean(options.title, env)] : []), ...lines];
    }
    const pairs = (Array.isArray(entries) ? entries : Object.entries(entries)).map(([k, v]) => [clean(k, env), v] as [string, CliViewCell]);
    const keyWidth = pairs.reduce((w, [k]) => Math.max(w, visibleLength(k)), 0);
    const room = env.cols - keyWidth - 2;
    // Too little room beside the keys: each value goes under its key
    const under = room < 8;
    const out = titled(options?.title, env);
    for (const [key, value] of pairs) {
        const v = cellView(value, env);
        if (under) {
            out.push(muted(key, env));
            wrapLines(v.text, Math.max(1, env.cols - 2)).forEach((part) => out.push(trimEnd(`  ${v.paint(part)}`)));
            continue;
        }
        wrapLines(v.text, room).forEach((part, i) => {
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
    // A tree line is one line: a line break in a label is a space
    const views = lines.map((l) => cellView(l.label, env)).map((v) => ({ ...v, text: v.text.replace(/\s*\r?\n\s*/g, ' ') }));
    const widths = lines.map((l, i) => visibleLength(l.prefix) + visibleLength(views[i].text));
    // One column for the details, from the lines that have one (a long label without a detail does not push them away)
    const column = Math.max(0, ...lines.map((l, i) => (l.detail ? widths[i] : 0))) + 2;
    const out = env.captured ? (options?.title ? [clean(options.title, env)] : []) : titled(options?.title, env);
    lines.forEach((l, i) => {
        const labelRoom = Math.max(1, env.cols - visibleLength(l.prefix));
        const cut = visibleLength(views[i].text) > labelRoom;
        let line = muted(l.prefix, env) + views[i].paint(cut ? truncate(stripAnsi(views[i].text), labelRoom, 'end') : views[i].text);
        // Details are shortened first; a label is cut only when it is wider than the line
        if (l.detail && !cut) {
            const room = env.cols - column;
            if (room >= 8) line += pad(column - widths[i]) + muted(truncate(clean(l.detail, env), room, 'end'), env);
        }
        out.push(trimEnd(line));
    });
    return out;
}

/** `• ` (muted) or `1. ` numbers right-aligned to the widest; a line break in an item keeps the text under it. */
export function renderList(items: CliViewCell[], options: { ordered?: boolean; title?: string } | undefined, env: ViewEnv): string[] {
    if (env.captured) return [...(options?.title ? [clean(options.title, env)] : []), ...items.flatMap((item) => capturedLines(item, env))];
    const width = String(items.length).length;
    const out = titled(options?.title, env);
    items.forEach((item, i) => {
        const marker = options?.ordered ? `${String(i + 1).padStart(width)}. ` : '• ';
        cellText(item, env)
            .split('\n')
            .forEach((line, k) => out.push((k === 0 ? (options?.ordered ? marker : muted(marker, env)) : pad(marker.length)) + line));
    });
    return out;
}

/** A strong line with a blank line before it. */
export function renderSection(title: string, env: ViewEnv): string[] {
    if (env.captured) return [clean(title, env)];
    return ['', strong(title, env)];
}

/** `✕` in red, the message strong, muted detail lines and a `→` hint line, both indented. */
export function renderError(message: string, options: { detail?: string | string[]; hint?: string } | undefined, env: ViewEnv): string[] {
    const detail = options?.detail === undefined ? [] : Array.isArray(options.detail) ? options.detail : [options.detail];
    return [
        `${paintStatus('error', '✕', env)} ${strong(message, env)}`,
        ...detail.map((d) => `  ${muted(d, env)}`),
        ...(options?.hint ? [`  ${muted('→', env)} ${clean(options.hint, env)}`] : []),
    ];
}

/** A muted `→ text` line. */
export function renderHint(text: string, env: ViewEnv): string[] {
    // Advice for a person: nothing for a program
    if (env.captured) return [];
    return [muted(`→ ${text}`, env)];
}
