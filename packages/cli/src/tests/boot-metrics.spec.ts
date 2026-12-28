import { ICliBootMetrics_TOKEN, ICliDiagnostics_TOKEN } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';

describe('CliEngine boot metrics', () => {
    let container: HTMLElement;
    let engine: CliEngine | undefined;

    beforeEach(() => {
        localStorage.clear();
        performance.clearMarks('qcli:boot:start');
        performance.clearMarks('qcli:boot:prompt');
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

    it('measures the time to the first prompt and every boot step', async () => {
        engine = new CliEngine(container);
        expect(engine.bootMetrics).toBeUndefined();

        await engine.start();

        const metrics = engine.bootMetrics!;
        expect(typeof metrics.timeToPromptMs).toBe('number');
        expect(metrics.timeToPromptMs).toBeGreaterThanOrEqual(0);
        expect(metrics.steps.length).toBeGreaterThan(0);

        for (const step of metrics.steps) {
            expect(step.name.length).toBeGreaterThan(0);
            expect(step.ms).toBeGreaterThanOrEqual(0);
        }
        const total = metrics.steps.reduce((sum, s) => sum + s.ms, 0);
        // Steps are timed with whole-millisecond Date.now(), the span with
        // fractional performance marks: allow 2 ms for the rounding
        expect(total).toBeLessThanOrEqual(metrics.timeToPromptMs + 2);

        expect(performance.getEntriesByName('qcli:boot:start').length).toBe(1);
        expect(performance.getEntriesByName('qcli:boot:prompt').length).toBe(1);
    });

    it('clears its performance marks on destroy, so remounted engines do not pile them up', async () => {
        for (let i = 0; i < 2; i++) {
            const e = new CliEngine(container);
            await e.start();
            expect(e.bootMetrics).toBeDefined();
            e.destroy();
        }
        expect(performance.getEntriesByName('qcli:boot:start').length).toBe(0);
        expect(performance.getEntriesByName('qcli:boot:prompt').length).toBe(0);
    }, 20_000);

    it('names every step, with two modules booted', async () => {
        engine = new CliEngine(container, { welcome: false });
        engine.registerModules([
            { apiVersion: 3, name: 'boot-metrics-a' },
            { apiVersion: 3, name: 'boot-metrics-b' },
        ]);
        await engine.start();

        const names = engine.bootMetrics!.steps.map((s) => s.name);
        expect(names).toContain('Setting up boot-metrics-a');
        expect(names).toContain('Setting up boot-metrics-b');
        expect(new Set(names).size).toBe(names.length);
    });

    it('records the first prompt before the after-boot hooks that follow it', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let seen:
            | { metrics: unknown; marks: number }
            | undefined;

        engine = new CliEngine(container);
        engine.registerModule({
            apiVersion: 3,
            name: 'slow-after-boot',
            async onAfterBoot() {
                seen = {
                    metrics: engine!.bootMetrics,
                    marks: performance.getEntriesByName('qcli:boot:prompt')
                        .length,
                };
                await gate;
            },
        });

        const started = engine.start();
        const deadline = Date.now() + 4000;
        while (!seen && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 10));
        }
        expect(seen).toBeDefined();
        // The hook has not resolved yet, the prompt is already counted
        expect(seen!.metrics).toBeDefined();
        expect(seen!.marks).toBe(1);

        release();
        await started;
        expect(performance.getEntriesByName('qcli:boot:prompt').length).toBe(1);
    });

    it('is provided under ICliBootMetrics_TOKEN', async () => {
        engine = new CliEngine(container);
        await engine.start();

        const provider = engine
            .getContext()
            .services.getRequired(ICliBootMetrics_TOKEN);
        expect(provider.bootMetrics).toBe(engine.bootMetrics);
    });

    it('gives the time to prompt to the diagnostics, which the debug command prints', async () => {
        engine = new CliEngine(container, { welcome: false });
        await engine.start();

        const diagnostics = engine.getContext().services.getRequired(ICliDiagnostics_TOKEN);
        expect(diagnostics.collect().timeToPromptMs).toBe(engine.bootMetrics!.timeToPromptMs);
    });
});
