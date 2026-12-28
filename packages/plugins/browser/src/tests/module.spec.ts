import {
    cliEvaluateAccess,
    ICliAuthorizationService,
    ICliAuthorizationService_TOKEN,
    ICliCommandProcessor,
    ICliPermissionRegistry,
    ICliPermissionRegistry_TOKEN,
    ICliPrincipal,
    isLazyCommand,
} from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { browserModule } from '../lib/module';

const COMMANDS = ['capture', 'clipboard', 'eval', 'open', 'ping'];

function authorization(principal?: ICliPrincipal): ICliAuthorizationService {
    return {
        getPrincipal: () => principal,
        can: (perm) =>
            !!principal &&
            principal.permissions.some((p) => p === '*' || p === perm || (p.endsWith(':*') && perm.startsWith(p.slice(0, -1)))),
        canAccess: (resource, action, bypass) => cliEvaluateAccess(principal, resource, action, bypass),
    };
}

describe('browserModule', () => {
    let harness: CliTestHarness;

    beforeEach(() => {
        harness = new CliTestHarness();
        harness.registerProcessors(browserModule.processors ?? []);
    });

    it('is named after the package', () => {
        expect(browserModule.name).toBe('@qodalis/cli-browser');
    });

    it('offers exactly the browser commands', () => {
        const names = (browserModule.processors ?? []).map((p) => p.command).sort();
        expect(names).toEqual(COMMANDS);
    });

    it('registers every command as a stub that loads on first use', () => {
        for (const processor of browserModule.processors ?? []) {
            expect(isLazyCommand(processor)).withContext(processor.command).toBeTrue();
        }
    });

    it('keeps the aliases', () => {
        expect(harness.registry.findProcessor('js', [])?.command).toBe('eval');
        expect(harness.registry.findProcessor('pbcopy', [])?.command).toBe('clipboard');
        expect(harness.registry.findProcessor('export-output', [])?.command).toBe('capture');
    });

    describe('the system:eval permission', () => {
        it('is declared by the module, as the engine declared it', () => {
            expect(browserModule.permissions).toEqual([
                { name: 'system:eval', description: 'Evaluate JavaScript (eval, also requires allowEval)' },
            ]);
        });

        it('is registered when the module is', () => {
            const registry = harness.services.get<ICliPermissionRegistry>(ICliPermissionRegistry_TOKEN)!;
            registry.register(browserModule.permissions ?? [], browserModule.name);
            expect(registry.get('system:eval')).toEqual({
                name: 'system:eval',
                description: 'Evaluate JavaScript (eval, also requires allowEval)',
                module: '@qodalis/cli-browser',
            });
        });
    });

    describe('eval', () => {
        // The loaded commands are shared by every harness: the patch of one test must not reach the next
        let restore: (() => void) | undefined;
        afterEach(() => restore?.());

        /** Loads the real eval and gives its context the option `allowEval`. */
        async function loadEval(allowEval: boolean): Promise<ICliCommandProcessor> {
            const stub = harness.registry.findProcessor('eval', [])!;
            const real = await harness.registry.resolveProcessor(stub);
            const patched = real.processCommand;
            restore = () => (real.processCommand = patched);
            const original = patched!.bind(real);
            real.processCommand = async (command, context) => {
                (context as any).options = { allowEval };
                await original(command, context);
            };
            return real;
        }

        it('is disabled unless allowEval is set', async () => {
            await loadEval(false);
            const result = await harness.execute('eval 1+1');
            expect(result.stderr.join('\n')).toContain('eval is disabled by default for security');
        });

        it('evaluates when allowEval is set and no auth module is loaded', async () => {
            await loadEval(true);
            const result = await harness.execute('eval 1+1');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Output: 2');
        });

        it('is refused without the permission when an auth module is loaded', async () => {
            await loadEval(true);
            harness.registerService(
                ICliAuthorizationService_TOKEN,
                authorization({ id: '1', name: 'alice', groups: [], permissions: [] }),
            );
            const result = await harness.execute('eval 1+1');
            expect(result.output).not.toContain('Output: 2');
            expect(result.stderr.join('\n')).toContain('eval: permission denied (requires system:eval)');
        });

        it('runs with the permission when an auth module is loaded', async () => {
            await loadEval(true);
            harness.registerService(
                ICliAuthorizationService_TOKEN,
                authorization({ id: '1', name: 'alice', groups: [], permissions: ['system:eval'] }),
            );
            const result = await harness.execute('eval 1+1');
            expect(result.stderr).toEqual([]);
            expect(result.output).toContain('Output: 2');
        });
    });

    it('open reports a blocked pop-up', async () => {
        spyOn(window, 'open').and.returnValue(null);
        const result = await harness.execute('open example.com');
        expect(window.open).toHaveBeenCalledWith('https://example.com', '_blank');
        expect(result.stderr.join('\n')).toContain('Failed to open URL');
    });

    it('open opens a URL in a new tab', async () => {
        spyOn(window, 'open').and.returnValue({} as Window);
        const result = await harness.execute('open https://example.com');
        expect(result.stderr).toEqual([]);
        expect(result.output).toContain('Opened');
    });

    it('clipboard copy writes the text', async () => {
        const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
        const result = await harness.execute('clipboard copy hello');
        expect(write).toHaveBeenCalledWith('hello');
        expect(result.output).toContain('Copied to clipboard');
    });

    it('ping needs a host', async () => {
        const result = await harness.execute('ping');
        expect(result.stderr.join('\n')).toContain('ping: missing host operand');
    });

    it('capture is a registered command that loads on first use', async () => {
        const stub = harness.registry.findProcessor('capture', [])!;
        const real = await harness.registry.resolveProcessor(stub);
        expect(isLazyCommand(real)).toBeFalse();
        expect(real.command).toBe('capture');
    });

    it('replaces the stubs with the real commands after the first use', async () => {
        await harness.execute('ping');
        for (const name of COMMANDS) {
            const processor = harness.registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });
});
