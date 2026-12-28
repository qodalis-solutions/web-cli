import { ICliCommandChildProcessor, ICliCommandProcessor } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import {
    CliAliasCommandProcessor,
    CliUnAliasCommandProcessor,
} from '../lib/processors';
import { CliSnippetCommandProcessor } from '../lib/processors/cli-snippet-command-processor';
import { splitPackageArgs } from '../lib/processors/system/packages/package-utils';

function withParents<T extends ICliCommandProcessor>(processor: T): T {
    for (const sub of processor.processors ?? []) {
        (sub as ICliCommandChildProcessor).parent = processor;
    }
    return processor;
}

describe('built-in processors with quoted arguments', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
    });

    it('alias accepts name="command" and --name="command"', async () => {
        harness.registerProcessor(withParents(new CliAliasCommandProcessor()));
        let result = await harness.execute('alias ll="ls -la"');
        expect(result.output).toContain('ll -> ls -la');
        expect(result.output).not.toContain('"');
        result = await harness.execute('alias --cls="clear screen"');
        expect(result.output).toContain('cls -> clear screen');
        result = await harness.execute('alias ls');
        expect(result.output).toContain('ll -> ls -la');
        expect(result.output).toContain('cls -> clear screen');
    });

    it('unalias takes a quoted name', async () => {
        harness.registerProcessors([
            withParents(new CliAliasCommandProcessor()),
            new CliUnAliasCommandProcessor(),
        ]);
        await harness.execute('alias ll="ls -la"');
        const result = await harness.execute('unalias "ll"');
        expect(result.stderr).toEqual([]);
    });

    it('snippet save keeps a quoted template and run takes quoted values', async () => {
        harness.registerProcessor(withParents(new CliSnippetCommandProcessor()));
        await harness.execute(`snippet save greet "say 'hi' {{name}}"`);
        let result = await harness.execute('snippet show greet');
        expect(result.output).toContain(`say 'hi' {{name}}`);

        await harness.execute('snippet save raw echo "a b" {{x}}');
        result = await harness.execute('snippet show raw');
        expect(result.output).toContain('echo "a b" {{x}}');
    });

    it('pkg splits package names like a shell', () => {
        expect(splitPackageArgs(`guid  "string" 'qr'`)).toEqual(['guid', 'string', 'qr']);
    });
});
