import { stripSql } from './automation/write-guard';

/** Words after BEGIN that make it a transaction, not a block. */
const TRANSACTION_WORDS = /^(tran|transaction|work|deferred|immediate|exclusive|isolation|read)$/i;
/** Words after END that close something else than a BEGIN or CASE block. */
const OTHER_END_WORDS = /^(if|loop|while|repeat|for)$/i;

/**
 * Whether a SQL text is a whole statement: outside comments and strings it ends with `;`, and no `BEGIN` or `CASE`
 * block is still open (so a procedure is not run at the `;` of its first inner statement). Text that is cut inside a
 * string or a block comment is not complete.
 */
export function isSqlComplete(query: string): boolean {
    const stripped = stripSql(query);
    if (stripped === undefined) return false;
    const text = stripped.trim();
    if (!text.endsWith(';')) return false;
    const words = text.toLowerCase().match(/[a-z_]+|;/g) ?? [];
    let depth = 0;
    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (word === 'case') {
            depth++;
        } else if (word === 'begin') {
            const next = words[i + 1];
            if (next !== undefined && next !== ';' && !TRANSACTION_WORDS.test(next)) depth++;
        } else if (word === 'end') {
            const next = words[i + 1];
            if (next === undefined || !OTHER_END_WORDS.test(next)) depth = Math.max(0, depth - 1);
        }
    }
    return depth === 0;
}
