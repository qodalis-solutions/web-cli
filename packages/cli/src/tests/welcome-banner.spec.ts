import {
    welcomeModule,
    welcomeChunks,
    wrapWelcomeLine,
} from '../lib/services/cli-welcome-message';
import { getCliNameArt } from '../lib/constants';
import { LIBRARY_VERSION } from '../lib/version';

/** The text without the stub's colour markers and without ANSI codes */
const plain = (s: string) =>
    s.replace(/<[^>]*>|<\/>/g, '').replace(/\x1b\[[0-9;]*m/g, '');

describe('welcome banner', () => {
    const key = 'cliWelcomeMessageLastDisplayed';
    const original = { ...welcomeChunks };
    let saved: string | null;

    beforeEach(() => {
        saved = localStorage.getItem(key);
        localStorage.removeItem(key);
    });
    afterEach(() => {
        Object.assign(welcomeChunks, original);
        saved === null
            ? localStorage.removeItem(key)
            : localStorage.setItem(key, saved);
    });

    const boot = async (
        options: Record<string, unknown>,
        cols = 80,
        config: Record<string, unknown> = {},
    ) => {
        const written: string[] = [];
        const context: any = {
            options,
            services: { get: () => undefined },
            writer: {
                wrapInColor: (text: string, color: string) =>
                    `<${color}>${text}</>`,
            },
            terminal: {
                cols,
                write: (s: string) => written.push(s),
                writeln: (s: string) => written.push(s + '\r\n'),
            },
            showPrompt: jasmine.createSpy('showPrompt'),
        };
        await welcomeModule.configure(config).onAfterBoot!(context);
        return { written, context };
    };

    // the lines of the 3.6.0 banner, colour markers from the stub writer above
    const legacyLines = (cols: number, name = 'Web CLI') => [
        `🚀 Welcome to ${name} [Version <\x1b[32m>${LIBRARY_VERSION}</>]`,
        `(c) ${new Date().getFullYear()} Qodalis Solutions. All rights reserved.`,
        getCliNameArt(cols),
        '',
        `📖 <\x1b[32m>Documentation:</> https://cli.qodalis.com/docs/`,
        '',
        `💡 Type <\x1b[36m>'help'</> to see available commands`,
        '',
    ];

    describe('modern (default)', () => {
        it('is one line: name, version and a hint', async () => {
            const { written, context } = await boot({});
            const lines = written.join('').split('\r\n');
            const visible = lines.filter((l) => plain(l).trim() !== '');
            expect(visible.length).toBe(1);
            expect(plain(visible[0])).toBe(
                `Qodalis CLI ${LIBRARY_VERSION} · type help to start`,
            );
            const text = written.join('');
            expect(text).not.toContain('Welcome');
            expect(text).not.toContain('(c)');
            expect(text).not.toContain('Documentation');
            expect(written[written.length - 1]).toBe('\r\n');
            expect(context.showPrompt).toHaveBeenCalled();
        });

        it('uses the host name', async () => {
            const { written } = await boot({ branding: { name: 'Acme' } });
            expect(plain(written[0]).startsWith('Acme ')).toBeTrue();
        });

        it('wraps at words on a 20 column terminal: at most three lines, each within the width', async () => {
            const { written } = await boot({}, 20);
            const lines = written
                .join('')
                .split('\r\n')
                .map((l) => plain(l))
                .filter((l) => l.trim() !== '');
            expect(lines.length).toBeLessThanOrEqual(3);
            lines.forEach((l) =>
                expect(Array.from(l).length).toBeLessThanOrEqual(20),
            );
        });
    });

    describe('legacy', () => {
        it('writes exactly the lines of 3.6.0', async () => {
            const { written } = await boot({ look: 'legacy' });
            expect(written).toEqual(legacyLines(80).map((l) => l + '\r\n'));
        });

        it('wraps every line but the art on a narrow terminal (30 columns)', async () => {
            const { written } = await boot({ look: 'legacy' }, 30);
            const expected = legacyLines(30).flatMap((line) =>
                line === getCliNameArt(30) ? [line] : wrapWelcomeLine(line, 30),
            );
            expect(expected.length).toBeGreaterThan(8);
            expect(written).toEqual(expected.map((l) => l + '\r\n'));
        });

        it('keeps the host name in the first line and as the art', async () => {
            const { written } = await boot({
                look: 'legacy',
                branding: { name: 'Acme' },
            });
            expect(written[0]).toContain('Welcome to Acme [Version');
            expect(written[2]).toBe('\n  Acme\n\r\n');
        });

        it('writes the modern line when the chunk does not load', async () => {
            welcomeChunks.legacy = () => Promise.reject(new Error('offline'));
            const { written } = await boot({ look: 'legacy' });
            const text = plain(written.join(''));
            expect(text).toContain(
                `Qodalis CLI ${LIBRARY_VERSION} · type help to start`,
            );
            expect(text).not.toContain('Welcome to');
        });
    });

    for (const look of ['modern', 'legacy']) {
        it(`writes a custom message as it is (${look})`, async () => {
            const { written } = await boot({ look }, 80, { message: 'hi' });
            expect(written).toEqual(['hi\r\n']);
        });
    }
});
