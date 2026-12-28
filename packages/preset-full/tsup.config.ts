import { defineConfig } from 'tsup';
import { sharedConfig } from '../../tsup.shared';

// A preset bundles nothing: its entry only imports the modules and exports the array
export default defineConfig({
    ...sharedConfig,
    entry: ['src/public-api.ts'],
    outDir: '../../dist/preset-full',
    external: ['@qodalis/cli-core', '@qodalis/cli-nano', '@qodalis/cli-htop', '@qodalis/cli-text', '@qodalis/cli-datetime', '@qodalis/cli-convert', '@qodalis/cli-browser', '@qodalis/cli-system', '@qodalis/cli-debug', '@qodalis/cli-server', '@qodalis/cli-preset-standard'],
});
