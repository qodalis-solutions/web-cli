/**
 * Sizes quoted in the docs, gzipped, in KB. One place to update: the engine is under its budget (size-budget.json;
 * raised to 80000 B for the UI refresh of #272; `node tools/check-size.mjs` prints the bytes: 79930 on 2027-01-01, measured
 * again at release). The first paragraph of the `## v3.0.0` section of CHANGELOG.md quotes the 3.0 numbers (77.0 KB, 75.2 KiB)
 * by hand: it describes 3.0 and stays as it is.
 */
export const SIZES = {
    /** `@qodalis/cli` with cli-core, everything it exports, xterm and rxjs left out (2.16.0) */
    engine2xGzipKb: '187',
    /** The same measurement on the 3.0 engine today */
    engineGzipKb: '79.9',
    /** The same, in KiB (the unit of the budget) */
    engineGzipKib: '78.1',
    /** The budget, KiB (size-budget.json: 80000 bytes) */
    budgetKib: '78',
};
