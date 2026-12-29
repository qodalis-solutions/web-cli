import { defineConfig } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const ALL_HOSTS = [
    { name: 'angular', dir: 'dist/demo-angular', port: 4411 },
    { name: 'react', dir: 'apps/demo-react/dist', port: 4412 },
    { name: 'vue', dir: 'apps/demo-vue/dist', port: 4413 },
    { name: 'vanilla', dir: 'apps/demo-vanilla/dist', port: 4414 },
    { name: 'docs', dir: 'dist/docs', port: 4415 },
    { name: 'minimal', dir: 'apps/demo-minimal/dist', port: 4416 },
];

/** `E2E_HOSTS=minimal,vanilla` runs only those hosts (CI runs minimal, vanilla, angular, react and vue; docs is left out, its build is heavy and deploy-docs builds it); empty or unset: all. */
const wanted = (process.env['E2E_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean);
export const HOSTS = wanted.length ? ALL_HOSTS.filter((h) => wanted.includes(h.name)) : ALL_HOSTS;
if (!HOSTS.length) throw new Error(`E2E_HOSTS="${process.env['E2E_HOSTS']}" matches no host (${ALL_HOSTS.map((h) => h.name).join(', ')})`);

/** Host smoke runs: every built host is served statically; Playwright starts and stops the servers. */
export default defineConfig({
    testDir: __dirname,
    testMatch: ['hosts.spec.ts', 'pkg-add.spec.ts'],
    reporter: 'list',
    workers: 1,
    timeout: 180_000,
    use: { browserName: 'chromium', viewport: { width: 1280, height: 8000 } },
    webServer: HOSTS.map((h) => ({
        command: `node e2e/static-server.mjs ${h.dir} ${h.port}`,
        cwd: root,
        url: `http://127.0.0.1:${h.port}/`,
        reuseExistingServer: false,
        timeout: 30_000,
    })),
});
