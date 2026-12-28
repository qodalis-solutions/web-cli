import {
    CliAccessDeniedError,
    cliEvaluateAccess,
    ICliAuthorizationService,
    ICliAuthorizationService_TOKEN,
    ICliCommandProcessor,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    ICliPrincipal,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliBoot } from '../lib/services/cli-boot';
import { LIBRARY_VERSION as CORE_VERSION } from '@qodalis/cli-core';

function proc(command: string, metadata?: Record<string, any>, body?: () => void): ICliCommandProcessor & { runs: number } {
    const p: any = {
        command,
        description: command,
        metadata,
        runs: 0,
        async processCommand(_c: any, ctx: any) {
            p.runs++;
            body?.();
            ctx.writer.writeln(`${command} ran`);
        },
    };
    return p;
}

function authorization(principal?: ICliPrincipal): ICliAuthorizationService {
    return {
        getPrincipal: () => principal,
        can: (perm) => !!principal && principal.permissions.some((p) => p === '*' || p === perm || (p.endsWith(':*') && perm.startsWith(p.slice(0, -1)))),
        canAccess: (resource, action, bypass) => cliEvaluateAccess(principal, resource, action, bypass),
    };
}

const ALICE: ICliPrincipal = { id: '1', name: 'alice', groups: ['dev'], permissions: ['deploy:run'] };

