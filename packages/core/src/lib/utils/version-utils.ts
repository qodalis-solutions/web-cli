/**
 * Version helpers. The synchronous ones (`compareVersions`, `satisfiesMinVersion`) have no dependency, so the
 * engine's boot path carries neither `semver` nor the range reader; both load on first use.
 */

export type Triple = [number, number, number];

/**
 * The version inside a string the way `semver.coerce` finds it: the first run of up to three dotted numbers
 * (`2.0.0-rc.1` -> 2.0.0, `v1.2` -> 1.2.0). Prerelease tags are dropped.
 */
export function coerce(version: string): Triple | undefined {
    const match = /(?:^|[^\d])(\d{1,16})(?:\.(\d{1,16}))?(?:\.(\d{1,16}))?(?:$|[^\d])/.exec(
        version,
    );
    if (!match) return undefined;
    return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

export function compareTriples(a: Triple, b: Triple): -1 | 0 | 1 {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
    }
    return 0;
}

/**
 * Compares two dotted version strings.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
    const coercedA = coerce(a);
    const coercedB = coerce(b);
    if (!coercedA || !coercedB) return 0;
    return compareTriples(coercedA, coercedB);
}

/**
 * Returns true if the installed version satisfies the minimum required version.
 */
export function satisfiesMinVersion(
    installed: string,
    required: string,
): boolean {
    return compareVersions(installed, required) >= 0;
}

/**
 * Returns true if the installed version satisfies the given semver range.
 * If range is undefined/empty, returns true (no constraint).
 * If range looks like a plain version (no operators), treats it as >= that version.
 * Asynchronous: the range check (`semver`) is loaded on first use.
 */
export async function satisfiesVersionRange(
    installed: string,
    range: string | undefined,
): Promise<boolean> {
    if (!range) return true;
    const loaded = await import('semver');
    // A CommonJS module arrives as `default` under some bundlers, as named exports under others
    const semver = ((loaded as unknown as { default?: typeof loaded }).default ?? loaded) as typeof loaded;
    const coerced = semver.coerce(installed);
    if (!coerced) return false;
    if (semver.valid(range)) {
        return semver.gte(coerced, semver.coerce(range)!);
    }
    return semver.satisfies(coerced, range);
}

// ── The small range reader (`version-range`) loads on first use ──

/**
 * The lowest version a semver range accepts (`^2.7.0` -> `2.7.0`), or `undefined` for an invalid range. Gives the same
 * answer as `semver.minVersion`. Asynchronous: the range reader loads on first use.
 */
export async function minVersionOfRange(range: string): Promise<string | undefined> {
    return (await import('./version-range')).minVersionOfRange(range);
}

/**
 * `satisfiesVersionRange` without `semver`: the same answer for the ranges the plugins use, upper bounds included
 * (`>=2.0.0 <3.0.0`, `^2.0.0`, `||`). A range that does not parse is not satisfied. Asynchronous: the range reader
 * loads on first use (it replaces the former `satisfiesRangeSync`).
 */
export async function satisfiesRangeOffline(installed: string, range: string | undefined): Promise<boolean> {
    return (await import('./version-range')).satisfiesRangeOffline(installed, range);
}
