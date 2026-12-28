import {
    CliForegroundColor,
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import { splitWords } from '../executor/cli-script-runner';
import type { TestFileSystem } from './cli-test-evaluator';
import { LIBRARY_VERSION } from '../version';

/** Where the evaluator loads from (replaceable for specs). */
export const testChunks = {
    evaluator: () => import('./cli-test-evaluator'),
};

const FS_TOKEN = 'cli-file-system-service';


/**
 * `test EXPR` / `[ EXPR ]`: evaluate a condition; exit status 0 when true,
 * 1 when false and 2 on an error. Used by `if`, `while` and `&&`/`||`.
 */
export class CliTestCommandProcessor implements ICliCommandProcessor {
    command = 'test';

    version = LIBRARY_VERSION;

    aliases = ['['];

    description = 'Evaluate a condition (exit status 0 when true)';

    author = DefaultLibraryAuthor;

    acceptsRawInput = true;

    metadata?: CliProcessorMetadata = {
        icon: '❓',
        module: 'shell',
    };

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const words = splitWords(command.rawCommand ?? '');
        const name = words.shift() ?? 'test';
        if (name === '[') {
            if (words[words.length - 1] !== ']') {
                context.writer.writeError("[: missing ']'");
                context.process.exit(2, { silent: true });
                return;
            }
            words.pop();
        }

        const fs = context.services.get<TestFileSystem>(FS_TOKEN);
        let evaluator: typeof import('./cli-test-evaluator');
        try {
            evaluator = await testChunks.evaluator();
        } catch (e) {
            if (!context.signal?.aborted) {
                const message = e instanceof Error ? e.message : String(e);
                context.writer.writeError(`Could not load the ${name} command: ${message}. Run the command again.`);
                context.process.exit(2, { silent: true });
            }
            return;
        }
        if (context.signal?.aborted) return;
        const { TestEvaluator, TestExpressionError } = evaluator;
        let result: boolean;
        try {
            result = new TestEvaluator(words, fs?.exists ? fs : undefined).evaluate();
        } catch (e) {
            if (e instanceof TestExpressionError) {
                context.writer.writeError(`${name}: ${e.message}`);
                context.process.exit(2, { silent: true });
                return;
            }
            throw e;
        }

        if (!result) {
            context.process.exit(1, { silent: true });
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer, translator: t } = context;
        const cmd = (text: string) => writer.wrapInColor(text, CliForegroundColor.Cyan);
        writer.writeln(t.t('cli.test.description', this.description));
        writer.writeln();
        writer.writeln(t.t('cli.common.usage', 'Usage:'));
        writer.writeln(`  ${cmd('test EXPRESSION')}`);
        writer.writeln(`  ${cmd('[ EXPRESSION ]')}`);
        writer.writeln();
        writer.writeln(t.t('cli.test.help.expressions', 'Expressions:'));
        writer.writeln(`  -z STRING / -n STRING      ${t.t('cli.test.help.empty_not_empty', 'empty / not empty')}`);
        writer.writeln(`  STRING = STRING, !=        ${t.t('cli.test.help.equal_not_equal', 'equal / not equal')}`);
        writer.writeln(`  N -eq N (-ne -lt -le -gt -ge)  ${t.t('cli.test.help.integer_comparison', 'integer comparison')}`);
        writer.writeln(`  -e PATH / -f PATH / -d PATH    ${t.t('cli.test.help.exists_file_directory', 'exists / file / directory')}`);
        writer.writeln('  ! EXPR, EXPR -a EXPR, EXPR -o EXPR, ( EXPR )');
        writer.writeln();
        writer.writeln(t.t('cli.common.examples', 'Examples:'));
        writer.writeln(`  ${cmd('[ -f notes.txt ] && cat notes.txt')}`);
        writer.writeln(`  ${cmd('if [ "$USER" = admin ]; then echo hi; fi')}`);
    }
}

/** `true`: do nothing, successfully (also `:`). */
export class CliTrueCommandProcessor implements ICliCommandProcessor {
    command = 'true';

    version = LIBRARY_VERSION;

    aliases = [':'];

    description = 'Do nothing, successfully (exit status 0)';

    author = DefaultLibraryAuthor;

    acceptsRawInput = true;

    metadata?: CliProcessorMetadata = { icon: '✔', module: 'shell' };

    async processCommand(): Promise<void> {
        // Nothing to do
    }
}

/** `false`: do nothing, unsuccessfully (exit status 1). */
export class CliFalseCommandProcessor implements ICliCommandProcessor {
    command = 'false';

    version = LIBRARY_VERSION;

    description = 'Do nothing, unsuccessfully (exit status 1)';

    author = DefaultLibraryAuthor;

    acceptsRawInput = true;

    metadata?: CliProcessorMetadata = { icon: '✖', module: 'shell' };

    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        context.process.exit(1, { silent: true });
    }
}
