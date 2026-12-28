import { defineConfig } from 'tsup';
import { sharedConfig } from '../../tsup.shared';

export default defineConfig({
    ...sharedConfig,
    entry: ['src/public-api.ts'],
    outDir: '../../dist/testing',
    external: ['@qodalis/cli', '@qodalis/cli-core', 'rxjs'],
});
