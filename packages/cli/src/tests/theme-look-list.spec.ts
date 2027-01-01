import type { CliLook } from '@qodalis/cli-core';
import { CliThemeCommandProcessor } from '../lib/processors/theme/cli-theme-command-processor';
import { themeInfos } from '../lib/processors/theme/theme-data';
import { CliThemeNameCompletionProvider } from '../lib/completion/cli-theme-name-completion-provider';

const LEGACY_BLACK = '48;2;13;17;23m';
const MODERN_BLACK = '48;2;27;34;48m';

function ctx(look: CliLook, state: Record<string, unknown> = {}, labels: string[] = []) {
    const lines: string[] = [];
    const terminal = { options: { theme: {} }, element: document.createElement('div') } as any;
    const context = {
        signal: { aborted: false },
        spinner: { hide: () => undefined },
        options: { look },
        terminal: { ...terminal, cols: 120 },
        writer: {
            writeError: jasmine.createSpy('writeError'),
            writeSuccess: jasmine.createSpy('writeSuccess'),
            writeInfo: () => undefined,
            writeln: (t = '') => lines.push(t),
            write: () => undefined,
            wrapInColor: (t: string) => t,
        },
        process: { exit: jasmine.createSpy('exit') },
        reader: { readSelect: (_q: string, options: { label: string }[]) => (labels.push(...options.map((o) => o.label)), Promise.resolve(undefined)) },
        state: { getState: () => state, updateState: () => undefined, persist: () => Promise.resolve() },
    } as any;
    return { context, lines, terminal: context.terminal };
}

const sub = (name: string) => new CliThemeCommandProcessor().processors!.find((p) => p.command === name)!;
const run = (name: string, context: any, value?: string, positionals?: string[]) =>
    sub(name).processCommand!({ command: name, value, positionals, args: {}, data: {} } as any, context);

describe('theme command under the look option', () => {
    for (const look of ['modern', 'legacy'] as const) {
        it(`theme list shows the ${look} palette for default and the legacy rows only under modern`, async () => {
            const { context, lines } = ctx(look);
            await run('list', context);
            const defaultRow = lines.find((l) => /\sdefault\s/.test(l))!;
            expect(defaultRow).toContain(look === 'legacy' ? LEGACY_BLACK : MODERN_BLACK);
            expect(lines.some((l) => /\slegacy\s/.test(l))).toBe(look === 'modern');
            expect(lines.some((l) => /\slegacyLight\s/.test(l))).toBe(look === 'modern');
        });
    }

    it('theme search uses the legacy palette for default under legacy', async () => {
        const { context, lines } = ctx('legacy');
        await run('search', context, 'default');
        expect(lines.find((l) => /\sdefault\s/.test(l))).toContain(LEGACY_BLACK);
    });

    it('theme random that draws default applies the 3.6 palette under legacy', async () => {
        const first = ctx('legacy');
        await run('list', first.context);
        const dark = Object.entries(themeInfos)
            .filter(([n, i]) => i.category === 'dark' && n !== 'legacy')
            .map(([n]) => n);
        spyOn(Math, 'random').and.returnValue((dark.indexOf('default') + 0.5) / dark.length);
        const { context, terminal } = ctx('legacy');
        await run('random', context, undefined, ['dark']);
        expect(context.writer.writeSuccess).toHaveBeenCalledWith('Random theme "default" applied');
        expect(terminal.options.theme.background).toBe('#070b14');
    });

    it('theme list marks default active under legacy when legacy is saved, and legacy under modern', async () => {
        const legacyLook = ctx('legacy', { selectedTheme: 'legacy' });
        await run('list', legacyLook.context);
        expect(legacyLook.lines.find((l) => /\sdefault\s/.test(l))).toContain('(active)');
        const modernLook = ctx('modern', { selectedTheme: 'legacy' });
        await run('list', modernLook.context);
        expect(modernLook.lines.find((l) => /\slegacy\s/.test(l))).toContain('(active)');
        expect(modernLook.lines.find((l) => /\sdefault\s/.test(l))).not.toContain('(active)');
    });

    it('the interactive picker of theme apply hides the legacy rows under legacy only', async () => {
        const labels: string[][] = [];
        for (const look of ['modern', 'legacy'] as const) {
            const offered: string[] = [];
            await run('apply', ctx(look, {}, offered).context);
            labels.push(offered);
        }
        expect(labels[0]).toContain('legacy');
        expect(labels[1]).not.toContain('legacy');
        expect(labels[1]).not.toContain('legacyLight');
        expect(labels[1]).toContain('default');
    });

    it('name completion leaves out legacy and legacyLight under legacy only', () => {
        const complete = (look: CliLook) =>
            new CliThemeNameCompletionProvider(look).getCompletions({
                input: 'theme apply ',
                cursor: 12,
                token: '',
                tokenStart: 12,
                tokenIndex: 2,
                tokens: ['theme', 'apply', ''],
            });
        expect(complete('modern')).toContain('legacy');
        expect(complete('modern')).toContain('legacyLight');
        expect(complete('legacy')).not.toContain('legacy');
        expect(complete('legacy')).not.toContain('legacyLight');
        expect(complete('legacy')).toContain('default');
    });
});
