import { BehaviorSubject } from 'rxjs';
import { map } from 'rxjs/operators';
import { DefaultTheme } from '@qodalis/cli-core';
import { applySavedTheme, cancelThemeRequests, savedThemeSource } from '../lib/services/cli-theme-restore';
import { CliThemeCommandProcessor } from '../lib/processors/theme/cli-theme-command-processor';

function terminalWith(state: Record<string, any>) {
    const state$ = new BehaviorSubject(state);
    const container = document.createElement('div');
    container.className = 'terminal-container';
    const element = document.createElement('div');
    container.appendChild(element);
    return {
        terminal: { options: { theme: DefaultTheme }, element, container } as any,
        state: { getState: () => state$.value, select: (fn: any) => state$.pipe(map(fn)) } as any,
    };
}

describe('built-in themes load on demand at boot', () => {
    const original = { ...savedThemeSource };
    afterEach(() => Object.assign(savedThemeSource, original));

    it('a user on the default theme loads nothing', async () => {
        const load = jasmine.createSpy('load').and.returnValue(Promise.resolve());
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = load as any;
        const { terminal, state } = terminalWith({ selectedTheme: 'default' });
        await applySavedTheme(terminal, state, false);
        expect(load).not.toHaveBeenCalled();
    });

    it('a saved non-default theme is on the terminal when the step ends (no flash of the default)', async () => {
        const nord = { background: '#2e3440', foreground: '#d8dee9' };
        let loaded = false;
        savedThemeSource.isLoaded = () => loaded;
        savedThemeSource.load = (async () => {
            await Promise.resolve();
            loaded = true;
            return {} as any;
        }) as any;
        savedThemeSource.themes = () => (loaded ? { nord } : {}) as any;
        const { terminal, state } = terminalWith({ selectedTheme: 'nord' });
        await applySavedTheme(terminal, state, false);
        expect(terminal.options.theme).toEqual(jasmine.objectContaining(nord));
    });

    it('a chunk that fails to load keeps the default theme and warns once', async () => {
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = () => Promise.reject(new Error('offline'));
        savedThemeSource.themes = () => ({});
        const warn = jasmine.createSpy('warn');
        const { terminal, state } = terminalWith({ selectedTheme: 'nord' });
        await applySavedTheme(terminal, state, false, warn);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.calls.mostRecent().args[0]).toContain('offline');
        expect(terminal.options.theme).toBe(DefaultTheme);
    });
});

describe('theme command', () => {
    const original = { ...savedThemeSource };
    afterEach(() => Object.assign(savedThemeSource, original));

    function ctx(aborted = false) {
        return {
            signal: { aborted },
            spinner: { hide: () => undefined },
            writer: { writeError: jasmine.createSpy('writeError'), writeln: () => undefined, write: () => undefined, wrapInColor: (t: string) => t },
            process: { exit: jasmine.createSpy('exit') },
            state: { getState: () => ({}) },
        } as any;
    }
    const sub = (name: string) => new CliThemeCommandProcessor().processors!.find((p) => p.command === name)!;

    it('loads no theme data when it is created (the other commands of its chunk do not fetch it)', async () => {
        const load = jasmine.createSpy('load').and.returnValue(Promise.resolve({ themes: {}, infos: {} }));
        savedThemeSource.load = load as any;
        new CliThemeCommandProcessor();
        expect(load).not.toHaveBeenCalled();
    });

    it('a chunk that cannot load prints a load error and exits 1 (not "Theme not found")', async () => {
        savedThemeSource.load = () => Promise.reject(new Error('offline'));
        for (const name of ['list', 'apply', 'preview', 'search', 'random']) {
            const c = ctx();
            await sub(name).processCommand!({ command: name, value: 'nord', args: {}, data: {} } as any, c);
            expect(c.writer.writeError).toHaveBeenCalledWith(jasmine.stringMatching(/Could not load the themes: offline/));
            expect(c.process.exit).toHaveBeenCalledWith(1, { silent: true });
        }
    });

    it('prints nothing when the user pressed Ctrl+C meanwhile', async () => {
        savedThemeSource.load = () => Promise.reject(new Error('offline'));
        const c = ctx(true);
        await sub('list').processCommand!({ command: 'list', args: {}, data: {} } as any, c);
        expect(c.writer.writeError).not.toHaveBeenCalled();
        expect(c.process.exit).not.toHaveBeenCalled();
    });
});

describe('a newer theme request wins over a load that finishes late', () => {
    const original = { ...savedThemeSource };
    afterEach(() => Object.assign(savedThemeSource, original));

    it('a saved theme that loads after the state went back to the default does not paint', async () => {
        let release!: () => void;
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        savedThemeSource.themes = () => ({ nord: { background: '#2e3440' } }) as any;
        const state$ = new BehaviorSubject<Record<string, any>>({ selectedTheme: 'nord' });
        const { terminal } = terminalWith({});
        const state = { getState: () => state$.value, select: (fn: any) => state$.pipe(map(fn)) } as any;
        const first = applySavedTheme(terminal, state, true);
        state$.next({});
        await applySavedTheme(terminal, state, true);
        release();
        await first;
        expect(terminal.options.theme).not.toEqual(jasmine.objectContaining({ background: '#2e3440' }));
    });

    it('nothing paints once the terminal is gone', async () => {
        let release!: () => void;
        savedThemeSource.isLoaded = () => false;
        savedThemeSource.load = (() => new Promise<void>((r) => (release = r))) as any;
        savedThemeSource.themes = () => ({ nord: { background: '#2e3440' } }) as any;
        const { terminal, state } = terminalWith({ selectedTheme: 'nord' });
        const pending = applySavedTheme(terminal, state, false);
        cancelThemeRequests(terminal);
        release();
        await pending;
        expect(terminal.options.theme).toBe(DefaultTheme);
    });
});
