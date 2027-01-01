import { CliTestHarness } from '@qodalis/cli-testing';
import { ICliExecutionContext, Package } from '@qodalis/cli-core';
import { runTasks } from '../lib/processors/system/packages/package-tasks';
import { CliPackagesCommandProcessor } from '../lib/processors/system/cli-packages-command-processor';

/** What the real installer does to the context it is given, for one package. */
type Outcome = { ok: string } | { ambiguous: true } | { other: true } | { error: string } | { errorBlock: string; hint: string } | 'current';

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
            } else if (typeof o === 'object' && 'ambiguous' in o) {
                context.writer.writeWarning(`Several plugins are called ${name}; use the full name:`);
                context.writer.writeln(`  @a/cli-${name}  first`);
                context.process?.exit(1, { silent: true });
            } else if (typeof o === 'object' && 'other' in o) {
                context.events?.emit('something:else', { version: '9.9.9' }, { source: 'pkg' });
                context.writer.writeError('no luck');
                context.process?.exit(1, { silent: true });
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
            context.writer.writeError((o as any).error ?? (o as any).errorBlock ?? 'failed');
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

    it('a package whose install failed ends its pkg-install job failed with the reason, and the command still exits 1', async () => {
        outcomes['bad'] = { other: true };
        const result = await harness.execute('pkg add bad');
        const job = harness.backgroundServices.getStatus('pkg-install:bad')!;
        expect(job.status).toBe('failed');
        expect(job.error).toBe('no luck');
        expect(result.exitCode).toBe(1);
    });

    it('pkg add after a failed install shows the new run in the services', async () => {
        outcomes['again'] = { other: true };
        await harness.execute('pkg add again');
        expect(harness.backgroundServices.getStatus('pkg-install:again')!.status).toBe('failed');
        outcomes['again'] = { ok: '1.0.0' };
        await harness.execute('pkg add again');
        expect(harness.backgroundServices.list().filter((s) => s.name === 'pkg-install:again').length).toBe(1);
        expect(harness.backgroundServices.getStatus('pkg-install:again')!.status).toBe('done');
    });

    it('a package that installed ends its pkg-install job done', async () => {
        await harness.execute('pkg add good');
        expect(harness.backgroundServices.getStatus('pkg-install:good')!.status).toBe('done');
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
        expect(result.exitCode).toBe(1);
    });

    it('pkg update with one installed package keeps today\'s flow', async () => {
        installed = [{ name: 'a', version: '1.0.0' } as Package];
        await harness.execute('pkg update');
        expect(harness.tasks.length).toBe(0);
    });

    it('an ambiguous name ends failed with a note, exit 1, and its candidates come after the list, named (G1, G3)', async () => {
        outcomes['x'] = { ambiguous: true };
        const result = await harness.execute('pkg add a x');
        expect(harness.tasks[0].items[1]).toEqual({ label: 'x', state: 'failed', note: 'ambiguous name' });
        expect(result.exitCode).toBe(1);
        const text = [...result.stdout, ...result.stderr].join('\n');
        expect(text).toContain('x:');
        expect(text).toContain('Several plugins are called x');
        expect(text).toContain('@a/cli-x');
    });

    it('a throwing lookup fails its task with the first line of the message (G1)', async () => {
        (installer().install as jasmine.Spy).and.callFake(async (name: string) => {
            if (name === 'b') throw new Error('lookup blew up\nsecond line');
        });
        await harness.execute('pkg add a b c');
        expect(harness.tasks[0].items[1]).toEqual({ label: 'b', state: 'failed', note: 'lookup blew up' });
    });

    it('an install that reported nothing still ends failed (G1)', async () => {
        (installer().install as jasmine.Spy).and.callFake(async () => {});
        await harness.execute('pkg add a b');
        expect(harness.tasks[0].items.map((i) => [i.state, i.note])).toEqual([['failed', 'failed'], ['failed', 'failed']]);
    });

    it('already installed keeps the next step after the list, named (G2, G3)', async () => {
        installed = [{ name: 'c', version: '2.0.0', url: '', dependencies: [] } as Package];
        const result = await harness.execute('pkg add a c');
        const text = [...result.stdout, ...result.stderr].join('\n');
        expect(text).toContain('c:');
        expect(text).toContain('pkg update c');
    });

    it('takes the version only from the package events (G4)', async () => {
        outcomes['b'] = { other: true };
        await harness.execute('pkg add a b');
        expect(harness.tasks[0].items[1]).toEqual({ label: 'b', state: 'failed', note: 'no luck' });
    });

    it('Ctrl+C stops the list: later packages are not started and done resolves (G5)', async () => {
        (installer().install as jasmine.Spy).and.callFake(async (_n: string, context: ICliExecutionContext) => {
            (context.onAbort as any).next();
        });
        await harness.execute('pkg add a b c');
        expect((installer().install as jasmine.Spy).calls.count()).toBe(1);
        expect(harness.tasks[0].items.map((i) => i.state)).toEqual(['skipped', 'skipped', 'skipped']);
    });

    it('piped, the list is plain lines (G5)', async () => {
        const result = await harness.execute('pkg add a b');
        expect(result.output).toContain('✓ a  1.0.0');
        expect(result.output).not.toContain('\x1b');
    });

    it('a built-in package in a multi-package add fails its task like it exits alone: code 1 (pkg part 9)', async () => {
        spyOn(installer(), 'bundledName').and.callFake((n: string) => (n === 'guid' ? '@qodalis/cli-guid' : undefined));
        const alone = await harness.execute('pkg add guid');
        const many = await harness.execute('pkg add a guid');
        expect(alone.exitCode).toBe(1);
        expect(many.exitCode).toBe(alone.exitCode);
        expect(harness.tasks[0].items[1]).toEqual({ label: 'guid', state: 'failed', note: 'built in' });
        expect(harness.tasks[0].items[0].state).toBe('done');
    });
});

describe('runTasks when the view cannot load (E6)', () => {
    it('runs every item one at a time and writes each result as a line', async () => {
        const lines: string[] = [];
        const context = {
            view: { tasks: () => Promise.reject(new Error('offline')) },
            writer: {
                writeSuccess: (t: string) => lines.push(`ok ${t}`),
                writeError: (t: string) => lines.push(`err ${t}`),
                writeInfo: (t: string) => lines.push(`info ${t}`),
                writeln: (t: string) => lines.push(t),
            },
        } as unknown as ICliExecutionContext;
        const seen: string[] = [];
        await runTasks(context, 'Installing 3 packages', ['a', 'b', 'c'], new AbortController().signal, async (item, task, sink) => {
            seen.push(item);
            if (item === 'a') task.succeed('1.0.0');
            else if (item === 'b') task.fail('not found');
            else task.skip('already installed');
            sink.push(() => lines.push(`held ${item}`));
        });
        expect(seen).toEqual(['a', 'b', 'c']);
        expect(lines).toEqual(['ok a 1.0.0', 'held a', 'err b: not found', 'held b', 'info c: already installed', 'held c']);
    });
});
