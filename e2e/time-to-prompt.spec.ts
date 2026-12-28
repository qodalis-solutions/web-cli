import { test, expect } from '@playwright/test';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BOOT_APPS } from './playwright.config';

const RUNS = 5;
/** The run fails when the page-to-prompt median is above max(2 x baseline, baseline + 250 ms). */
const MAX_FACTOR = 2;
const MIN_HEADROOM_MS = 250;

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
}

for (const app of BOOT_APPS) {
    const APP = app.name;
    const KEY = app.key ?? app.name;
    test(`time to prompt of ${APP}`, async ({ browser }) => {
        const baseURL = `http://localhost:${app.port}`;
        const pageToPrompt: number[] = [];
        const engineToPrompt: number[] = [];

        for (let i = 0; i < RUNS; i++) {
            // A new context per run: nothing cached, nothing stored
            const context = await browser.newContext();
            try {
                const page = await context.newPage();
                await page.goto(baseURL);
                await page.waitForFunction(
                    () =>
                        performance.getEntriesByName('qcli:boot:prompt')
                            .length > 0,
                );
                const marks = await page.evaluate(() => ({
                    start: performance.getEntriesByName('qcli:boot:start')[0]
                        .startTime,
                    prompt: performance.getEntriesByName('qcli:boot:prompt')[0]
                        .startTime,
                }));
                // Time origin is the start of the navigation
                pageToPrompt.push(marks.prompt);
                engineToPrompt.push(marks.prompt - marks.start);
            } finally {
                await context.close();
            }
        }

        const pageMedian = median(pageToPrompt);
        const engineMedian = median(engineToPrompt);
        const baseline = JSON.parse(
            readFileSync(path.join(__dirname, 'baseline.json'), 'utf8'),
        )[KEY] as { pageToPromptMs: number; engineToPromptMs: number };
        const limit = Math.max(
            MAX_FACTOR * baseline.pageToPromptMs,
            baseline.pageToPromptMs + MIN_HEADROOM_MS,
        );

        const fmt = (values: number[]) =>
            values.map((v) => v.toFixed(0)).join(', ');
        const report =
            `Time to prompt (${APP}):\n` +
            `  page to prompt:   median ${pageMedian.toFixed(0)} ms (runs: ${fmt(pageToPrompt)}), ` +
            `baseline ${baseline.pageToPromptMs} ms, limit ${limit} ms\n` +
            `  engine to prompt: median ${engineMedian.toFixed(0)} ms (runs: ${fmt(engineToPrompt)}), ` +
            `baseline ${baseline.engineToPromptMs} ms (not gated)`;
        console.log(report);
        if (process.env['GITHUB_STEP_SUMMARY']) {
            appendFileSync(
                process.env['GITHUB_STEP_SUMMARY'],
                `### Time to prompt\n\n| ${APP} | median | baseline | limit |\n|---|---|---|---|\n` +
                    `| page to prompt | ${pageMedian.toFixed(0)} ms | ${baseline.pageToPromptMs} ms | ${limit} ms |\n` +
                    `| engine to prompt (not gated) | ${engineMedian.toFixed(0)} ms | ${baseline.engineToPromptMs} ms | - |\n`,
            );
        }

        expect(pageMedian, report).toBeLessThanOrEqual(limit);
    });
}
