import { DataExplorerRelation, DataExplorerRelationField, DataExplorerRelationObject, DataExplorerRelationsResult } from '../models/data-explorer-types';
import { sanitizeLine } from '../sanitize';

/** A line break or control character cannot be part of a name in a diagram text. */
function clean(value: unknown): string {
    return sanitizeLine(value).replace(/[\r\n]+/g, ' ');
}

const KEY_MARKS: Record<string, string> = { primary: 'PK', foreign: 'FK', unique: 'UK' };

/** The fields a diagram shows for an object: the keys, and the fields a relation uses. */
function shownFields(object: DataExplorerRelationObject, relations: DataExplorerRelation[]): DataExplorerRelationField[] {
    const used = new Set<string>();
    for (const r of relations) {
        if (r.from.object === object.name) r.from.fields.forEach((f) => used.add(f));
        if (r.to.object === object.name) r.to.fields.forEach((f) => used.add(f));
    }
    return (object.fields ?? []).filter((f) => f.key !== undefined || used.has(f.name));
}

// ── Mermaid ─────────────────────────────────────────────────────────

/** An entity name: bare when Mermaid accepts it, else in double quotes (`"` becomes `#quot;`). */
export function mermaidName(name: string): string {
    const text = clean(name);
    return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(text) ? text : `"${text.replace(/"/g, '#quot;')}"`;
}

/** An attribute type or name: Mermaid allows letters, digits, `_`, `-`, parentheses and brackets, and no spaces. */
function mermaidWord(value: string, fallback: string): string {
    let text = clean(value).replace(/[^A-Za-z0-9_\-()[\]]/g, '_');
    if (text === '') return fallback;
    if (!/^[A-Za-z_]/.test(text)) text = `_${text}`;
    return text;
}

function mermaidLabel(relation: DataExplorerRelation): string {
    const text = `${relation.from.fields.map(clean).join(', ')} -> ${relation.to.fields.map(clean).join(', ')}`;
    return `"${text.replace(/"/g, '#quot;')}"`;
}

/** A Mermaid `erDiagram` of the objects (key fields and the fields relations use) and their relations. */
export function toMermaid(result: Pick<DataExplorerRelationsResult, 'objects' | 'relations' | 'truncated' | 'total'>): string {
    const lines: string[] = ['erDiagram'];
    const objects = result.objects ?? [];
    const relations = result.relations ?? [];
    if (result.truncated) {
        lines.push(`    %% first ${objects.length}${result.total !== undefined ? ` of ${result.total}` : ''} objects`);
    }
    const byName = new Map(objects.map((o) => [o.name, o]));
    for (const object of objects) {
        const fields = shownFields(object, relations);
        if (fields.length === 0) {
            lines.push(`    ${mermaidName(object.name)}`);
            continue;
        }
        lines.push(`    ${mermaidName(object.name)} {`);
        for (const f of fields) {
            const mark = f.key ? (KEY_MARKS[f.key] ?? '') : '';
            lines.push(`        ${mermaidWord(f.type, 'unknown')} ${mermaidWord(f.name, 'field')}${mark ? ` ${mark}` : ''}`);
        }
        lines.push('    }');
    }
    for (const r of relations) {
        // Many on the foreign key side; the other side is one, or zero-or-one when the key may be empty
        const from = byName.get(r.from.object);
        const optional = r.from.fields.some((name) => from?.fields.find((f) => f.name === name)?.nullable === true);
        lines.push(`    ${mermaidName(r.from.object)} }o--${optional ? 'o|' : '||'} ${mermaidName(r.to.object)} : ${mermaidLabel(r)}`);
    }
    return lines.join('\n');
}

// ── Graphviz DOT ────────────────────────────────────────────────────

/** A DOT string in double quotes: backslashes and quotes escaped. */
export function dotQuote(value: string): string {
    return `"${clean(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** A Graphviz DOT graph of the objects (key fields and the fields relations use) and their relations. */
export function toDot(result: Pick<DataExplorerRelationsResult, 'objects' | 'relations' | 'truncated' | 'total'>): string {
    const lines: string[] = [];
    const objects = result.objects ?? [];
    const relations = result.relations ?? [];
    if (result.truncated) {
        lines.push(`// first ${objects.length}${result.total !== undefined ? ` of ${result.total}` : ''} objects`);
    }
    lines.push('digraph relations {', '    rankdir=LR;', '    node [shape=box];');
    for (const object of objects) {
        const rows = shownFields(object, relations).map((f) => {
            const mark = f.key ? ` (${KEY_MARKS[f.key] ?? f.key})` : '';
            return `${clean(f.name)}${mark}`;
        });
        // `\l` ends a line left-aligned; the label text is escaped like any DOT string
        const body = [clean(object.name), ...rows].map((l) => l.replace(/\\/g, '\\\\').replace(/"/g, '\\"')).join('\\l') + '\\l';
        lines.push(`    ${dotQuote(object.name)} [label="${body}"];`);
    }
    for (const r of relations) {
        const label = `${r.from.fields.map(clean).join(', ')} -> ${r.to.fields.map(clean).join(', ')}`;
        lines.push(`    ${dotQuote(r.from.object)} -> ${dotQuote(r.to.object)} [label=${dotQuote(label)}];`);
    }
    lines.push('}');
    return lines.join('\n');
}
