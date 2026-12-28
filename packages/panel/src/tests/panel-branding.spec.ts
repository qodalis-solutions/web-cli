import { PANEL_LABELS, panelBranding } from '../lib';

describe('panelBranding', () => {
    it('is "CLI" with the terminal glyph by default', () => {
        expect(panelBranding()).toEqual({
            title: PANEL_LABELS.title,
            iconUrl: undefined,
        });
    });

    it("takes the host's name and icon", () => {
        expect(
            panelBranding({
                branding: { name: 'RateBell CLI', icon: '/favicon.svg' },
            }),
        ).toEqual({
            title: 'RateBell CLI',
            iconUrl: '/favicon.svg',
        });
    });
});
