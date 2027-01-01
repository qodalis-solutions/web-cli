import {
    initializeTerminal,
    openTerminalLink,
} from '../lib/engine/cli-terminal-setup';
import { overlayChunks } from '../lib/input/command-line-mode';
import { OverlayAddon } from '../lib/addons';
import * as api from '../public-api';

describe('terminal links', () => {
    let open: jasmine.Spy;
    const click = () => new MouseEvent('click');

    beforeEach(() => {
        open = spyOn(window, 'open');
    });

    describe('openTerminalLink', () => {
        it('opens http, https and mailto in a new tab without opener or referrer', () => {
            for (const uri of [
                'https://example.com',
                'http://example.com/a?b=c',
                'mailto:a@b.c',
                'HTTPS://EXAMPLE.COM',
            ]) {
                open.calls.reset();
                openTerminalLink(click(), uri);
                expect(open).toHaveBeenCalledOnceWith(
                    uri,
                    '_blank',
                    'noopener,noreferrer',
                );
            }
        });

        it('ignores every other scheme (Review Focus 4)', () => {
            for (const uri of [
                'javascript:alert(1)',
                'data:text/html,<script>alert(1)</script>',
                'file:///x',
                'vbscript:msgbox(1)',
                ' javascript:alert(1)',
                'JaVaScRiPt:alert(1)',
                '\tjavascript:alert(1)',
                'ftp://example.com',
                '',
            ]) {
                openTerminalLink(click(), uri);
            }
            expect(open).not.toHaveBeenCalled();
        });
    });

    describe('an initialized terminal', () => {
        let host: HTMLElement;
        let result: ReturnType<typeof initializeTerminal>;

        beforeEach(() => {
            host = document.createElement('div');
            host.style.cssText = 'width:800px;height:400px;position:relative';
            document.body.appendChild(host);
        });
        afterEach(() => {
            result?.terminal.dispose();
            host.remove();
        });

        const tip = () => host.querySelector('[role=tooltip]') as HTMLElement | null;
        const until = async (c: () => boolean) => {
            const end = Date.now() + 2000;
            while (!c() && Date.now() < end) {
                await new Promise((r) => setTimeout(r, 10));
            }
        };

        it('uses the handler for OSC 8 links and no longer creates an OverlayAddon', () => {
            const activate = spyOn(OverlayAddon.prototype, 'activate');
            result = initializeTerminal(host, { allowProposedApi: true }, false);
            expect(result.terminal.options.linkHandler!.activate).toBe(
                openTerminalLink,
            );
            expect(activate).not.toHaveBeenCalled();
            expect(api.OverlayAddon).toBe(OverlayAddon);
        });

        it('shows the real target of a link in a tooltip and removes it on leave', async () => {
            result = initializeTerminal(host, { allowProposedApi: true }, false);
            const handler = result.terminal.options.linkHandler!;
            const range = {} as any;
            handler.hover!(
                new MouseEvent('mousemove', { clientX: 100, clientY: 100 }),
                'https://evil.example',
                range,
            );
            await until(() => !!tip());
            expect(tip()!.querySelector('.qd-link-host')!.textContent).toBe('evil.example');
            expect(tip()!.querySelector('.qd-link-rest')!.textContent).toBe('https://evil.example/');
            expect(tip()!.querySelectorAll('*').length).toBe(2);
            handler.leave!(new MouseEvent('mouseout'), 'https://evil.example', range);
            await until(() => !tip());
            expect(tip()).toBeNull();
        });

        it('lets OSC 8 links of any scheme reach the handler, which is the only gate', () => {
            result = initializeTerminal(host, { allowProposedApi: true }, false);
            const handler = result.terminal.options.linkHandler!;
            expect(handler.allowNonHttpProtocols).toBeTrue();
            handler.activate(click(), 'mailto:a@b.c', {} as any);
            expect(open).toHaveBeenCalledOnceWith(
                'mailto:a@b.c',
                '_blank',
                'noopener,noreferrer',
            );
            open.calls.reset();
            handler.activate(click(), 'javascript:alert(1)', {} as any);
            expect(open).not.toHaveBeenCalled();
        });

        const hover = async (uri: string) => {
            result = initializeTerminal(host, { allowProposedApi: true }, false);
            result.terminal.options.linkHandler!.hover!(
                new MouseEvent('mousemove', { clientX: 100, clientY: 100 }),
                uri,
                {} as any,
            );
            await until(() => !!tip());
            return tip()!;
        };

        it('puts the real host first in its own element (userinfo cannot hide it)', async () => {
            const t = await hover('https://bank.example.com.long-long-long-long@evil.example/path?x=1');
            const h = t.querySelector('.qd-link-host') as HTMLElement;
            expect(h.textContent).toBe('evil.example');
            expect(t.firstElementChild).toBe(h);
            expect(t.querySelector('.qd-link-rest')!.textContent).toContain('/path?x=1');
        });

        it('leaves bidi overrides and control characters out of the text', async () => {
            const t = await hover('https://example.com/a\u202eb\u2066c\u0007d');
            expect(t.textContent).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u0007]/);
        });

        it('removes zero-width and direction marks (R4)', async () => {
            const t = await hover('mailto:a\u200f@b.example');
            expect(t.textContent).toBe('a@b.example');
        });

        it('does not hide the recipients of a mailto link with a query or no address (R4)', async () => {
            const t = await hover('mailto:?to=evil@x.example');
            expect(t.textContent).toContain('evil@x.example');
        });

        it('shows the bcc recipient of a mailto link with an address (R4)', async () => {
            const t = await hover('mailto:a@b.example?bcc=c@d.example');
            expect(t.textContent).toContain('c@d.example');
            expect(t.textContent).toContain('a@b.example');
        });

        it('shows the raw uri, cleaned, when it is not a URL', async () => {
            const t = await hover('::\u202e bad\u0001');
            expect(t.textContent).toBe('::' + ' bad');
        });

        it('shows the punycode host of an IDN look-alike', async () => {
            const t = await hover('https://exаmple.com/');
            expect(t.querySelector('.qd-link-host')!.textContent).toBe('xn--exmple-4nf.com');
        });

        it('shows the address of a mailto link', async () => {
            const t = await hover('mailto:a@b.c');
            expect(t.querySelector('.qd-link-host')!.textContent).toBe('a@b.c');
        });

        it('copies the theme and font on every show', async () => {
            const t = await hover('https://example.com');
            result.terminal.options.theme = { background: '#101010', foreground: '#eeeeee' };
            result.terminal.options.fontFamily = 'Courier';
            result.terminal.options.linkHandler!.hover!(new MouseEvent('mousemove'), 'https://example.org', {} as any);
            await until(() => t.style.fontFamily.includes('Courier'));
            expect(t.style.fontFamily).toContain('Courier');
            expect(t.style.getPropertyValue('--_cli-overlay-text')).toBe('#eeeeee');
        });

        it('leaves no unhandled rejection when the hover resolves after dispose', async () => {
            const real = overlayChunks.suggestions;
            let release!: () => void;
            overlayChunks.suggestions = () =>
                new Promise((r) => {
                    release = () => r({ linkTip: () => { throw new Error('disposed'); } } as any);
                });
            const rejections: unknown[] = [];
            const on = (e: PromiseRejectionEvent) => { rejections.push(e.reason); e.preventDefault(); };
            window.addEventListener('unhandledrejection', on);
            try {
                result = initializeTerminal(host, { allowProposedApi: true }, false);
                result.terminal.options.linkHandler!.hover!(new MouseEvent('mousemove'), 'https://example.com', {} as any);
                result.terminal.dispose();
                release();
                await new Promise((r) => setTimeout(r, 100));
                expect(rejections).toEqual([]);
            } finally {
                window.removeEventListener('unhandledrejection', on);
                overlayChunks.suggestions = real;
            }
        });

        it('routes a real OSC 8 link written into xterm to the handler', async () => {
            result = initializeTerminal(host, { allowProposedApi: true }, false);
            const handler = result.terminal.options.linkHandler!;
            const hovered: string[] = [];
            const activated: string[] = [];
            handler.hover = (_e, uri) => { hovered.push(uri); };
            handler.activate = (_e, uri) => { activated.push(uri); };
            await new Promise<void>((r) => result.terminal.write('\x1b]8;;https://example.com\x07link text\x1b]8;;\x07', r));
            const screen = host.querySelector('.xterm-screen') as HTMLElement;
            const box = screen.getBoundingClientRect();
            const cw = box.width / result.terminal.cols;
            const ch = box.height / result.terminal.rows;
            const at = { clientX: box.left + cw * 2.5, clientY: box.top + ch * 0.5, bubbles: true };
            screen.dispatchEvent(new MouseEvent('mousemove', at));
            await until(() => hovered.length > 0);
            screen.dispatchEvent(new MouseEvent('mousedown', at));
            screen.dispatchEvent(new MouseEvent('mouseup', at));
            screen.dispatchEvent(new MouseEvent('click', at));
            await until(() => activated.length > 0);
            expect(hovered[0]).toBe('https://example.com');
            expect(activated[0]).toBe('https://example.com');
        });

        it('shows no tooltip, and throws nothing, when the chunk cannot load', async () => {
            const real = overlayChunks.suggestions;
            overlayChunks.suggestions = () => Promise.reject(new Error('offline'));
            try {
                result = initializeTerminal(host, { allowProposedApi: true }, false);
                expect(() =>
                    result.terminal.options.linkHandler!.hover!(
                        new MouseEvent('mousemove'),
                        'https://example.com',
                        {} as any,
                    ),
                ).not.toThrow();
                await new Promise((r) => setTimeout(r, 50));
                expect(tip()).toBeNull();
            } finally {
                overlayChunks.suggestions = real;
            }
        });
    });
});
