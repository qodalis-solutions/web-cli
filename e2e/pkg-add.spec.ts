import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { HOSTS } from './hosts.config';
import { OBSERVER, run, screen, screenshot, waitForPrompt } from './terminal-helpers';

const ROOT = path.resolve(__dirname, '..');
const MINIMAL = HOSTS.find((h) => h.name === 'minimal')!;

/** `pkg add` of a moved package on the core-only page: the CDN (unpkg) is answered from the local dist/ builds. */
async function serveLocalPackages(page: Page, requests: string[]): Promise<void> {
    await page.route(/^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net|registry\.npmjs\.org|plugins\.qodalis\.com)\//, async (route) => {
        const url = new URL(route.request().url());
        requests.push(`${route.request().method()} ${url.host}${url.pathname}`);
        // /@qodalis/cli-datetime[@version]/<file>  ->  dist/datetime/<file>
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const notFound = () => route.fulfill({ status: 404, body: JSON.stringify({ error: 'not found' }), headers: { ...cors, 'content-type': 'application/json' } });
        if (url.host === 'plugins.qodalis.com') {
            // The Plugin store knows none of the local builds: an empty answer, as for any unlisted package
            return route.fulfill({ status: 200, body: JSON.stringify({ matches: [] }), headers: { ...cors, 'content-type': 'application/json' } });
        }
        const m = url.pathname.match(/\/@qodalis\/cli-([a-z-]+?)(?:@[^/]+)?(?:\/(.*))?$/);
        if (!m) return notFound();
        const file = path.join(ROOT, 'dist', m[1], m[2] || 'package.json');
        if (!existsSync(file)) return notFound();
        const body = readFileSync(file);
        const type = file.endsWith('.json') ? 'application/json' : 'text/javascript';
        return route.fulfill({ status: 200, body, headers: { ...cors, 'content-type': type } });
    });
}

async function open(page: Page): Promise<void> {
    await page.addInitScript(OBSERVER);
    await page.goto(`http://127.0.0.1:${MINIMAL.port}/`);
    const term = page.locator('.xterm').first();
    await term.waitFor({ timeout: 30_000 });
    await waitForPrompt(page);
    await page.waitForTimeout(1500);
    await term.click();
}

/** Like run(), and keeps the output for the transcript printed at the end. */
async function step(page: Page, command: string, expectText: RegExp, timeout?: number): Promise<string> {
    const out = await run(page, command, expectText, timeout);
    transcript.push(`$ ${command}\n${out}`);
    return out;
}

const transcript: string[] = [];
const NOT_INSTALLED = (name: string) => new RegExp(`part of @qodalis/cli-${name}[\\s\\S]*pkg add ${name}`);

test.describe('pkg add of a moved package on the core-only page', () => {
    test.afterAll(() => {
        console.log(`TRANSCRIPT\n${transcript.join('\n')}`);
    });

    test('datetime: cal, pkg add, reload, pkg remove', async ({ page }) => {
        const requests: string[] = [];
        await serveLocalPackages(page, requests);
        await open(page);
        await step(page, 'cal', NOT_INSTALLED('datetime'));
        await step(page, 'pkg add datetime', /(✔|✘)/, 40_000);
        await step(page, 'cal', /Su\s+Mo\s+Tu\s+We\s+Th\s+Fr\s+Sa/);
        await screenshot(page, 'minimal-datetime');
        await page.reload();
        await open(page);
        await step(page, 'cal', /Su\s+Mo\s+Tu\s+We\s+Th\s+Fr\s+Sa/);
        await step(page, 'pkg remove datetime', /(✔|✘|Removed|removed|Uninstalled)/);
        await step(page, 'cal', NOT_INSTALLED('datetime'));
        console.log(`requests: ${[...new Set(requests)].join('\n')}`);
    });

    test('nano: nano x.txt, pkg add, reload', async ({ page }) => {
        await serveLocalPackages(page, []);
        await open(page);
        await step(page, 'nano x.txt', NOT_INSTALLED('nano'));
        await step(page, 'pkg add nano', /(✔|✘)/, 40_000);
        await step(page, 'nano x.txt', /CLI Nano/);
        await screenshot(page, 'minimal-nano');
        await page.keyboard.press('Control+x');
        await expect.poll(() => screen(page)).not.toMatch(/CLI Nano/);
        await page.reload();
        await open(page);
        await step(page, 'nano x.txt', /CLI Nano/);
        await page.keyboard.press('Control+x');
    });

    test('server: server ls, pkg add, reload', async ({ page }) => {
        await serveLocalPackages(page, []);
        await open(page);
        await step(page, 'server ls', NOT_INSTALLED('server'));
        await step(page, 'pkg add server', /(✔|✘)/, 40_000);
        await step(page, 'server ls', /No servers|Servers \(0\)|no servers/i);
        await screenshot(page, 'minimal-server');
        await page.reload();
        await open(page);
        await step(page, 'server ls', /No servers|Servers \(0\)|no servers/i);
    });
});
