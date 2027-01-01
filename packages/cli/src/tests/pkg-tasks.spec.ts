import { CliTestHarness } from '@qodalis/cli-testing';
import { ICliExecutionContext, Package } from '@qodalis/cli-core';
import { CliPackagesCommandProcessor } from '../lib/processors/system/cli-packages-command-processor';

/** What the real installer does to the context it is given, for one package. */
type Outcome = { ok: string } | { error: string } | { errorBlock: string; hint: string } | 'current';

describe('pkg with several packages shows a task list', () => {
    let harness: CliTestHarness;
    let processor: CliPackagesCommandProcessor;
    let installed: Package[];
    let outcomes: Record<string, Outcome>;

    const installer = () => (processor as any).installer;

    beforeEach(() => {
        harness = new CliTestHarness();
        void harness.backgroundServices;
        processor = new CliPackagesCommandProcessor();
        harness.registerProcessor(processor);
        installed = [];
        outcomes = {};
        const manager = installer().manager;
        spyOn(manager, 'getPackage').and.callFake(async (name: string) => installed.find((p) => p.name === name));
        spyOn(manager, 'getPackages').and.callFake(async () => installed);
        spyOn(manager, 'hasPackage').and.callFake(async (name: string) => installed.some((p) => p.name === name));
        spyOn(installer(), 'marketplaceSession').and.returnValue({} as any);
        // The installer reports through the progress bar, the writer and the events of the context it gets
        const act = async (name: string, context: ICliExecutionContext): Promise<Outcome> => {
            context.progressBar.show();
            context.progressBar.setText(`Downloading package ${name}@1.0.0`);
            const outcome = outcomes[name] ?? { ok: '1.0.0' };
            context.progressBar.complete();
            return outcome;
        };
        spyOn(installer(), 'install').and.callFake(async (name: string, context: ICliExecutionContext) => {
            const o = await act(name, context);
            if (typeof o === 'object' && 'ok' in o) {
                context.writer.writeSuccess(`Package ${name}@${o.ok} added successfully`);
                context.events?.emit('package:installed', { name, version: o.ok }, { source: 'pkg' });
            } else if (typeof o === 'object' && 'error' in o) {
                context.writer.writeError(o.error);
                context.process?.exit(1, { silent: true });
            } else if (typeof o === 'object') {
                await context.view.error(o.errorBlock, { hint: o.hint });
                context.process?.exit(1, { silent: true });
            }
        });
        spyOn(installer(), 'update').and.callFake(async (name: string, context: ICliExecutionContext) => {
            const o = await act(name, context);
            if (o === 'current') {
                context.writer.writeInfo(`Package ${name} is already at version 1.0.0`);
                return 'current';
            }
            if ('ok' in o) {
                context.writer.writeSuccess(`Package ${name} updated`);
                context.events?.emit('package:updated', { name, version: o.ok, previousVersion: '1.0.0' }, { source: 'pkg' });
                return 'updated';
            }
            context.writer.writeError('error' in o ? o.error : o.errorBlock);
            context.process?.exit(1, { silent: true });
            return 'failed';
        });
        spyOn(installer(), 'remove').and.callFake(async (name: string, context: ICliExecutionContext) => {
            const o = await act(name, context);
            if ('ok' in (o as any)) {
                context.writer.writeSuccess(`Package ${name}@1.0.0 removed successfully`);
                context.events?.emit('package:removed', { name, version: '1.0.0' }, { source: 'pkg' });
            } else {
                context.writer.writeError((o as any).error);
                context.process?.exit(1, { silent: true });
            }
        });
    });

    it('pkg add a b c: one task per package with its final state and note', async () => {
        installed = [{ name: 'c', version: '2.0.0', url: '', dependencies: [] } as Package];
        outcomes['a'] = { ok: '3.7.0' };
        outcomes['b'] = { error: 'Package b not found' };
        const result = await harness.execute('pkg add a b c');
        expect(harness.tasks.length).toBe(1);
        expect(harness.tasks[0].title).toBe('Installing 3 packages');
        expect(harness.tasks[0].items).toEqual([
            { label: 'a', state: 'done', note: '3.7.0' },
            { label: 'b', state: 'failed', note: 'Package b not found' },
            { label: 'c', state: 'skipped', note: 'already installed' },
        ]);
        expect(result.exitCode).toBe(1);
        expect(harness.views.map((v) => v.kind)).toEqual(['tasks']);
    });

    it('pkg add with one package keeps the progress bar flow and records no list', async () => {
        const result = await harness.execute('pkg add a');
        expect(harness.tasks.length).toBe(0);
        expect(result.output).toContain('Package a@1.0.0 added successfully');
    });

    it('an error with a next step is written after the list, in full', async () => {
        outcomes['a'] = { ok: '1.0.0' };
        outcomes['b'] = { errorBlock: 'b needs Qodalis CLI ^4.0.0', hint: 'Update the CLI first' };
        const result = await harness.execute('pkg add a b');
        expect(harness.tasks[0].items[1]).toEqual({ label: 'b', state: 'failed', note: 'b needs Qodalis CLI ^4.0.0' });
        // The full error and its next step come after the list, not into the live block
        expect(result.stderr.join('\n')).toContain('Update the CLI first');
        expect(result.stderr.join('\n')).toContain('b needs Qodalis CLI ^4.0.0');
    });

    it('the real installer reports a package that does not exist as a failed task', async () => {
        (installer().install as jasmine.Spy).and.callThrough();
        spyOn(installer().loader, 'getScriptWithFallback').and.rejectWith(new Error('offline'));
        const result = await harness.execute('pkg add ghost phantom');
        expect(harness.tasks[0].items).toEqual([
            { label: 'ghost', state: 'failed', note: 'Package ghost not found' },
            { label: 'phantom', state: 'failed', note: 'Package phantom not found' },
        ]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.join('\n')).not.toContain('not found');
    });

    it('pkg remove a b removes each and lists them', async () => {
        installed = [
            { name: 'a', version: '1.0.0' } as Package,
            { name: 'b', version: '1.0.0' } as Package,
        ];
        outcomes['b'] = { error: 'Package b is not installed' };
        const result = await harness.execute('pkg remove a b');
        expect(harness.tasks[0].title).toBe('Removing 2 packages');
        expect(harness.tasks[0].items).toEqual([
            { label: 'a', state: 'done', note: '1.0.0' },
            { label: 'b', state: 'failed', note: 'Package b is not installed' },
        ]);
        expect(result.exitCode).toBe(1);
    });

    it('pkg update with several installed packages lists them and keeps the summary line', async () => {
        installed = [
            { name: 'a', version: '1.0.0' } as Package,
            { name: 'b', version: '1.0.0' } as Package,
            { name: 'c', version: '1.0.0' } as Package,
        ];
        outcomes['a'] = { ok: '1.1.0' };
        outcomes['b'] = 'current';
        outcomes['c'] = { error: 'Package c not found' };
        const result = await harness.execute('pkg update');
        expect(harness.tasks[0].title).toBe('Updating 3 packages');
        expect(harness.tasks[0].items).toEqual([
            { label: 'a', state: 'done', note: '1.0.0 → 1.1.0' },
            { label: 'b', state: 'skipped', note: 'up to date' },
            { label: 'c', state: 'failed', note: 'Package c not found' },
        ]);
        expect(result.stderr.join('\n')).toContain('1 updated, 1 up to date, 1 failed');
    });

    it('pkg update with one installed package keeps today\'s flow', async () => {
        installed = [{ name: 'a', version: '1.0.0' } as Package];
        await harness.execute('pkg update');
        expect(harness.tasks.length).toBe(0);
    });
});
