// Same guard as qd's bin, before anything else runs (written for old runtimes).
{
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (!(major > 20 || (major === 20 && minor >= 17))) {
        process.stderr.write(`qd requires Node.js 20.17 or newer (this is ${process.versions.node}). Install a newer Node: https://nodejs.org\n`);
        process.exit(1);
    }
}

import { main } from './main';

main(process.argv.slice(2)).then(
    (code) => {
        process.exitCode = code;
    },
    (error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    },
);
