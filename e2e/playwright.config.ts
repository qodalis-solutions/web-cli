import { defineConfig } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(__dirname, '..');

/** The hosts whose time to prompt is measured: the smallest setup, and one that passes `fullPreset`. */
export const BOOT_APPS = [
    { name: 'demo-minimal', dir: 'apps/demo-minimal', port: 4395 },
    { name: 'demo-vanilla (fullPreset)', dir: 'apps/demo-vanilla', port: 4396, key: 'demo-vanilla' },
];

/**
 * Time to prompt: serves each built demo with `vite preview`.
 * Playwright starts the servers and stops them when the run ends.
 */
export default defineConfig({
    testDir: __dirname,
    testMatch: 'time-to-prompt.spec.ts',
    reporter: 'list',
    workers: 1,
    timeout: 120_000,
    use: { browserName: 'chromium' },
    webServer: BOOT_APPS.map((app) => ({
        command: `pnpm exec vite preview --strictPort --port ${app.port}`,
        cwd: path.join(root, app.dir),
        url: `http://localhost:${app.port}`,
        reuseExistingServer: false,
        timeout: 60_000,
    })),
});
