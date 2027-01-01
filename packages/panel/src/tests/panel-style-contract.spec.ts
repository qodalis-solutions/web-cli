import { CliPanelSnapshot, PANEL_POSITIONS, hideTabPosition, panelRootAttributes } from '../lib';

/**
 * The styling contract of the panel: the variables and root attributes a host
 * may rely on. The spec reads the stylesheet as text (served by the test
 * target's `assets`), so it fails when a contract variable or attribute
 * selector disappears from `cli-panel.css`.
 */

const CONTRACT_VARIABLES = [
    // before the contract was written down
    '--cli-panel-bg',
    '--cli-panel-header-bg',
    '--cli-panel-border',
    '--cli-panel-text',
    '--cli-panel-text-secondary',
    '--cli-panel-accent',
    '--cli-panel-danger',
    '--cli-panel-shadow',
    '--cli-panel-font',
    '--cli-panel-radius',
    '--cli-panel-header-size',
    '--cli-panel-bottom-offset',
    '--cli-btn-hover-bg',
    '--cli-btn-active-bg',
    '--cli-status-idle',
    '--cli-status-running',
    '--cli-status-error',
    '--cli-status-neutral',
    '--cli-status-glow',
    // added with the contract
    '--cli-panel-tab-bg',
    '--cli-panel-tab-active-bg',
    '--cli-panel-tab-text',
    '--cli-panel-tab-active-text',
    '--cli-panel-divider',
    '--cli-panel-z-index',
    '--cli-panel-overlay-bg',
    '--cli-panel-focus-ring',
    '--cli-status-glow-tint',
];

let stylesheet = '';

function withoutComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** The text with every `var(...)` (fallbacks included, nesting balanced) blanked out. */
function withoutVarCalls(css: string): string {
    let out = '';
    let i = 0;
    while (i < css.length) {
        if (css.startsWith('var(', i)) {
            let depth = 0;
            let j = i + 3;
            for (; j < css.length; j++) {
                if (css[j] === '(') depth++;
                else if (css[j] === ')' && --depth === 0) break;
            }
            out += css.slice(i, j + 1).replace(/[^\n]/g, ' ');
            i = j + 1;
        } else {
            out += css[i++];
        }
    }
    return out;
}

function snapshot(patch: Partial<CliPanelSnapshot>): CliPanelSnapshot {
    return {
        hidden: false,
        collapsed: false,
        maximized: false,
        position: 'bottom',
        scheme: 'dark',
        ...patch,
        effectivePosition: patch.effectivePosition ?? patch.position ?? 'bottom',
    } as CliPanelSnapshot;
}

describe('panel styling contract', () => {
    beforeAll(async () => {
        const response = await fetch('/panel-assets/cli-panel.css');
        expect(response.ok).toBe(true);
        stylesheet = await response.text();
    });

    for (const name of CONTRACT_VARIABLES) {
        it(`uses ${name}`, () => {
            // `var(` may be followed by a line break (the font stack is long)
            expect(withoutComments(stylesheet)).toMatch(new RegExp(`var\\(\\s*${name}(?![\\w-])`));
        });
    }

    it('selects on the root attributes', () => {
        const css = withoutComments(stylesheet);
        expect(css).toContain('[data-position=');
        expect(css).toContain('[data-state=');
    });

    // Covers `#` hex, `rgb()`/`rgba()` and `hsl()`/`hsla()` literals only: not named colours or newer colour functions (oklch, color-mix, ...)
    it('has no colour literal outside a var() fallback', () => {
        const rest = withoutVarCalls(withoutComments(stylesheet));
        const literals = rest
            .split('\n')
            .map((line, i) => ({ line: i + 1, text: line.trim() }))
            .filter(({ text }) => /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(text));
        expect(literals).toEqual([]);
    });

    it('has placement rules for the hide tab at every edge hideTabPosition can return', () => {
        const css = withoutComments(stylesheet);
        for (const position of PANEL_POSITIONS) {
            const edge = hideTabPosition(snapshot({ position, effectivePosition: position }));
            expect(edge).not.toBe('floating');
            expect(css).withContext(edge).toContain(`.cli-panel-hide-tab[data-position="${edge}"] {`);
        }
    });

    it('names the internal part of the file as internal', () => {
        expect(stylesheet).toContain(
            'Everything else in this file (class names, markup, element order) is internal and may change in any release.',
        );
    });

    it('lists every contract variable and attribute in its header', () => {
        const header = stylesheet.slice(0, stylesheet.indexOf('*/'));
        for (const name of CONTRACT_VARIABLES) expect(header).toContain(name);
        for (const attribute of ['data-position', 'data-state', 'data-theme']) expect(header).toContain(attribute);
    });
});

describe('panelRootAttributes', () => {
    it('is open by default', () => {
        expect(panelRootAttributes(snapshot({}))).toEqual({
            'data-position': 'bottom',
            'data-state': 'open',
            'data-theme': 'dark',
        });
    });

    it('is collapsed', () => {
        expect(panelRootAttributes(snapshot({ collapsed: true }))['data-state']).toBe('collapsed');
    });

    it('is maximized, also when collapsed', () => {
        expect(panelRootAttributes(snapshot({ maximized: true }))['data-state']).toBe('maximized');
        expect(panelRootAttributes(snapshot({ maximized: true, collapsed: true }))['data-state']).toBe('maximized');
    });

    it('is hidden before anything else', () => {
        expect(panelRootAttributes(snapshot({ hidden: true, maximized: true, collapsed: true }))['data-state']).toBe(
            'hidden',
        );
    });

    it('carries the position and the resolved scheme', () => {
        const attrs = panelRootAttributes(snapshot({ position: 'left', scheme: 'light' }));
        expect(attrs['data-position']).toBe('left');
        expect(attrs['data-theme']).toBe('light');
    });
});
