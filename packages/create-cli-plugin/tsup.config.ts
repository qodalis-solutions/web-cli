import { defineConfig } from 'tsup';

export default defineConfig({
    entry: ['src/index.ts'],
    format: ['cjs'],
    dts: true,
    clean: true,
    splitting: false,
    treeshake: true,
    banner: {
        js: '#!/usr/bin/env node',
    },
    outDir: '../../dist/create-cli-plugin',
    // qodalis stays a real runtime dependency of the published wrapper.
    external: ['qodalis', 'qodalis/api'],
    platform: 'node',
    target: 'node18',
});
