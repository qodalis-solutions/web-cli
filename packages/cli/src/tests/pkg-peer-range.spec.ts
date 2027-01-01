import { ICliExecutionContext, LIBRARY_VERSION } from '@qodalis/cli-core';
import { CliPackageInstaller, PackageInfo, refusedByPeerRange } from '../lib/processors/system/packages/package-installer';
import { applyMarketplaceOptions } from '../lib/processors/system/packages/marketplace';
import { ScriptLoaderService } from '../lib/services/script-loader';
import { createFakeView, FakeViewCall } from './fixtures/fake-view';

describe('pkg add: peer range of a package without Plugin store metadata', () => {
    let installer: CliPackageInstaller;
    let added: unknown[];
    let views: FakeViewCall[];
    let errors: string[];
    let exits: number[];
    let context: ICliExecutionContext;

    const installWith = async (info: Partial<PackageInfo>) => {
        spyOn(installer, 'fetchInfo').and.resolveTo({ name: '@acme/cli-x', version: '1.0.0', ...info });
        await installer.install('@acme/cli-x', context);
    };

    beforeEach(() => {
        added = [];
        views = [];
        errors = [];
        exits = [];
        const loader = new ScriptLoaderService();
        // No plugin store: the install goes through the CDN lookup
        applyMarketplaceOptions(loader, { marketplace: false });
        const manager: any = { addPackage: async (pkg: unknown) => added.push(pkg), getPackages: async () => [] };
        installer = new CliPackageInstaller(loader, manager);
        spyOn(installer as any, 'downloadAndInject').and.callFake(async (info: PackageInfo) => ({ name: info.name, version: info.version, url: '' }));
        const lines: string[] = [];
        context = {
            writer: { writeln: (t = '') => lines.push(t), writeError: (t: string) => errors.push(t), writeSuccess: () => {}, writeWarning: () => {}, writeInfo: () => {}, wrapInColor: (t: string) => t },
            view: createFakeView((line) => lines.push(line), views),
            progressBar: { show() {}, hide() {}, complete() {}, setText() {}, setProgress() {} },
            process: { exit: (code: number) => exits.push(code) },
            translator: { t: (_k: string, f: string) => f },
            notifier: { info: () => {} },
            events: { emit: () => {} },
        } as unknown as ICliExecutionContext;
    });

    it('refuses a package that needs a newer CLI: error view, exit code 1, nothing saved', async () => {
        await installWith({ peerDependencies: { '@qodalis/cli-core': '^99.0.0' } });

        const error = views.find((v) => v.kind === 'error');
        expect(error?.args[0]).toBe('@acme/cli-x needs Qodalis CLI ^99.0.0');
        expect(error?.args[1]).toEqual({
            detail: `This host runs ${LIBRARY_VERSION}.`,
            hint: 'Install an older version: pkg add @acme/cli-x@<version>',
        });
        expect(exits).toEqual([1]);
        expect(added).toEqual([]);
    });

    it('installs a package whose range the host satisfies', async () => {
        const base = LIBRARY_VERSION.split('-')[0];
        const [major] = base.split('.');
        await installWith({ peerDependencies: { '@qodalis/cli-core': `^${major}.0.0` } });

        expect(views.find((v) => v.kind === 'error')).toBeUndefined();
        expect(exits).toEqual([]);
        expect(added.length).toBe(1);
        expect(errors).toEqual([]);
    });

    it('installs a package whose range does not parse', async () => {
        await installWith({ peerDependencies: { '@qodalis/cli-core': 'not a range' } });

        expect(views.length).toBe(0);
        expect(added.length).toBe(1);
    });

    it('a prerelease host counts as its base version', async () => {
        const info = { name: '@acme/cli-x', peerDependencies: { '@qodalis/cli-core': '^3.7.0' } } as PackageInfo;
        expect(await refusedByPeerRange(info, context, '3.7.0-rc.1')).toBeFalse();
        expect(views.length).toBe(0);

        const older = { name: '@acme/cli-x', peerDependencies: { '@qodalis/cli-core': '^99.0.0' } } as PackageInfo;
        expect(await refusedByPeerRange(older, context, '3.7.0-rc.1')).toBeTrue();
        expect(views[0].args[1]).toEqual(jasmine.objectContaining({ detail: 'This host runs 3.7.0-rc.1.' }));
    });

    it('installs a package with no peer range', async () => {
        await installWith({});

        expect(views.length).toBe(0);
        expect(added.length).toBe(1);
    });
});
