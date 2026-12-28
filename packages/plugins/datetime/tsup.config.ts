import { defineConfig } from 'tsup';
import { sharedConfig } from '../../../tsup.shared';

export default defineConfig([
    {
        ...sharedConfig,
        entry: {
            'public-api': 'src/public-api.ts',
            processors: 'src/processors.ts',
        },
        outDir: '../../../dist/datetime',
        // The commands load on first use: a chunk next to the entry. ESM and CommonJS both emit them as chunks (loaded through import()); only the IIFE bundle inlines them
        splitting: true,
        external: ['@qodalis/cli-core'],
    },
    {
        entry: { index: 'src/cli-entrypoint.ts' },
        format: ['iife'],
        outDir: '../../../dist/datetime/umd',
        globalName: 'datetime',
        platform: 'browser',
        external: [],
        noExternal: [/.*/],
    },
]);
