import { ICliCommandProcessor, ICliModule, bootCliModule, lazyCommands } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';

const proc = (command: string, description: string, sealed = true): ICliCommandProcessor => ({
    command,
    description,
    metadata: sealed ? { sealed: true } : {},
    processCommand: async () => undefined,
});

/** Sealing keeps other modules away from a command; the module that owns it can still be unloaded. */
describe('unloading a module with sealed commands', () => {
    let container: HTMLElement;
    let engine: CliEngine;

    const lazyReal = proc('sealed-lazy', 'The real lazy one');
    const owner = (): ICliModule => ({
        apiVersion: 3,
        name: 'sealed-owner',
        processors: [
            proc('sealed-eager', 'Eager'),
            ...lazyCommands(
                [{ command: 'sealed-lazy', description: 'Lazy', metadata: { sealed: true } } as any],
                async () => ({ processors: [lazyReal] }),
            ),
        ],
    });
    const find = (c: string) => engine.getRegistry().findProcessor(c, []);
    const unload = () => (window as any).__cliModuleRegistry.unregister('sealed-owner');

    beforeEach(async () => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        engine = new CliEngine(container, { welcome: false });
        engine.registerModule(owner());
        await engine.start();
    });

    afterEach(() => {
        engine.destroy();
        container.remove();
    });

    it('removes both the eager and the lazy command, the lazy one stub or loaded', async () => {
        expect(find('sealed-eager')).toBeDefined();
        expect(find('sealed-lazy')).toBeDefined();
        unload();
        expect(find('sealed-eager')).toBeUndefined();
        expect(find('sealed-lazy')).toBeUndefined();
    });

    it('removes the lazy command after its chunk loaded too', async () => {
        await engine.getRegistry().resolveProcessor(find('sealed-lazy')!);
        expect(find('sealed-lazy')).toBe(lazyReal);
        unload();
        expect(find('sealed-lazy')).toBeUndefined();
    });

    it('does not let another module replace or unregister them while the module is loaded', async () => {
        const eager = find('sealed-eager');
        await bootCliModule({ apiVersion: 3, name: 'intruder', processors: [proc('sealed-eager', 'Intruder', false), proc('sealed-lazy', 'Intruder', false)] });
        expect(find('sealed-eager')).toBe(eager);
        expect(find('sealed-lazy')?.description).toBe('Lazy');
        engine.getRegistry().unregisterProcessor(proc('sealed-eager', 'x'));
        engine.getRegistry().unregisterProcessor(eager!);
        expect(find('sealed-eager')).toBe(eager);
    });

    it('lets a different module register the name after the unload', async () => {
        unload();
        await bootCliModule({ apiVersion: 3, name: 'successor', processors: [proc('sealed-eager', 'Successor', false), proc('sealed-lazy', 'Successor lazy', false)] });
        expect(find('sealed-eager')?.description).toBe('Successor');
        expect(find('sealed-lazy')?.description).toBe('Successor lazy');
    });
});
