import { defineConfig } from 'tsup';
import { sharedConfig } from '../../../tsup.shared';

export default defineConfig([
    {
        ...sharedConfig,
        entry: ['src/public-api.ts'],
        outDir: '../../../dist/ai',
        external: ['@qodalis/cli-core', '@qodalis/cli-markdown', '@qodalis/cli-server'],
    },
    {
        entry: { index: 'src/cli-entrypoint.ts' },
        format: ['iife'],
        outDir: '../../../dist/ai/umd',
        globalName: 'ai',
        platform: 'browser',
        external: [],
        noExternal: [/.*/],
    },
]);
