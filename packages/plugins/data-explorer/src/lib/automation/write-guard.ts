/**
 * A conservative classifier: is a query text clearly a read? It protects the person on a server that does not preview
 * writes (one older than the confirmation contract, which ignores `confirmWrites` and would run a DELETE at once).
 * It is deliberately small and strict: anything that is not clearly a read for the source's language counts as a
 * write, so the worst a wrong answer does is ask for `--yes` when none was needed. It is never used to let a write
 * through on a server that does confirm: that server decides.
 *
 * Known limit: a read statement that calls a function with side effects (`SELECT nextval('s')`) is classified as a
 * read; only a server can know that.
 */
export type QueryKind = 'read' | 'write';

/** SQL: comments removed and string literals emptied, so keywords and `;` are only seen outside text. */
export function stripSql(text: string): string | undefined {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        const next = text[i + 1];
        if (c === '-' && next === '-') {
            while (i < text.length && text[i] !== '\n') i++;
            out += ' ';
        } else if (c === '/' && next === '*') {
            const end = text.indexOf('*/', i + 2);
            if (end < 0) return undefined;
            // MySQL runs `/*! ... */` as code, and a `/*+ ... */` hint that holds a statement is not a hint
            if (next === undefined || text[i + 2] === '!') return undefined;
            if (text[i + 2] === '+' && (/;/.test(text.slice(i, end)) || SQL_WRITE_WORDS.test(text.slice(i, end)))) return undefined;
            i = end + 1;
            out += ' ';
        } else if (c === "'" || c === '"' || c === '`') {
            // A quoted text or identifier (a doubled quote is an escaped one)
            let j = i + 1;
            for (;;) {
                if (j >= text.length) return undefined;
                // MySQL ends the string differently after a backslash than other SQL does: undecided
                if (text[j] === '\\' && (text[j + 1] === "'" || text[j + 1] === '"' || text[j + 1] === '`')) return undefined;
                if (text[j] === c) {
                    if (text[j + 1] === c) j += 2;
                    else break;
                } else j++;
            }
            out += c === "'" ? "''" : '_';
            i = j;
        } else if (c === '[') {
            // A bracketed identifier (SQL Server)
            const end = text.indexOf(']', i + 1);
            out += end < 0 ? c : '_';
            if (end >= 0) i = end;
        } else {
            out += c;
        }
    }
    return out;
}

const SQL_WRITE_WORDS = /\b(insert|update|delete|merge|into|create|drop|alter|truncate|replace|call|exec|execute|grant|revoke|vacuum|copy|lock|set|use|begin|commit|rollback)\b/i;

function sqlStatementKind(statement: string): QueryKind {
    const text = statement.trim();
    if (text === '') return 'read';
    const first = /^\(*\s*([a-z]+)/i.exec(text)?.[1]?.toLowerCase();
    switch (first) {
        case 'show':
        case 'describe':
        case 'desc':
        case 'values':
            return 'read';
        case 'select':
            // INTO creates a table (SQL Server, PostgreSQL), FOR UPDATE/SHARE takes locks
            return /\binto\b/i.test(text) || /\bfor\s+(no\s+key\s+)?(update|share|key\s+share)\b/i.test(text) ? 'write' : 'read';
        case 'explain':
            // EXPLAIN ANALYZE runs the statement
            return /\banaly[sz]e\b/i.test(text) || SQL_WRITE_WORDS.test(text.replace(/^explain/i, '')) ? 'write' : 'read';
        case 'with':
            return /\bselect\b/i.test(text) && !SQL_WRITE_WORDS.test(text) ? 'read' : 'write';
        default:
            return 'write';
    }
}

/** A SQL text with nothing to run (empty, or only comments and semicolons): it is not sent at all. */
export function isBlankSql(text: string): boolean {
    const clean = stripSql(text);
    return clean !== undefined && clean.replace(/[;\s]/g, '') === '';
}

function classifySql(text: string): QueryKind {
    const clean = stripSql(text);
    if (clean === undefined) return 'write';
    return clean.split(';').every((s) => sqlStatementKind(s) === 'read') ? 'read' : 'write';
}

/** Keys that make a MongoDB command or pipeline a write. */
const MONGO_WRITE_KEYS = new Set(
    [
        'insert', 'insertone', 'insertmany', 'update', 'updateone', 'updatemany', 'delete', 'deleteone', 'deletemany',
        'remove', 'drop', 'dropdatabase', 'dropindexes', 'dropindex', 'createindexes', 'createindex', 'create',
        'renamecollection', 'findandmodify', 'findoneandupdate', 'findoneanddelete', 'findoneandreplace', 'replaceone',
        'bulkwrite', 'collmod', '$out', '$merge', '$function', '$accumulator',
    ].map((k) => k.toLowerCase()),
);

function hasWriteKey(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(hasWriteKey);
    if (value && typeof value === 'object') {
        return Object.entries(value as Record<string, unknown>).some(([k, v]) => MONGO_WRITE_KEYS.has(k.toLowerCase()) || hasWriteKey(v));
    }
    return false;
}

function classifyJson(text: string): QueryKind {
    try {
        const parsed: unknown = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object') return 'write';
        return hasWriteKey(parsed) ? 'write' : 'read';
    } catch {
        return 'write';
    }
}

const SHELL_READ_METHODS = new Set(['find', 'findone', 'aggregate', 'count', 'countdocuments', 'estimateddocumentcount', 'distinct']);
const SHELL_CURSOR_MODIFIERS = new Set(['sort', 'limit', 'skip', 'project']);

/** The index after the `)` that closes the `(` at `open`, skipping strings; -1 when it does not close. */
function closingParen(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') {
            for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
        } else if (c === '(') depth++;
        else if (c === ')' && --depth === 0) return i + 1;
    }
    return -1;
}

