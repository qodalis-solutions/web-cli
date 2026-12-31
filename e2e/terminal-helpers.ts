import { expect, type Page, type TestInfo } from '@playwright/test';
import path from 'node:path';

/** Folder for screenshots: E2E_SCREENSHOTS, else e2e/output/screens (git-ignored). */
export const SCREENS = process.env['E2E_SCREENSHOTS'] ?? path.resolve(__dirname, 'output/screens');

export const screenshot = (page: Page, name: string) => page.screenshot({ path: path.join(SCREENS, `${name}.png`) });

type Seen = { __seen: Set<string> };

/** Init script: collects every distinct row xterm renders (trailing blanks trimmed), so output that scrolled away stays readable. */
export const OBSERVER = `
(() => {
  window.__seen = new Set();
  const grab = () => { document.querySelectorAll('.xterm-rows > div').forEach((r) => { const t = r.innerText.replace(/\\s+$/, ''); if (t) window.__seen.add(t); }); };
  new MutationObserver(grab).observe(document, { childList: true, subtree: true, characterData: true });
})();`;

/** The text of the rows now on screen. */
export const screen = (page: Page): Promise<string> =>
    page.evaluate(() => (document.querySelector('.xterm-rows') as HTMLElement | null)?.innerText ?? '');

const rows = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as unknown as Seen).__seen]);

/** The last row of the screen, trimmed: the prompt line when the terminal is idle. */
export const lastRow = async (page: Page): Promise<string> => (await screen(page)).trimEnd().split('\n').pop() ?? '';

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Rows rendered after the last prompt row that ends with `$ <command>` or `❯ <command>` (any prompt: `~ ❯`, `anonymous:/$` of the legacy look, ...). */
export async function outputOf(page: Page, command: string): Promise<string> {
    const all = await rows(page);
    const at = all.map((r) => new RegExp(`[$❯] ${escapeRe(command)}$`).test(r)).lastIndexOf(true);
    return at < 0 ? '' : all.slice(at + 1).join('\n');
}

/**
 * Types a command and waits until its output (only the rows after the typed command) matches `expectText`;
 * returns that output after a short settle.
 */
export async function run(page: Page, command: string, expectText: RegExp, timeout = 30_000): Promise<string> {
    await page.evaluate(() => (window as unknown as Seen).__seen.clear());
    await page.keyboard.type(command, { delay: 15 });
    await page.keyboard.press('Enter');
    await expect.poll(() => outputOf(page, command), { timeout, message: command }).toMatch(expectText);
    await page.waitForTimeout(500);
    return outputOf(page, command);
}

/** Waits for an idle prompt (the last row ends with `❯`, or `$` in the legacy look). */
export const waitForPrompt = (page: Page, timeout = 30_000) =>
    expect.poll(() => lastRow(page), { timeout, message: 'idle prompt' }).toMatch(/[$❯]\s*$/);

export type { TestInfo };
