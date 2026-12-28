import { Triple, coerce, compareTriples } from './version-utils';

/** The dependency-free semver range reader: its own chunk, loaded on first use by `minVersionOfRange` and `satisfiesRangeOffline`. */

// ── minVersionOfRange: a small semver range reader, for the lowest version a range accepts ──

interface Version {
    triple: Triple;
    prerelease: (string | number)[];
}

interface Comparator {
    /** `''` is `=`; `any` matches every version. */
    op: '' | '<' | '<=' | '>' | '>=';
    version?: Version;
}

const NUMBER = '0|[1-9]\\d*';
const PRE = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
const PART = `(?:${NUMBER}|[xX*])`;
const PARTIAL = new RegExp(
    `^[v=\\s]*(${PART})(?:\\.(${PART})(?:\\.(${PART})(?:-(${PRE}))?(?:\\+[0-9A-Za-z.-]+)?)?)?$`,
);

function isWild(part: string | undefined): boolean {
    return part === undefined || part === '' || /^[xX*]$/.test(part);
}

function parsePrerelease(text: string | undefined): (string | number)[] {
    return text
        ? text.split('.').map((id) => (/^\d+$/.test(id) ? Number(id) : id))
        : [];
}

function comparePrerelease(
    a: (string | number)[],
    b: (string | number)[],
): -1 | 0 | 1 {
    // A version with a prerelease is below the same version without one
    if (a.length === 0 && b.length === 0) return 0;
    if (a.length === 0) return 1;
    if (b.length === 0) return -1;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i];
        const y = b[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1;
        if (typeof x === 'number') return -1;
        if (typeof y === 'number') return 1;
        return x > y ? 1 : -1;
    }
    return 0;
}

function compareFull(a: Version, b: Version): -1 | 0 | 1 {
    return compareTriples(a.triple, b.triple) || comparePrerelease(a.prerelease, b.prerelease);
}

function format(version: Version): string {
    const base = version.triple.join('.');
    return version.prerelease.length ? `${base}-${version.prerelease.join('.')}` : base;
}

/** One comparator written as text (`>=1.2.3`, `<2.0.0-0`) or `''` for any. */
function parseComparator(text: string): Comparator {
    if (text === '') return { op: '' };
    const match = /^(<=|>=|<|>|=)?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(text);
    if (!match) throw new TypeError(`Invalid comparator: ${text}`);
    return {
        op: (match[1] === '=' ? '' : match[1] ?? '') as Comparator['op'],
        version: {
            triple: [Number(match[2]), Number(match[3]), Number(match[4])],
            prerelease: parsePrerelease(match[5]),
        },
    };
}

/** Wildcard-free `M.m.p` parts of a partial version, with `undefined` where it has an `x`. */
function readPartial(text: string): {
    M?: number;
    m?: number;
    p?: number;
    pre?: string;
} {
    const match = PARTIAL.exec(text);
    if (!match) throw new TypeError(`Invalid version range: ${text}`);
    const [, M, m, p, pre] = match;
    const n = (part: string | undefined) => (isWild(part) ? undefined : Number(part));
    const major = n(M);
    const minor = major === undefined ? undefined : n(m);
    const patch = minor === undefined ? undefined : n(p);
    return { M: major, m: minor, p: patch, pre: patch === undefined ? undefined : pre };
}

/** `^`, `~`, `x` ranges and plain versions, as the comparators they stand for (text, space separated). */
function expandSimple(token: string): string {
    const prefix = /^(\^|~>?|<=|>=|<|>|=)?\s*(.*)$/.exec(token)!;
    const op = prefix[1] ?? '';
    const { M, m, p, pre } = readPartial(prefix[2]);
    const tail = pre ? `-${pre}` : '';

    if (op === '^' || op === '~' || op === '~>') {
        if (M === undefined) return '';
        if (m === undefined) return `>=${M}.0.0 <${M + 1}.0.0-0`;
        const tilde = op !== '^';
        if (p === undefined) {
            // `~1.2`, `^0.2`: stay in the minor; `^1.2`: stay in the major
            return tilde || M === 0
                ? `>=${M}.${m}.0 <${M}.${m + 1}.0-0`
                : `>=${M}.${m}.0 <${M + 1}.0.0-0`;
        }
        if (tilde) return `>=${M}.${m}.${p}${tail} <${M}.${m + 1}.0-0`;
        if (M !== 0) return `>=${M}.${m}.${p}${tail} <${M + 1}.0.0-0`;
        return m === 0
            ? `>=${M}.${m}.${p}${tail} <${M}.${m}.${p + 1}-0`
            : `>=${M}.${m}.${p}${tail} <${M}.${m + 1}.0-0`;
    }

    // Plain version, x-range or comparison with a (partial) version
    if (M === undefined) {
        // `*`: every version, except that `<*` and `>*` match none
        return op === '<' || op === '>' ? '<0.0.0-0' : '';
    }
    const exact = m !== undefined && p !== undefined;
    if (exact) return `${op}${M}.${m}.${p}${tail}`;
    if (op === '' || op === '=') {
        return m === undefined
            ? `>=${M}.0.0 <${M + 1}.0.0-0`
            : `>=${M}.${m}.0 <${M}.${m + 1}.0-0`;
    }
    // `>1.2`, `>=1.2`, `<1.2`, `<=1.2` (and the same with only a major)
    const lowMinor = m ?? 0;
    switch (op) {
        case '>':
            return m === undefined
                ? `>=${M + 1}.0.0`
                : `>=${M}.${m + 1}.0`;
        case '>=':
            return `>=${M}.${lowMinor}.0`;
        case '<':
            return `<${M}.${lowMinor}.0-0`;
        default:
            return m === undefined
                ? `<${M + 1}.0.0-0`
                : `<${M}.${m + 1}.0-0`;
    }
}