describe('Access control (generic layer)', () => {
    describe('without an auth module', () => {
        it('access metadata is informational: every command runs', async () => {
            const h = new CliTestHarness();
            const a = proc('a', { requireAuth: true });
            const b = proc('b', { requiredGroups: ['ops'] });
            const c = proc('c', { requiredPermissions: ['deploy:run'] });
            h.registerProcessors([a, b, c]);
            await h.execute('a');
            await h.execute('b');
            await h.execute('c');
            expect([a.runs, b.runs, c.runs]).toEqual([1, 1, 1]);
        });
    });

    describe('with an authorization service', () => {
        it('requireAuth blocks anonymous callers', async () => {
            const h = new CliTestHarness();
            const a = proc('a', { requireAuth: true });
            h.registerProcessor(a);
            h.registerService(ICliAuthorizationService_TOKEN, authorization(undefined));
            const r = await h.execute('a');
            expect(a.runs).toBe(0);
            expect(r.stderr.join()).toContain('a: login required');
            expect(r.stderr.join()).not.toContain('failed');
        });

        it('requiredPermissions needs all permissions; requiredGroups any group', async () => {
            const h = new CliTestHarness();
            const deploy = proc('deploy', { requiredPermissions: ['deploy:run'] });
            const both = proc('both', { requiredPermissions: ['deploy:run', 'deploy:rollback'] });
            const ops = proc('ops', { requiredGroups: ['ops', 'dev'] });
            const admins = proc('admins', { requiredGroups: ['admin'] });
            h.registerProcessors([deploy, both, ops, admins]);
            h.registerService(ICliAuthorizationService_TOKEN, authorization(ALICE));

            await h.execute('deploy');
            const r1 = await h.execute('both');
            await h.execute('ops');
            const r2 = await h.execute('admins');
            expect([deploy.runs, both.runs, ops.runs, admins.runs]).toEqual([1, 0, 1, 0]);
            expect(r1.stderr.join()).toContain('both: permission denied (requires deploy:rollback)');
            expect(r2.stderr.join()).toContain('admins: permission denied (requires group: admin)');
        });

        it('wildcard * satisfies groups and permissions', async () => {
            const h = new CliTestHarness();
            const x = proc('x', { requiredGroups: ['ops'], requiredPermissions: ['a:b'] });
            h.registerProcessor(x);
            h.registerService(ICliAuthorizationService_TOKEN, authorization({ ...ALICE, groups: ['admin'], permissions: ['*'] }));
            await h.execute('x');
            expect(x.runs).toBe(1);
        });

        it('guards also protect commands reached through chaining and pipes', async () => {
            const h = new CliTestHarness();
            const open = proc('open');
            const secret = proc('secret', { requiredPermissions: ['top:secret'] });
            h.registerProcessors([open, secret]);
            h.registerService(ICliAuthorizationService_TOKEN, authorization(ALICE));
            await h.execute('open && secret');
            await h.execute('open ; secret');
            await h.execute('open | secret');
            expect(secret.runs).toBe(0);
        });
    });

    it('CliAccessDeniedError thrown by a command prints only its message', async () => {
        const h = new CliTestHarness();
        h.registerProcessor(proc('read', undefined, () => {
            throw new CliAccessDeniedError('read: /secret: Permission denied');
        }));
        const r = await h.execute('read');
        expect(r.stderr.join('\n')).toContain('read: /secret: Permission denied');
        expect(r.stderr.join('\n')).not.toContain('Error executing command');
    });

    it('module permissions are registered at boot', async () => {
        const h = new CliTestHarness();
        const registry = h.services.get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)!;
        const boot = new CliBoot(h.registry, h.services);
        const context: any = {
            services: h.services,
            logger: { info() {}, warn() {}, error() {} },
            translator: { addTranslations() {} },
            writer: { writeWarning() {} },
        };
        await (boot as any).bootModule(
            {
                name: 'deploy-module',
                apiVersion: 3,
                version: '1.0.0',
                description: 'x',
                permissions: [{ name: 'deploy:run', description: 'Run deployments' }],
                processors: [],
            },
            context,
        );
        expect(registry.get('DEPLOY:RUN')).toEqual({ name: 'deploy:run', description: 'Run deployments', module: 'deploy-module' });
    });

    it('sub-commands added by an extending module inherit the access rules of the extended command', async () => {
        const h = new CliTestHarness();
        const boot = new CliBoot(h.registry, h.services);
        const context: any = {
            services: h.services,
            logger: { info() {}, warn() {}, error() {} },
            translator: { addTranslations() {} },
            writer: { writeWarning() {} },
        };
        const status = proc('status');
        const deploy: any = { ...proc('deploy', { requiredPermissions: ['deploy:run'] }), processors: [status] };
        const rollback = proc('rollback');
        const extension: any = { ...proc('deploy'), extendsProcessor: true, processors: [rollback] };
        const mod = (name: string, processors: any[]) => ({ name, apiVersion: 3, version: '1.0.0', description: name, processors });
        await (boot as any).bootModule(mod('deploy-module', [deploy]), context);
        await (boot as any).bootModule(mod('deploy-extension', [extension]), context);

        h.registerService(ICliAuthorizationService_TOKEN, authorization({ ...ALICE, permissions: [] }));
        const r1 = await h.execute('deploy status');
        const r2 = await h.execute('deploy rollback');
        expect([status.runs, rollback.runs]).toEqual([0, 0]);
        expect(r1.stderr.join()).toContain('permission denied');
        expect(r2.stderr.join()).toContain('permission denied');
    });

    describe('cliEvaluateAccess (rwx)', () => {
        const file = { ownership: { uid: 'alice', gid: 'dev' }, permissions: 'rw-r-----' };
        it('owner / group / other bits', () => {
            expect(cliEvaluateAccess(ALICE, file, 'write')).toBeTrue();
            const bob = { id: '2', name: 'bob', groups: ['dev'], permissions: [] };
            expect(cliEvaluateAccess(bob, file, 'read')).toBeTrue();
            expect(cliEvaluateAccess(bob, file, 'write')).toBeFalse();
            const eve = { id: '3', name: 'eve', groups: [], permissions: [] };
            expect(cliEvaluateAccess(eve, file, 'read')).toBeFalse();
            expect(cliEvaluateAccess(undefined, file, 'read')).toBeFalse();
        });
        it('bypass permissions and unowned resources', () => {
            const eve = { id: '3', name: 'eve', groups: [], permissions: ['files:admin'] };
            expect(cliEvaluateAccess(eve, file, 'write', ['files:admin'])).toBeTrue();
            expect(cliEvaluateAccess(undefined, { permissions: 'rw-------' }, 'read')).toBeTrue();
        });
    });

    describe('range check without chunks (I1)', () => {
        function setup() {
            const h = new CliTestHarness();
            const boot: any = new CliBoot(h.registry, h.services);
            const calls = { semver: 0, reader: 0 };
            boot.rangeCheck = () => {
                calls.semver++;
                return Promise.reject(new Error('chunk'));
            };
            boot.rangeReader = () => {
                calls.reader++;
                return Promise.reject(new Error('chunk'));
            };
            const warnings: string[] = [];
            const context: any = {
                services: h.services,
                logger: { info() {}, warn() {}, error() {} },
                translator: { addTranslations() {} },
                writer: { writeWarning: (m: string) => warnings.push(m) },
            };
            const run = async (ranges: [string, string][]) => {
                await boot.bootModule(
                    {
                        name: 'm', apiVersion: 3, version: '1.0.0', description: 'm',
                        processors: ranges.map(([n, r]) => proc(n, { requiredCoreVersion: r } as any)),
                    },
                    context,
                );
                return h.registry.processors.map((p) => p.command);
            };
            return { run, calls, warnings };
        }
        const [major] = CORE_VERSION.split('.').map(Number);

        it('common range shapes are answered eagerly: no semver, no reader chunk', async () => {
            const { run, calls, warnings } = setup();
            const registered = await run([
                ['caret', `^${major}.0.0`],
                ['tilde-old', `~0.0.1`],
                ['gte', `>=0.0.1`],
                ['major-only', `${major}`],
                ['too-new-caret', `^${major + 1}.0.0`],
                ['too-new-gte', `>=${major + 1}.0.0`],
            ]);
            expect(registered).toEqual(['caret', 'gte', 'major-only']);
            expect(calls).toEqual({ semver: 0, reader: 0 });
            expect(warnings.filter((w) => w.includes('version check')).length).toBe(0);
        });

        it('a wrong major or minor is refused eagerly (^<major-1>, ~<major>.<minor+1>): no chunk request', async () => {
            const { run, calls, warnings } = setup();
            const [, minor] = CORE_VERSION.split('.').map(Number);
            const registered = await run([
                ['old-caret', `^${major - 1}.0.0`],
                ['old-caret-short', `^${major - 1}`],
                ['newer-tilde', `~${major}.${minor + 1}`],
                ['ok-tilde', `~${major}.${minor}`],
                ['ok-caret', `^${major}.${minor}`],
            ]);
            expect(registered).toEqual(['ok-tilde', 'ok-caret']);
            expect(calls).toEqual({ semver: 0, reader: 0 });
            expect(warnings.filter((w) => w.includes('version check')).length).toBe(0);
        });

        it('a range only the reader can read is accepted, with one warning, when no chunk loads', async () => {
            const { run, warnings } = setup();
            const registered = await run([
                ['a', `>=${major}.0.0 <${major + 1}.0.0`],
                ['b', `^${major + 5}.0.0 || ^${major}.0.0`],
            ]);
            expect(registered).toEqual(['a', 'b']);
            expect(warnings.filter((w) => w.includes('could not be checked')).length).toBe(1);
        });
    });

    describe('when the version check cannot load (semver gone, the reader answers)', () => {
        it('checks the range without semver: upper bounds hold, an unparseable range is refused, one warning', async () => {
            const h = new CliTestHarness();
            const boot = new CliBoot(h.registry, h.services);
            boot.rangeCheck = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
            const warnings: string[] = [];
            const context: any = {
                services: h.services,
                logger: { info() {}, warn() {}, error() {} },
                translator: { addTranslations() {} },
                writer: { writeWarning: (m: string) => warnings.push(m) },
            };
            const [major] = CORE_VERSION.split('.').map(Number);
            const next = major + 1;
            const cases: [string, string, boolean][] = [
                ['fits-range', `>=${major}.0.0 <${next}.0.0`, true],
                ['fits-caret', `^${major}.0.0`, true],
                ['fits-minimum', `>=0.0.1`, true],
                ['fits-or', `^${next}.0.0 || ^${major}.0.0`, true],
                ['too-old-ceiling', `>=0.0.1 <${major}.0.0`, false],
                ['too-new', `>=${next}.0.0`, false],
                ['tight-caret', '^0.0.1', false],
                ['bad-range', 'not a range', false],
            ];
            const processors = cases.map(([name, range]) => proc(name, { requiredCoreVersion: range } as any));
            await (boot as any).bootModule(
                { name: 'm', apiVersion: 3, version: '1.0.0', description: 'm', processors },
                context,
            );
            const registered = h.registry.processors.map((p) => p.command);
            for (const [name, , fits] of cases) {
                expect(registered.includes(name)).withContext(name).toBe(fits);
            }
            expect(warnings.filter((w) => w.includes('version check')).length).toBe(0);
            expect(warnings.filter((w) => w.includes('requires cli-core') && w.includes('Skipping')).length).toBe(
                cases.filter((c) => !c[2]).length,
            );
        });
    });
});
