const WORD_START = ' -_/.:';

/** null when the characters of `query` do not appear in `text` in order (case-insensitive). Higher is better. */
export function fuzzyScore(query: string, text: string): number | null {
    const q = query.toLowerCase();
    const t = text.toLowerCase();
    let score = 0;
    let from = 0;
    let last = -2;
    for (const ch of q) {
        const at = t.indexOf(ch, from);
        if (at < 0) {
            return null;
        }
        score += 1;
        if (at === 0) {
            score += 8;
        } else if (WORD_START.includes(t[at - 1])) {
            score += 5;
        }
        if (at === last + 1) {
            score += 3;
        }
        last = at;
        from = at + 1;
    }
    return score - Math.floor(t.length / 8);
}

/** The items that match, best first; ties keep the input order. An empty query returns the items unchanged. At most `limit` (default 200). */
export function fuzzyFilter<T>(
    query: string,
    items: readonly T[],
    text: (item: T) => string,
    limit = 200,
): T[] {
    if (!query) {
        return items.slice(0, limit);
    }
    const scored: { item: T; score: number; at: number }[] = [];
    items.forEach((item, at) => {
        const score = fuzzyScore(query, text(item));
        if (score !== null) {
            scored.push({ item, score, at });
        }
    });
    scored.sort((a, b) => b.score - a.score || a.at - b.at);
    return scored.slice(0, limit).map((s) => s.item);
}
