import { DataExplorerPlan, DataExplorerPlanNode } from '../models/data-explorer-types';
import { sanitize, sanitizeLine } from '../sanitize';

/**
 * A plan as lines of text. A tree is indented two spaces per level, each line
 * `label  detail  (cost=..., rows=...)` with the parts that exist; a text plan is printed as it is.
 * Everything the server sent is stripped of control characters.
 */
export function formatPlan(plan: DataExplorerPlan): string[] {
    if (plan.format === 'text' || !plan.plan) {
        const text = sanitize(plan.text ?? '').replace(/\s+$/, '');
        return text.length > 0 ? text.split('\n') : ['(the server sent an empty plan)'];
    }
    const lines: string[] = [];
    walk(plan.plan, 0, lines);
    return lines;
}

function walk(node: DataExplorerPlanNode, depth: number, lines: string[]): void {
    const parts: string[] = [sanitizeLine(node.label)];
    if (node.detail) parts.push(sanitizeLine(node.detail));
    const stats: string[] = [];
    if (node.cost !== undefined && node.cost !== null) stats.push(`cost=${sanitizeLine(node.cost)}`);
    if (node.rows !== undefined && node.rows !== null) stats.push(`rows=${sanitizeLine(node.rows)}`);
    let line = parts.join('  ');
    if (stats.length > 0) line += `  (${stats.join(', ')})`;
    lines.push('  '.repeat(depth) + line);
    for (const child of node.children ?? []) walk(child, depth + 1, lines);
}