/** Exactly one `db.<collection>.<read>(...)` chain with cursor modifiers: anything else (a second statement, a callback) is a write. */
function classifyShell(text: string): QueryKind {
    const head = /^\s*db\s*\.\s*[\w$]+\s*\.\s*(\w+)\s*\(/.exec(text);
    if (!head || !SHELL_READ_METHODS.has(head[1].toLowerCase())) return 'write';
    let at = head[0].length - 1;
    for (;;) {
        const end = closingParen(text, at);
        if (end < 0) return 'write';
        const args = text.slice(at, end);
        if (/=>|\bfunction\b|\$(out|merge|function|accumulator|where)\b/.test(args)) return 'write';
        const rest = text.slice(end);
        if (/^\s*;?\s*$/.test(rest)) return 'read';
        const next = /^\s*\.\s*(\w+)\s*\(/.exec(rest);
        if (!next || !SHELL_CURSOR_MODIFIERS.has(next[1].toLowerCase())) return 'write';
        at = end + next[0].length - 1;
    }
}

const REDIS_READ = new Set(
    [
        'GET', 'MGET', 'GETRANGE', 'STRLEN', 'EXISTS', 'TYPE', 'TTL', 'PTTL', 'KEYS', 'SCAN', 'DBSIZE', 'RANDOMKEY',
        'HGET', 'HMGET', 'HGETALL', 'HKEYS', 'HVALS', 'HLEN', 'HEXISTS', 'HSCAN', 'HSTRLEN',
        'LRANGE', 'LLEN', 'LINDEX', 'SMEMBERS', 'SCARD', 'SISMEMBER', 'SRANDMEMBER', 'SSCAN',
        'ZRANGE', 'ZREVRANGE', 'ZCARD', 'ZSCORE', 'ZRANK', 'ZREVRANK', 'ZCOUNT', 'ZRANGEBYSCORE', 'ZSCAN',
        'XLEN', 'XRANGE', 'XREVRANGE', 'INFO', 'PING',
    ],
);

function classifyRedis(text: string): QueryKind {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
    return lines.every((line) => REDIS_READ.has(line.split(/\s+/)[0].toUpperCase())) ? 'read' : 'write';
}

const ES_READ_PATH = /\/(_search|_count|_msearch|_mapping|_mappings|_settings|_validate\/query|_explain|_field_caps|_cat\/[\w/]+)(\?.*)?$/i;

function classifyElasticsearch(text: string): QueryKind {
    const trimmed = text.trim();
    const request = /^(GET|HEAD|POST|PUT|DELETE|PATCH)\s+(\S+)/i.exec(trimmed);
    if (!request) return classifyJson(trimmed);
    const method = request[1].toUpperCase();
    if (method === 'GET' || method === 'HEAD') return 'read';
    if (method !== 'POST' || !ES_READ_PATH.test(request[2])) return 'write';
    const body = trimmed.slice(request[0].length).trim();
    return body === '' ? 'read' : classifyJson(body);
}

function classifyGraphql(text: string): QueryKind {
    const clean = text.replace(/#[^\n]*/g, ' ').trim();
    if (/\b(mutation|subscription)\b/i.test(clean)) return 'write';
    return /^(query\b|\{)/i.test(clean) ? 'read' : 'write';
}

/**
 * Whether `text`, a query in `language`, is clearly a read. Anything else (including text that cannot be read, or a
 * language this does not know) is a write.
 */
export function classifyQuery(text: string, language: string | undefined): QueryKind {
    switch ((language ?? '').toLowerCase()) {
        case 'sql':
            return classifySql(text);
        case 'json':
            return classifyJson(text);
        case 'shell':
            return classifyShell(text);
        case 'redis':
            return classifyRedis(text);
        case 'elasticsearch':
            return classifyElasticsearch(text);
        case 'graphql':
            return classifyGraphql(text);
        default:
            return 'write';
    }
}
