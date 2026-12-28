import { PLUGINS } from '../../../../data/plugins';
import { MODULE_MAP, resolveTryItModules } from './plugin-detail.component';

describe('plugin detail Try It terminals', () => {
    it('boot every dependency of their modules', () => {
        const problems: string[] = [];
        for (const plugin of PLUGINS) {
            const modules = resolveTryItModules(plugin);
            if (modules.length === 0) continue;
            const names = modules.map((m) => m.name);
            for (const dep of modules[0].dependencies ?? []) {
                if (!names.includes(dep)) {
                    problems.push(
                        `${plugin.id} needs ${dep} but its Try It boots only ${names.join(', ')}`,
                    );
                }
            }
        }
        expect(problems).toEqual([]);
    });

    it('name only modules that exist in the module map', () => {
        for (const plugin of PLUGINS) {
            for (const dep of plugin.tryItDeps ?? []) {
                expect(MODULE_MAP[dep]).withContext(`${plugin.id}: ${dep}`).toBeDefined();
            }
        }
    });

    it('give the server plugin a Try It terminal', () => {
        const server = PLUGINS.find((p) => p.id === 'server')!;
        expect(resolveTryItModules(server).length).toBeGreaterThan(0);
    });
});
