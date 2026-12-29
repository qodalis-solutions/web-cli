import { Component } from '@angular/core';
import { CanActivateFn, Route, UrlMatcher, UrlSegment } from '@angular/router';

/** The Console documentation lives on its own site, under the same paths. */
export const CONSOLE_SITE = 'https://console.qodalis.com';

/** First path segments (after /docs) of the pages that moved to the Console site. */
export const CONSOLE_DOCS_SECTIONS = [
    'console',
    'admin-dashboard',
    'reports',
    'flows',
    'tasks',
    'jobs',
    'events',
    'cache',
    'connections',
    'secrets',
    'system',
] as const;

/**
 * The address on the Console site of a moved docs URL (`/docs/flows/steps?a=1#x`), with query and
 * fragment kept. `admin-dashboard` is the old name of `console`. Returns undefined for a page
 * that stayed on this site.
 */
export function consoleDocsUrl(url: string): string | undefined {
    const match = /^\/docs\/([^/?#]+)(.*)$/.exec(url);
    if (!match || !(CONSOLE_DOCS_SECTIONS as readonly string[]).includes(match[1])) {
        return undefined;
    }
    const [, section, rest] = match;
    const first = section === 'admin-dashboard' ? 'console' : section;
    return `${CONSOLE_SITE}/docs/${first}${rest}`;
}

/** Matches /docs/<moved section> and everything below it. */
export const consoleDocsMatcher: UrlMatcher = (segments: UrlSegment[]) =>
    segments.length > 0 &&
    (CONSOLE_DOCS_SECTIONS as readonly string[]).includes(segments[0].path)
        ? { consumed: segments }
        : null;

/** Sends the browser to the Console site; the route itself never activates. */
export const redirectToConsoleSite: CanActivateFn = (_route, state) => {
    const target = consoleDocsUrl(state.url);
    if (target) {
        window.location.replace(target);
    }
    return false;
};

@Component({ standalone: true, template: '' })
export class ConsoleDocsRedirectComponent {}

export const CONSOLE_DOCS_ROUTES: Route[] = [
    {
        matcher: consoleDocsMatcher,
        component: ConsoleDocsRedirectComponent,
        canActivate: [redirectToConsoleSite],
    },
];
