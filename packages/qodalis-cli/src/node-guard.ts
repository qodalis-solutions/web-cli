// Written for old runtimes: this module is the first thing the bin loads, so keep it free of newer syntax and APIs.

export const NODE_MINIMUM = '20.17';

/** True when `version` (`process.versions.node`) is at least 20.17: @inquirer/prompts, util.styleText and parseArgs need it. */
export function nodeSupported(version: string): boolean {
    const parts = String(version).split('.');
    const major = Number(parts[0]);
    const minor = Number(parts[1]);
    return major > 20 || (major === 20 && minor >= 17);
}

export function nodeTooOldMessage(version: string): string {
    return 'qd requires Node.js ' + NODE_MINIMUM + ' or newer (this is ' + version + '). Install a newer Node: https://nodejs.org\n';
}

// Only as the program being executed: requiring `qodalis/api` as a library never exits.
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module && !nodeSupported(process.versions.node)) {
    process.stderr.write(nodeTooOldMessage(process.versions.node));
    process.exit(1);
}
