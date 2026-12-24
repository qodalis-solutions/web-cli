import * as path from 'path';
import { LIBRARY_VERSION } from './lib/version';

export type Runner = (argv: string[]) => Promise<number>;

export const NOTICE =
    'create-cli-plugin notice: this package is now a wrapper around "qd init" (npm i -g qodalis). Use: qd init';

/**
 * Loads `run` from qodalis. Normally `require('qodalis/api')` resolves it. Inside the monorepo the workspace link
 * points at packages/qodalis-cli, which holds no built files (they are in dist/qodalis), so fall back to the sibling
 * dist folder next to this one (dist/create-cli-plugin/../qodalis/api.js).
 */
export function loadRunner(): Runner {
    let api: { run: (argv: string[]) => Promise<number> };
    /* eslint-disable @typescript-eslint/no-require-imports */
    try {
        api = require('qodalis/api');
    } catch {
        api = require(path.resolve(__dirname, '../qodalis/api.js'));
    }
    /* eslint-enable @typescript-eslint/no-require-imports */
    return (argv) => api.run(argv);
}

/** Maps the old commander flags onto `qd init`: -V and -v are --version; everything else is forwarded as is. */
export function mapArgs(args: string[]): string[] {
    return args.map((arg) => (arg === '-V' || arg === '-v' ? '--version' : arg));
}

/**
 * Prints the notice once to stderr and runs `qd init` with the same arguments; returns the exit code.
 * `--version` answers with this wrapper's own version.
 */
export async function main(
    args: string[],
    runner?: Runner,
    stderr: (text: string) => void = (text) => void process.stderr.write(text),
    stdout: (text: string) => void = (text) => void process.stdout.write(text),
): Promise<number> {
    const mapped = mapArgs(args);
    if (mapped.includes('--version') && !mapped.includes('--json')) {
        stdout(`${LIBRARY_VERSION}\n`);
        return 0;
    }
    if (!mapped.includes('--quiet') && !mapped.includes('--json')) stderr(`${NOTICE}\n`);
    return (runner ?? loadRunner())(['init', ...mapped]);
}
