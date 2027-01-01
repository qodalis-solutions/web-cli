import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { presetAliases } from '../../tools/vite-workspace-aliases';

// https://vite.dev/config/
export default defineConfig({
    plugins: [react()],
    server: {
        proxy: {
            '/api/cli': {
                target: 'http://localhost:8046',
                changeOrigin: true,
            },
            '/ws/cli': {
                target: 'http://localhost:8046',
                changeOrigin: true,
                ws: true,
            },
        },
    },
    // The game plugins come from npm (qodalis-solutions/cli-games) and import @qodalis/cli-core, which the alias
    // below points at dist/core. Pre-bundling them would give them their own copy of core in dev mode.
    optimizeDeps: {
        exclude: [
            '@qodalis/cli-2048',
            '@qodalis/cli-minesweeper',
            '@qodalis/cli-snake',
            '@qodalis/cli-sudoku',
            '@qodalis/cli-tetris',
            '@qodalis/cli-wordle',
        ],
    },
    resolve: {
        // Resolve symlinked local packages from the demo-react node_modules
        // so that transitive imports (e.g. @qodalis/cli -> @qodalis/cli-core)
        // are found correctly.
        preserveSymlinks: false,
        alias: {
            '@qodalis/cli-core': path.resolve(import.meta.dirname, '../../dist/core'),
            '@qodalis/cli': path.resolve(import.meta.dirname, '../../dist/cli'),
            ...presetAliases(import.meta.dirname),
            '@qodalis/cli-panel': path.resolve(import.meta.dirname, '../../dist/panel'),
            '@qodalis/react-cli': path.resolve(
                import.meta.dirname,
                '../../packages/react-cli',
            ),
            '@qodalis/cli-guid': path.resolve(
                import.meta.dirname,
                '../../dist/guid/public-api.mjs',
            ),
            '@qodalis/cli-regex': path.resolve(
                import.meta.dirname,
                '../../dist/regex/public-api.mjs',
            ),
            '@qodalis/cli-text-to-image': path.resolve(
                import.meta.dirname,
                '../../dist/text-to-image/public-api.mjs',
            ),
            '@qodalis/cli-speed-test': path.resolve(
                import.meta.dirname,
                '../../dist/speed-test/public-api.mjs',
            ),
            '@qodalis/cli-browser-storage': path.resolve(
                import.meta.dirname,
                '../../dist/browser-storage/public-api.mjs',
            ),
            '@qodalis/cli-todo': path.resolve(
                import.meta.dirname,
                '../../dist/todo/public-api.mjs',
            ),
            '@qodalis/cli-curl': path.resolve(
                import.meta.dirname,
                '../../dist/curl/public-api.mjs',
            ),
            '@qodalis/cli-password-generator': path.resolve(
                import.meta.dirname,
                '../../dist/password-generator/public-api.mjs',
            ),
            '@qodalis/cli-chart': path.resolve(
                import.meta.dirname,
                '../../dist/chart/public-api.mjs',
            ),
            '@qodalis/cli-qr': path.resolve(
                import.meta.dirname,
                '../../dist/qr/public-api.mjs',
            ),
            '@qodalis/cli-yesno': path.resolve(
                import.meta.dirname,
                '../../dist/yesno/public-api.mjs',
            ),
            '@qodalis/cli-server-logs': path.resolve(
                import.meta.dirname,
                '../../dist/server-logs/public-api.mjs',
            ),
            '@qodalis/cli-users': path.resolve(
                import.meta.dirname,
                '../../dist/users/public-api.mjs',
            ),
            '@qodalis/cli-files': path.resolve(
                import.meta.dirname,
                '../../dist/files/public-api.mjs',
            ),
            '@qodalis/cli-scp': path.resolve(
                import.meta.dirname,
                '../../dist/scp/public-api.mjs',
            ),
            '@qodalis/cli-wget': path.resolve(
                import.meta.dirname,
                '../../dist/wget/public-api.mjs',
            ),
            '@qodalis/cli-lang-es': path.resolve(
                import.meta.dirname,
                '../../dist/lang-es/public-api.mjs',
            ),
            '@qodalis/cli-lang-fr': path.resolve(
                import.meta.dirname,
                '../../dist/lang-fr/public-api.mjs',
            ),
            '@qodalis/cli-lang-de': path.resolve(
                import.meta.dirname,
                '../../dist/lang-de/public-api.mjs',
            ),
            '@qodalis/cli-lang-pt': path.resolve(
                import.meta.dirname,
                '../../dist/lang-pt/public-api.mjs',
            ),
            '@qodalis/cli-lang-it': path.resolve(
                import.meta.dirname,
                '../../dist/lang-it/public-api.mjs',
            ),
            '@qodalis/cli-lang-ja': path.resolve(
                import.meta.dirname,
                '../../dist/lang-ja/public-api.mjs',
            ),
            '@qodalis/cli-lang-ko': path.resolve(
                import.meta.dirname,
                '../../dist/lang-ko/public-api.mjs',
            ),
            '@qodalis/cli-lang-zh': path.resolve(
                import.meta.dirname,
                '../../dist/lang-zh/public-api.mjs',
            ),
            '@qodalis/cli-lang-ru': path.resolve(
                import.meta.dirname,
                '../../dist/lang-ru/public-api.mjs',
            ),
            '@qodalis/cli-lang-ro': path.resolve(
                import.meta.dirname,
                '../../dist/lang-ro/public-api.mjs',
            ),
            '@qodalis/cli-server-jobs': path.resolve(
                import.meta.dirname,
                '../../dist/jobs/public-api.mjs',
            ),
            '@qodalis/cli-encode': path.resolve(
                import.meta.dirname,
                '../../dist/encode/public-api.mjs',
            ),
            '@qodalis/cli-markdown': path.resolve(
                import.meta.dirname,
                '../../dist/markdown/public-api.mjs',
            ),
            '@qodalis/cli-data-explorer': path.resolve(
                import.meta.dirname,
                '../../dist/data-explorer/public-api.mjs',
            ),
            '@qodalis/cli-ai': path.resolve(
                import.meta.dirname,
                '../../dist/ai/public-api.mjs',
            ),
        },
    },
});
