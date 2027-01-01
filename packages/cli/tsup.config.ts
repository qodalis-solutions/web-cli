import { defineConfig } from 'tsup';
import { sharedConfig } from '../../tsup.shared';

export default defineConfig({
    ...sharedConfig,
    entry: ['src/public-api.ts'],
    outDir: '../../dist/cli',
    // Commands and input modes load on first use (import()): chunks next to the entry. ESM and CommonJS both emit them as chunks (loaded through import()); only the IIFE bundle inlines them
    splitting: true,
    external: [
        '@qodalis/cli-core',
        '@xterm/xterm',
        '@xterm/addon-fit',
        '@xterm/addon-image',
        '@xterm/addon-web-links',
        '@xterm/addon-unicode11',
        '@xterm/addon-serialize',
        'rxjs',
    ],
});
