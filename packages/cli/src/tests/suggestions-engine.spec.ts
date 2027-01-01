import { CliEngine } from '../lib/engine/cli-engine';

describe('Suggestions on real engines', () => {
    const engines: CliEngine[] = [];
    const containers: HTMLElement[] = [];

    const start = async () => {
        const container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        containers.push(container);
        const engine = new CliEngine(container, { welcome: false });
        await engine.start();
        engines.push(engine);
        return { engine, container };
    };
    const listbox = (c: HTMLElement) => c.querySelector('[role=listbox]');
    const until = async (test: () => boolean) => {
        for (let i = 0; i < 60 && !test(); i++) {
            await new Promise((r) => setTimeout(r, 50));
        }
    };

    afterEach(() => {
        engines.splice(0).forEach((e) => e.destroy());
        containers.splice(0).forEach((c) => c.remove());
    });

    it('S4: each engine has its own overlay and destroy removes only its own', async () => {
        const a = await start();
        const b = await start();
        for (const { engine } of [a, b]) {
            const ctx = engine.getContext() as any;
            await ctx.handleTerminalData('h');
            await ctx.handleTerminalData('e');
        }
        await until(() => !!listbox(a.container) && !!listbox(b.container));
        expect(listbox(a.container)).not.toBeNull();
        expect(listbox(b.container)).not.toBeNull();
        expect(a.container.querySelectorAll('[role=listbox]').length).toBe(1);
        a.engine.destroy();
        expect(listbox(a.container)).toBeNull();
        expect(listbox(b.container)).not.toBeNull();
    });
});
