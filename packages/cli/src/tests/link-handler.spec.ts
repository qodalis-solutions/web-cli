import {
    initializeTerminal,
    openTerminalLink,
} from '../lib/engine/cli-terminal-setup';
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
            expect(tip()!.textContent).toBe('https://evil.example');
            expect(tip()!.querySelector('*')).toBeNull();
            handler.leave!(new MouseEvent('mouseout'), 'https://evil.example', range);
            await until(() => !tip());
            expect(tip()).toBeNull();
        });
    });
});
