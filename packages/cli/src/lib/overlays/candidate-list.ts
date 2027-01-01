/** The 3.6 listing of candidates: as many padded columns as fit in `cols`, one string per row. */
export function candidateLines(candidates: string[], cols: number): string[] {
    const width = Math.max(...candidates.map((c) => c.length)) + 2;
    const perRow = Math.max(1, Math.floor((cols || 80) / width));
    const lines: string[] = [];
    for (let i = 0; i < candidates.length; i += perRow) {
        lines.push(
            candidates
                .slice(i, i + perRow)
                .map((c) => c.padEnd(width))
                .join(''),
        );
    }
    return lines;
}
