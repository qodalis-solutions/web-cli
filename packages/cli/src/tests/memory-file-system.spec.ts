import { CliMemoryFileSystem } from '@qodalis/cli-core';
import { runCliFileSystemContract } from '@qodalis/cli-testing';

// The shared contract every ICliFileSystem obeys; the files plugin runs the same suite on its adapter
runCliFileSystemContract({ describe, it, expect: expect as any }, 'CliMemoryFileSystem (root)', () => ({
    fs: new CliMemoryFileSystem(),
    root: '/',
}));
runCliFileSystemContract({ describe, it, expect: expect as any }, 'CliMemoryFileSystem (in a directory)', () => ({
    fs: new CliMemoryFileSystem({ '/home/user/seed.txt': 'seed' }, '/home/user', '/home/user'),
    root: '/home/user',
}));
