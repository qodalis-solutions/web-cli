import { CliEngine } from '../lib/engine/cli-engine';
import { packageRestoreChunk } from '../lib/services/cli-boot';
import { CliPackageNameCompletionProvider } from '../lib/completion/cli-package-name-completion-provider';
import { LEGACY_PACKAGES_KEY } from '../lib/services/cli-package-manager';
import { CliKeyValueStore_TOKEN, CliPackageRestorer_TOKEN } from '../lib/tokens';

describe('the restore of saved packages at boot', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;
    beforeEach(() => {
        localStorage.removeItem(LEGACY_PACKAGES_KEY);
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });
    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
        localStorage.removeItem(LEGACY_PACKAGES_KEY);
    });

    const sources = { packageSources: { sources: [{ name: 'mine', url: 'https://mine.test/', kind: 'file' as const }] } };

    it('loads none of its code when no package is saved, and `pkg` sets up the sources when it runs', async () => {
        const load = spyOn(packageRestoreChunk, 'load').and.callThrough();
        engine = new CliEngine(container, { welcome: false, ...sources });
        await engine.start();

        expect(load).not.toHaveBeenCalled();
        const services = engine.getContext().services;
        expect(services.get(CliPackageRestorer_TOKEN)).toBeUndefined();

        await engine.execute('pkg ls');

        const restorer = services.get(CliPackageRestorer_TOKEN)!;
        expect(restorer).toBeDefined();
        expect(restorer.loader.getSources()).toContain('mine');
        expect(load).not.toHaveBeenCalled();
    });

    it('restores a saved package as before', async () => {
        localStorage.setItem(LEGACY_PACKAGES_KEY, JSON.stringify([{ name: 'x', version: '1', url: 'x' }]));
        const restore = jasmine.createSpy('restoreInstalledPackages').and.resolveTo(undefined);
        spyOn(packageRestoreChunk, 'load').and.resolveTo({ restoreInstalledPackages: restore } as any);
        engine = new CliEngine(container, { welcome: false });
        await engine.start();

        expect(restore).toHaveBeenCalledTimes(1);
    });

    it('logs a chunk that cannot be loaded and goes on booting', async () => {
        localStorage.setItem(LEGACY_PACKAGES_KEY, JSON.stringify([{ name: 'x', version: '1', url: 'x' }]));
        spyOn(packageRestoreChunk, 'load').and.rejectWith(new Error('offline'));
        engine = new CliEngine(container, { welcome: false });
        const error = spyOn(console, 'error');

        await expectAsync(engine.start()).toBeResolved();
        await engine.execute('echo hi');

        expect(engine.getRegistry().findProcessor('echo', [])).toBeDefined();
        expect(error.calls.allArgs().flat().join(' ')).toMatch(/Error restoring saved state of "pkg"|offline/);
    });

    it('offers the saved package names for `pkg remove` without a restore at boot', async () => {
        const store = { get: async () => [{ name: '@qodalis/cli-guid', version: '1', url: 'x' }] };
        const services: any = { get: (token: unknown) => (token === CliKeyValueStore_TOKEN ? store : undefined) };
        const provider = new CliPackageNameCompletionProvider(services);

        const completions = await provider.getCompletions({ tokens: ['pkg', 'remove', 'g'], tokenIndex: 2, token: 'g' } as any);

        expect(completions).toEqual(['guid']);
    });
});
