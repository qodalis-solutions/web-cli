import { Token } from './types';

export { truncateAnsi } from '@qodalis/cli-core';

export function parseTokens(raw: string): Token[] {
    if (!raw) return [];
    return raw.split('\n').map(entry => {
        const [s, e, ...rest] = entry.split(',');
        return { start: parseInt(s, 10), end: parseInt(e, 10), tokenType: rest.join(',') };
    });
}
