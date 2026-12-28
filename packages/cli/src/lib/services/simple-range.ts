import { compareVersions } from '@qodalis/cli-core';

/**
 * Answers the common plugin ranges (`^x.y.z`, `~x.y.z`, `>=x.y.z`, `x.y.z`, `x`, `x.y`) without any chunk; `undefined`
 * for every other shape (the range reader answers those).
 */
export function simpleRangeCheck(version: string, range: string): boolean | undefined {
    const m = /^([\^~]|>=)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range.trim());
    if (!m) return undefined;
    const [, op, a, b, c] = m;
    const floor = `${a}.${b ?? 0}.${c ?? 0}`;
    if (compareVersions(version, floor) < 0) return false;
    const [major, minor] = version.replace(/^\D+/, '').split(/[.-]/).map(Number);
    if (op === '>=' || (!op && c !== undefined)) return true;
    if (op === '^') {
        if (a !== '0') return major === Number(a);
        return undefined;
    }
    if (op === '~') return b === undefined ? major === Number(a) : major === Number(a) && minor === Number(b);
    return major === Number(a) && (b === undefined || minor === Number(b));
}
