import { writeLookCache } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';

describe('CliEngine look option', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.removeItem('qodalis-cli:look');
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
    });
    afterEach(() => {
        engine?.destroy();
        engine = undefined;
        container.remove();
        localStorage.removeItem('qodalis-cli:look');
    });

    const start = async (options: Record<string, unknown> = {}) => {
        engine = new CliEngine(container, { welcome: false, ...options });
        await engine.start();
        return engine;
    };

    it('is modern when neither the host nor the user chose one', async () => {
        const e = await start();
        expect(e.look).toBe('modern');
        expect(e.getContext().options?.look).toBe('modern');
    });

    it('takes the host look', async () => {
        const e = await start({ look: 'legacy' });
        expect(e.look).toBe('legacy');
        expect(e.getContext().options?.look).toBe('legacy');
    });

    it('lets the cached look of the user win over the host look', async () => {
        writeLookCache('modern');
        const e = await start({ look: 'legacy' });
        expect(e.look).toBe('modern');
        expect(e.getContext().options?.look).toBe('modern');
    });

    it('does not change the options object of the host', async () => {
        const options = { welcome: false as const };
        engine = new CliEngine(container, options);
        await engine.start();
        expect((options as any).look).toBeUndefined();
    });
});
