import { defineConfig } from 'tsup';

const shared = {
    format: ['cjs' as const],
    dts: true,
    clean: false, // the build target removes dist/qodalis first (two configs share the folder)
    splitting: false,
    treeshake: true,
    outDir: '../../dist/qodalis',
    noExternal: [/(.*)/],
    platform: 'node' as const,
    target: 'node18',
};

export default defineConfig([
    // The executable: shebang only here.
    {
        ...shared,
        entry: { index: 'src/index.ts' },
        banner: { js: '#!/usr/bin/env node' },
    },
    // `require('qodalis/api')`: the same code without the shebang and without running anything.
    {
        ...shared,
        entry: { api: 'src/api.ts' },
    },
]);
