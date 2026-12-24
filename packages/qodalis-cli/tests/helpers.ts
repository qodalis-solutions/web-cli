import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Deps, Prompter, SpawnResult } from '../src/deps';
import { run } from '../src/main';

export interface Harness {
    /** Fresh temp folder per harness: home and cwd live inside it. */
    root: string;
    home: string;
    cwd: string;
    stdout: string[];
    stderr: string[];
    spawned: { command: string; args: string[]; cwd?: string }[];
    exec(argv: string[], overrides?: Partial<Deps>): Promise<{ code: number; out: string; err: string }>;
    cleanup(): void;
}

export interface HarnessOptions {
    env?: Record<string, string | undefined>;
    isTTY?: boolean;
    stdinTTY?: boolean;
    argv1?: string;
    prompt?: Partial<Prompter>;
}

const noPrompt = (name: string) => async () => {
    throw new Error(`unexpected prompt: ${name}`);
};

export function makeHarness(options: HarnessOptions = {}): Harness {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-test-'));
    const home = path.join(root, 'home');
    const cwd = path.join(root, 'work');
    fs.mkdirSync(home);
    fs.mkdirSync(cwd);
    const stdout: string[] = [];
    const stderr: string[] = [];
    const spawned: Harness['spawned'] = [];

    const harness: Harness = {
        root,
        home,
        cwd,
        stdout,
        stderr,
        spawned,
        async exec(argv, overrides = {}) {
            stdout.length = 0;
            stderr.length = 0;
            const deps: Partial<Deps> = {
                env: options.env ?? {},
                cwd,
                homedir: home,
                stdout: (text) => void stdout.push(text),
                stderr: (text) => void stderr.push(text),
                stdin: { isTTY: options.stdinTTY ?? false },
                isTTY: options.isTTY ?? false,
                argv1: options.argv1 ?? '/usr/local/bin/qd',
                fetch: (async () => {
                    throw new Error('no network in tests');
                }) as unknown as typeof fetch,
                openBrowser: async () => undefined,
                spawn: async (command, args, opts): Promise<SpawnResult> => {
                    spawned.push({ command, args, cwd: opts?.cwd });
                    return { code: command === 'pnpm' && args[0] === '--version' ? 1 : 0, stdout: '', stderr: '' };
                },
                now: () => new Date('2026-12-24T00:00:00Z'),
                prompt: {
                    input: noPrompt('input'),
                    select: noPrompt('select'),
                    confirm: noPrompt('confirm'),
                    ...options.prompt,
                } as Prompter,
                ...overrides,
            };
            const code = await run(argv, deps);
            return { code, out: stdout.join(''), err: stderr.join('') };
        },
        cleanup() {
            fs.rmSync(root, { recursive: true, force: true });
        },
    };
    return harness;
}

/** Runs `body` with a harness and always removes its temp folder. */
export async function withHarness(options: HarnessOptions, body: (h: Harness) => Promise<void>): Promise<void> {
    const harness = makeHarness(options);
    try {
        await body(harness);
    } finally {
        harness.cleanup();
    }
}
