/**
 * Sizes quoted in the docs, gzipped, in KB. One place to update: the engine is under its budget (size-budget.json;
 * raised to 80000 B for the UI refresh of #272; `node tools/check-size.mjs` prints the bytes: 77040 on 2026-12-28, measured
 * again at release). The same numbers are written by hand
 * in the first paragraph of the `## v3.0.0` section of CHANGELOG.md: change both.
 */
export const SIZES = {
    /** `@qodalis/cli` with cli-core, everything it exports, xterm and rxjs left out (2.16.0) */
    engine2xGzipKb: '187',
    /** The same measurement on the 3.0 engine today */
    engineGzipKb: '77.0',
    /** The same, in KiB (the unit of the budget) */
    engineGzipKib: '75.2',
    /** The budget, KiB (size-budget.json: 80000 bytes) */
    budgetKib: '78',
};
