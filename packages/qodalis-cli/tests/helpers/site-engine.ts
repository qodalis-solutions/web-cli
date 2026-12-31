import * as fs from 'fs';
import * as path from 'path';

/**
 * The built site engine for the tests: QD_SITE_ENGINE, else the sibling checkout of the workspace (Personal/site-engine).
 * Undefined when it is not there or not built: the tests that need the real engine skip then (CI has none until the package is on npm).
 */
export function engineForTests(): string | undefined {
    const candidates = [process.env.QD_SITE_ENGINE, path.resolve(__dirname, '..', '..', '..', '..', '..', 'site-engine'), '/Users/nicolaelupei/Documents/Personal/site-engine'];
    for (const candidate of candidates) {
        if (candidate && fs.existsSync(path.join(candidate, 'dist', 'bin.js'))) return candidate;
    }
    return undefined;
}
