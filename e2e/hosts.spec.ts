import { test, expect } from '@playwright/test';
import { HOSTS } from './hosts.config';
import { OBSERVER, run, screen, screenshot, lastRow, waitForPrompt } from './terminal-helpers';

/** A row of the help listing: an icon, the command name, two or more spaces, then its description. */
const helpRow = (name: string) => new RegExp(`^\\s*\\S+\\s+${name}\\s{2,}\\S`, 'm');

for (const host of HOSTS.filter((h) => h.name !== 'minimal')) {
    test(`host ${host.name}: cal, nano, server ls, help`, async ({ page }) => {
        const errors: string[] = [];
        page.on('console', (m) => m.type() === 'error' && errors.push(`${m.text()} ${m.location().url}`));
        page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
        await page.addInitScript(OBSERVER);
        await page.goto(`http://127.0.0.1:${host.port}/`);
        const term = page.locator('.xterm').first();
        await term.waitFor({ timeout: 30_000 });
        // The docs home renders its terminal when it is scrolled into view
        await term.scrollIntoViewIfNeeded();
        if (host.name === 'docs') {
            // The docs home has the users module: the first visit creates an account
            await term.click();
            await expect.poll(() => lastRow(page), { timeout: 30_000 }).toMatch(/Username:/);
            const answers: Array<[RegExp, string]> = [[/Username:\s*$/, 'tester'], [/Email:\s*$/, 'tester@example.com'], [/Home directory[^:]*:\s*$/, ''], [/Full name[^:]*:\s*$/, 'Test User'], [/(Password|Confirm)[^:]*:\s*$/i, 'Tester-pass-1234']];
            for (let i = 0; i < 14; i++) {
                await page.waitForTimeout(800);
                const last = await lastRow(page);
                if (/[$❯]\s*$/.test(last)) break;
                const answer = answers.find(([re]) => re.test(last));
                if (!answer) { await page.waitForTimeout(500); continue; }
                await page.keyboard.type(answer[1], { delay: 10 });
                await page.keyboard.press('Enter');
            }
        }
        // The prompt is idle once the last row ends with it (the docs home prints a greeting after sign-up)
        await waitForPrompt(page);
        if (host.name === 'docs') {
            // The docs terminal is short: make it tall so the whole help listing is on screen
            await page.addStyleTag({ content: '[style*="420px"] { height: 9000px !important; }' });
            await page.waitForTimeout(1500);
        }
        await page.waitForTimeout(2500);
        await term.click();

        await run(page, 'cal', /Su\s+Mo\s+Tu\s+We\s+Th\s+Fr\s+Sa/);
        // nano: a full-screen editor, Ctrl+X leaves it
        await run(page, 'nano x.txt', /CLI Nano/);
        await expect.poll(() => screen(page)).toMatch(/\^X Exit/);
        await screenshot(page, `${host.name}-nano`);
        await page.keyboard.press('Control+x');
        await expect.poll(() => screen(page), { timeout: 10_000, message: 'nano closed' }).not.toMatch(/CLI Nano/);
        await run(page, 'echo back-at-prompt', /^back-at-prompt$/m);
        await run(page, 'server ls', /Servers \(\d+\)|No servers/);
        // help: core commands (echo, help, clear) and moved ones (nano, cal, server) as rows of the listing
        const help = await run(page, 'help', /Type help <command>/);
        const missing = [...(process.env['E2E_EXPECT_EXTRA'] ? [process.env['E2E_EXPECT_EXTRA']] : []), 'echo', 'help', 'clear', 'nano', 'cal', 'server'].filter((c) => !helpRow(c).test(help));
        expect(missing, `commands missing from the help listing:\n${help.slice(0, 1500)}`).toEqual([]);
        await screenshot(page, host.name);

        const real = errors.filter(
            (e) => !/ERR_CONNECTION_REFUSED/.test(e) && !/wasm/i.test(e) && !/localhost:804[678]/.test(e),
        );
        expect(real).toEqual([]);
    });
}
