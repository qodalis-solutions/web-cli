import { isLazyCommand } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';
import { getAccelerator } from '../lib/wasm';

/** The commands of the core module that load their code on first use. */
const LAZY = ['pkg', 'configure', 'theme', 'font-size', 'snippet'];

/** The commands every session needs at the first prompt: they stay in the engine. */
const EAGER = [
    'help',
    'clear',
    'echo',
    'history',
    'version',
    'alias',
    'unalias',
    'export',
    'unset',
    'env',
    'test',
    'true',
    'false',
    'sleep',
    'hotkeys',
];

describe('the engine loads commands on first use', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });

    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
    });

    it('registers pkg, configure, theme, font-size and snippet as stubs after boot', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();
        const registry = engine.getRegistry();

        for (const name of LAZY) {
            const processor = registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeTrue();
        }
        for (const name of EAGER) {
            const processor = registry.findProcessor(name, []);
            expect(processor).withContext(name).toBeDefined();
            expect(isLazyCommand(processor!)).withContext(name).toBeFalse();
        }
    });

    it('keeps the stubs in help and loads the code when the command runs', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();

        await engine.execute('theme list');
        const registry = engine.getRegistry();
        expect(isLazyCommand(registry.findProcessor('theme', [])!)).toBeFalse();
        // The group arrives together: the other lazy commands are real now
        for (const name of LAZY) {
            expect(isLazyCommand(registry.findProcessor(name, [])!)).withContext(name).toBeFalse();
        }
    });

    describe('the wasm helper', () => {
        it('is scheduled on idle after the first prompt, not during boot', async () => {
            const scheduled = spyOn(window, 'requestIdleCallback').and.returnValue(7);
            let duringBoot: number | undefined;
            engine = new CliEngine(container, { welcome: false });
            engine.registerModule({
                apiVersion: 3,
                name: 'sees-boot',
                async onInit() {
                    duringBoot = scheduled.calls.count();
                },
            });
            await engine.start();

            expect(duringBoot).toBe(0);
            expect(scheduled).toHaveBeenCalledTimes(1);
        });

        it('is not loaded when the engine is destroyed before the browser is idle', async () => {
            spyOn(window, 'requestIdleCallback').and.returnValue(11);
            const cancelled = spyOn(window, 'cancelIdleCallback');
            engine = new CliEngine(container, { welcome: false });
            await engine.start();

            engine.destroy();
            engine = undefined;
            expect(cancelled).toHaveBeenCalledWith(11);
        });

        it('leaves the JavaScript path serving until it is ready', () => {
            expect(getAccelerator().prefixMatch(['alpha', 'alto', 'beta'], 'al')).toEqual(['alpha', 'alto']);
        });
    });
});
