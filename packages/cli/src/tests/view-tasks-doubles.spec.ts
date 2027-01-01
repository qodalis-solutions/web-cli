import { CliTestHarness } from '@qodalis/cli-testing';
import { CliProcessCommand, DefaultLibraryAuthor, ICliCommandProcessor, ICliExecutionContext } from '@qodalis/cli-core';
import { createFakeView } from './fixtures/fake-view';

const procOf = (run: (x: ICliExecutionContext) => Promise<void>): ICliCommandProcessor => ({
    command: 'work',
    description: 'work',
    author: DefaultLibraryAuthor,
    processCommand: (_c: CliProcessCommand, x: ICliExecutionContext) => run(x),
});

describe('the task list of the test doubles (F9)', () => {
    it('the harness ignores calls after a task finished and joins a second tasks() call', async () => {
        const harness = new CliTestHarness();
        let same = false;
        harness.registerProcessor(
            procOf(async (x) => {
                const list = await x.view.tasks({ title: 'T' });
                same = (await x.view.tasks({ title: 'Other' })) === list;
                const a = list.add('a');
                a.succeed('1.0');
                a.progress(0.5, 'late');
                a.start('late');
                a.fail('late');
                const b = list.add('b');
                b.start('busy');
                expect(await list.done()).toEqual({ succeeded: 1, failed: 0, skipped: 1 });
                b.succeed('after');
                list.add('c').succeed();
            }),
        );
        await harness.execute('work');
        expect(same).toBeTrue();
        expect(harness.tasks.length).toBe(1);
        expect(harness.tasks[0].items).toEqual([
            { label: 'a', state: 'done', note: '1.0' },
            { label: 'b', state: 'skipped', note: undefined },
        ]);
    });

    it('the fake view counts, ignores late calls and joins a second call', async () => {
        const lines: string[] = [];
        const view = createFakeView((l) => lines.push(l));
        const list = await view.tasks({ title: 'T' });
        expect(await view.tasks()).toBe(list);
        const a = list.add('a');
        a.succeed('ok');
        a.fail('late');
        list.add('b').fail('no');
        list.add('c');
        expect(await list.done()).toEqual({ succeeded: 1, failed: 1, skipped: 1 });
        list.add('d').succeed();
        expect(lines).toEqual(['T', '✓ a  ok', '✕ b  no', '– c']);
        expect(await view.tasks()).not.toBe(list);
    });
});