/** Comparator sets of a range: the `||` alternatives, each a list of comparators. */
function parseRange(range: string): Comparator[][] {
    return range.split('||').map((alternative) => {
        let text = alternative.trim();
        // `1.2.3 - 2.3.4`
        text = text.replace(
            /^(\S+)\s+-\s+(\S+)$/,
            (_, from: string, to: string) => {
                const lower = readPartial(from);
                const upper = readPartial(to);
                const low = lower.M === undefined ? '' : `>=${lower.M}.${lower.m ?? 0}.${lower.p ?? 0}${lower.pre ? `-${lower.pre}` : ''}`;
                let high = '';
                if (upper.M !== undefined) {
                    if (upper.m === undefined) high = `<${upper.M + 1}.0.0-0`;
                    else if (upper.p === undefined) high = `<${upper.M}.${upper.m + 1}.0-0`;
                    else high = `<=${upper.M}.${upper.m}.${upper.p}${upper.pre ? `-${upper.pre}` : ''}`;
                }
                return `${low} ${high}`.trim();
            },
        );
        // `>= 1.2.3` is `>=1.2.3`
        text = text.replace(/(<=|>=|<|>|=|~>|~|\^)\s+/g, '$1');
        const tokens = text === '' ? [] : text.split(/\s+/);
        const expanded = tokens
            .map(expandSimple)
            .join(' ')
            .split(/\s+/)
            .filter(Boolean);
        return expanded.map(parseComparator);
    });
}

function matches(version: Version, comparator: Comparator): boolean {
    if (!comparator.version) return true;
    const order = compareFull(version, comparator.version);
    switch (comparator.op) {
        case '>':
            return order > 0;
        case '>=':
            return order >= 0;
        case '<':
            return order < 0;
        case '<=':
            return order <= 0;
        default:
            return order === 0;
    }
}

/** Whether `version` is in the set; a prerelease is only in a set that names a prerelease of the same `M.m.p`. */
function inSet(version: Version, set: Comparator[]): boolean {
    if (!set.every((c) => matches(version, c))) return false;
    if (version.prerelease.length === 0) return true;
    return set.some(
        (c) =>
            c.version &&
            c.version.prerelease.length > 0 &&
            compareTriples(c.version.triple, version.triple) === 0,
    );
}

const PLAIN_VERSION = new RegExp(`^v?(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})(?:-(${PRE}))?(?:\\+[0-9A-Za-z.-]+)?$`);

/**
 * `satisfiesVersionRange` without loading `semver`: the same answer for the ranges the plugins use, upper bounds
 * included (`>=2.0.0 <3.0.0`, `^2.0.0`, `||`). A plain version means "that version or newer". A range that does not
 * parse is not satisfied, as with `semver.satisfies`. Used when the `semver` chunk cannot be loaded.
 */
export function satisfiesRangeOffline(installed: string, range: string | undefined): boolean {
    if (!range) return true;
    const triple = coerce(installed);
    if (!triple) return false;
    const version: Version = { triple, prerelease: [] };
    try {
        if (PLAIN_VERSION.test(range.trim())) {
            const required = coerce(range);
            return !!required && compareTriples(triple, required) >= 0;
        }
        return parseRange(range).some((set) => inSet(version, set));
    } catch {
        return false;
    }
}

/**
 * The lowest version a semver range accepts (`^2.7.0` -> `2.7.0`,
 * `>=2.8.0-beta.1 <3` -> `2.8.0-beta.1`), or `undefined` for an invalid range.
 * Gives the same answer as `semver.minVersion`.
 */
export function minVersionOfRange(range: string): string | undefined {
    try {
        const sets = parseRange(range);
        const inRange = (version: Version) => sets.some((set) => inSet(version, set));

        const zero: Version = { triple: [0, 0, 0], prerelease: [] };
        if (inRange(zero)) return format(zero);
        const zeroPre: Version = { triple: [0, 0, 0], prerelease: [0] };
        if (inRange(zeroPre)) return format(zeroPre);

        let lowest: Version | undefined;
        for (const set of sets) {
            let setMin: Version | undefined;
            for (const { op, version } of set) {
                if (!version) continue;
                const candidate: Version = {
                    triple: [...version.triple] as Triple,
                    prerelease: [...version.prerelease],
                };
                if (op === '>') {
                    if (candidate.prerelease.length === 0) candidate.triple[2]++;
                    else candidate.prerelease.push(0);
                } else if (op !== '' && op !== '>=') {
                    continue;
                }
                if (!setMin || compareFull(candidate, setMin) > 0) setMin = candidate;
            }
            if (setMin && (!lowest || compareFull(lowest, setMin) > 0)) lowest = setMin;
        }
        return lowest && inRange(lowest) ? format(lowest) : undefined;
    } catch {
        return undefined;
    }
}
