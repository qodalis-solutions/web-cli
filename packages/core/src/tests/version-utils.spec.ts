import * as semver from 'semver';
import {
    compareVersions,
    minVersionOfRange,
    satisfiesMinVersion,
    satisfiesRangeOffline,
    satisfiesVersionRange,
} from '../lib/utils/version-utils';

describe('version helpers without semver', () => {
    describe('compareVersions', () => {
        it('compares release versions', () => {
            expect(compareVersions('2.16.0', '2.16.0')).toBe(0);
            expect(compareVersions('2.16.1', '2.16.0')).toBe(1);
            expect(compareVersions('2.9.0', '2.16.0')).toBe(-1);
            expect(compareVersions('1.0', '1.0.0')).toBe(0);
            expect(compareVersions('v3.0.0', '2.99.99')).toBe(1);
        });

        it('ignores the prerelease tag, as before', () => {
            expect(compareVersions('2.0.0-rc.1', '2.0.0')).toBe(0);
            expect(compareVersions('2.0.0-rc.1', '1.9.9')).toBe(1);
            expect(compareVersions('1.0.0-beta.59', '1.0.0-beta.2')).toBe(0);
            expect(compareVersions('1.0.0-beta.59', '1.0.1')).toBe(-1);
        });

        it('treats a string without a version as equal', () => {
            expect(compareVersions('latest', '1.0.0')).toBe(0);
            expect(compareVersions('1.0.0', '')).toBe(0);
        });

        it('gives what semver gives for coerced versions', () => {
            const samples = ['0.0.1', '1.2.3', '1.2', '4', 'v2.0.0', '2.0.0-rc.1', '1.0.0-beta.59', '10.20.30+build.5'];
            for (const a of samples) {
                for (const b of samples) {
                    const expected = semver.compare(semver.coerce(a)!, semver.coerce(b)!);
                    expect(compareVersions(a, b)).withContext(`${a} vs ${b}`).toBe(expected as -1 | 0 | 1);
                }
            }
        });
    });

    describe('satisfiesMinVersion', () => {
        it('checks the minimum, prerelease tag ignored', () => {
            expect(satisfiesMinVersion('2.0.0-rc.1', '2.0.0')).toBeTrue();
            expect(satisfiesMinVersion('1.0.0-beta.59', '1.0.0')).toBeTrue();
            expect(satisfiesMinVersion('1.0.0-beta.59', '1.0.1')).toBeFalse();
        });
    });

    describe('minVersionOfRange', () => {
        const ranges = [
            '^2.7.0',
            '~2.8.1',
            '>=2.8.0-beta.1 <3',
            '>=2.0.0 <3',
            '1.x || ^2.8.0',
            '^3.0.0 || ^4.0.0',
            '2.x',
            '*',
            '',
            '>2.0.0',
            '>2.0.0-rc.1',
            '>=1.2',
            '>1.2',
            '<2.0.0',
            '1.2.3 - 2.3.4',
            '1.2 - 2',
            '^0.2.3',
            '^0.0.3',
            '^0.0',
            '^1.0.0-beta.2',
            '~1.2',
            '~1',
            '=1.2.3',
            '1.2.3',
            'v1.2.3',
            '>= 1.2.3 < 2',
            '>1 <1',
            '^2.0.0-rc.1',
            '>=1.0.0-beta.59 <2',
            '<=1.5 >=1.1',
            'not a range',
            '^',
        ];
        for (const range of ranges) {
            it(`gives what semver.minVersion gives for "${range}"`, async () => {
                let expected: string | undefined;
                try {
                    expected = semver.minVersion(range)?.version;
                } catch {
                    expected = undefined;
                }
                expect(await minVersionOfRange(range)).toBe(expected);
            });
        }
    });

    describe('satisfiesVersionRange', () => {
        it('is asynchronous', async () => {
            const result = satisfiesVersionRange('2.16.0', '^2.7.0');
            expect(result instanceof Promise).toBeTrue();
            expect(await result).toBeTrue();
        });

        it('has no constraint without a range', async () => {
            expect(await satisfiesVersionRange('1.0.0', undefined)).toBeTrue();
            expect(await satisfiesVersionRange('1.0.0', '')).toBeTrue();
        });

        it('treats a plain version as a minimum', async () => {
            expect(await satisfiesVersionRange('2.0.0', '1.0.0')).toBeTrue();
            expect(await satisfiesVersionRange('0.9.0', '1.0.0')).toBeFalse();
        });

        it('checks ranges, prerelease versions included', async () => {
            expect(await satisfiesVersionRange('2.0.0-rc.1', '^2.0.0')).toBeTrue();
            expect(await satisfiesVersionRange('1.0.0-beta.59', '>=1.0.0-beta.1')).toBeTrue();
            expect(await satisfiesVersionRange('1.0.0-beta.59', '^2.0.0')).toBeFalse();
            expect(await satisfiesVersionRange('2.8.5', '~2.8.0')).toBeTrue();
            expect(await satisfiesVersionRange('2.8.0', '^3.0.0 || ^4.0.0')).toBeFalse();
        });

        it('is false for a version that is not one', async () => {
            expect(await satisfiesVersionRange('latest', '^2.0.0')).toBeFalse();
        });
    });

    describe('satisfiesRangeOffline', () => {
        const ranges = [
            '^2.0.0', '^0.0.1', '^0.2.3', '~2.8.0', '>=2.0.0 <3.0.0', '>=3.0.0 <4.0.0', '<3.0.0', '<=2.16.0', '>2.16.0',
            '2.x', '3.x.x', '*', '2.16.0', '1.0.0', '^2.0.0 || ^4.0.0', '^3.0.0 || ^4.0.0', '>=1.0.0-beta.1', '>=2.0.0-rc.1 <3',
            '1.2.3 - 2.5.0', '2 - 3', '>=1 <2 || >=3', '~1', '^1.2.x',
        ];
        const versions = ['0.0.1', '0.9.0', '1.0.0', '2.0.0', '2.16.0', '2.8.5', '3.0.0', '3.1.4', '4.2.0', '1.0.0-beta.59', '2.0.0-rc.1'];

        for (const range of ranges) {
            it(`agrees with semver.satisfies for "${range}"`, async () => {
                for (const version of versions) {
                    // the async check coerces the installed version (a prerelease tag is dropped) and reads a plain version as a minimum
                    const coerced = semver.coerce(version)!;
                    const expected = semver.valid(range) ? semver.gte(coerced, semver.coerce(range)!) : semver.satisfies(coerced, range);
                    expect(await satisfiesRangeOffline(version, range)).withContext(`${version} in ${range}`).toBe(expected);
                }
            });
        }

        it('has no constraint without a range, and refuses what does not parse', async () => {
            expect(await satisfiesRangeOffline('1.0.0', undefined)).toBeTrue();
            expect(await satisfiesRangeOffline('1.0.0', '')).toBeTrue();
            expect(await satisfiesRangeOffline('1.0.0', 'not a range')).toBeFalse();
            expect(await satisfiesRangeOffline('1.0.0', '>=')).toBeFalse();
            expect(await satisfiesRangeOffline('latest', '^1.0.0')).toBeFalse();
        });
    });
});
