import { consoleDocsMatcher, consoleDocsUrl } from './console-docs-redirect';
import { UrlSegment } from '@angular/router';

describe('Console docs redirect', () => {
    it('keeps the path of a moved page', () => {
        expect(consoleDocsUrl('/docs/flows/overview')).toBe('https://console.qodalis.com/docs/flows/overview');
        expect(consoleDocsUrl('/docs/console')).toBe('https://console.qodalis.com/docs/console');
        expect(consoleDocsUrl('/docs/system/health')).toBe('https://console.qodalis.com/docs/system/health');
    });

    it('keeps the query and the fragment', () => {
        expect(consoleDocsUrl('/docs/cache/stores?x=1#write')).toBe('https://console.qodalis.com/docs/cache/stores?x=1#write');
        expect(consoleDocsUrl('/docs/events#top')).toBe('https://console.qodalis.com/docs/events#top');
    });

    it('maps the old admin-dashboard name to console', () => {
        expect(consoleDocsUrl('/docs/admin-dashboard')).toBe('https://console.qodalis.com/docs/console');
    });

    it('leaves the pages that stayed', () => {
        expect(consoleDocsUrl('/docs/getting-started')).toBeUndefined();
        expect(consoleDocsUrl('/docs/server-integration/node')).toBeUndefined();
        expect(consoleDocsUrl('/docs/consoles')).toBeUndefined();
    });

    it('matches only the moved sections', () => {
        const segs = (...p: string[]) => p.map((s) => new UrlSegment(s, {}));
        expect(consoleDocsMatcher(segs('flows', 'steps'), null as never, null as never)).not.toBeNull();
        expect(consoleDocsMatcher(segs('qd'), null as never, null as never)).toBeNull();
    });
});
