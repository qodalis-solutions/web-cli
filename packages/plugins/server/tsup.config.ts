import { defineConfig } from 'tsup';
import { sharedConfig } from '../../../tsup.shared';

export default defineConfig([
    {
        ...sharedConfig,
        entry: {
            'public-api': 'src/public-api.ts',
            internals: 'src/internals.ts',
        },
        outDir: '../../../dist/server',
        // The commands and the output renderers load on first use: chunks next to the entry. ESM and CommonJS both emit them as chunks (loaded through import()); only the IIFE bundle inlines them
        splitting: true,
        external: ['@qodalis/cli-core'],
    },
    {
        entry: { index: 'src/cli-entrypoint.ts' },
        format: ['iife'],
        outDir: '../../../dist/server/umd',
        globalName: 'server',
        platform: 'browser',
        external: [],
        noExternal: [/.*/],
    },
]);
