# @qodalis/cli-testing

Test harness for [Qodalis CLI](https://cli.qodalis.com) plugins. It runs commands through the real engine (parser, executor, registry) without a terminal, and gives you the output to assert on.

## Install

Add it as a dev dependency of your plugin; it is not meant for production bundles.

```bash
npm install --save-dev @qodalis/cli-testing
```

`@qodalis/cli` and `@qodalis/cli-core` are peer dependencies.

## Usage

```ts
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliGuidCommandProcessor } from '../lib/processors/cli-guid-command-processor';

describe('guid', () => {
    it('prints a guid', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliGuidCommandProcessor());
        const result = await harness.execute('guid new');
        expect(result.exitCode).toBe(0);
        expect(result.output).toMatch(/[0-9a-f-]{36}/);
    });
});
```

`runCliFileSystemContract` checks that your own `ICliFileSystem` implementation follows the file-system contract.

## License

MIT
