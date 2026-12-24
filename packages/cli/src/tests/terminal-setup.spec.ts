import {
    DEFAULT_TERMINAL_FONT_FAMILY,
    getTerminalOptions,
} from '../lib/engine/cli-terminal-setup';

describe('getTerminalOptions font family', () => {
    it('defaults to the platform monospace UI font stack', () => {
        const options = getTerminalOptions();
        expect(options.fontFamily).toBe(DEFAULT_TERMINAL_FONT_FAMILY);
        expect(options.fontFamily!.startsWith('ui-monospace')).toBeTrue();
    });

    it('does not fall back to Courier New', () => {
        expect(DEFAULT_TERMINAL_FONT_FAMILY.toLowerCase()).not.toContain(
            'courier',
        );
    });

    it('lets a host fontFamily override the default', () => {
        const options = getTerminalOptions({ fontFamily: 'Fira Code' });
        expect(options.fontFamily).toBe('Fira Code');
    });
});
