import { spawn as nodeSpawn } from 'child_process';
import * as os from 'os';

export type Writer = (text: string) => void;

export interface SpawnOptions {
    cwd?: string;
    /** Show the child's output in the terminal instead of capturing it. */
    inherit?: boolean;
    /** Kills the child after this many milliseconds and answers `{ code: 124, timedOut: true }`. */
    timeoutMs?: number;
}

export interface SpawnResult {
    code: number;
    stdout: string;
    stderr: string;
    /** The child was killed because `timeoutMs` passed. */
    timedOut?: boolean;
}

export interface InputPrompt {
    message: string;
    default?: string;
    validate?: (value: string) => true | string;
    /** Aborting it closes the prompt (used when another way of answering won). */
    signal?: AbortSignal;
}

export interface SelectPrompt<T extends string = string> {
    message: string;
    choices: { value: T; name?: string; description?: string }[];
    default?: T;
}

export interface ConfirmPrompt {
    message: string;
    default?: boolean;
}

/** The interactive questions; the defaults use @inquirer/prompts, tests pass fakes. */
export interface Prompter {
    input(options: InputPrompt): Promise<string>;
    select<T extends string>(options: SelectPrompt<T>): Promise<T>;
    confirm(options: ConfirmPrompt): Promise<boolean>;
}

/** Everything the program touches outside itself, injectable for tests. */
export interface Deps {
    env: Record<string, string | undefined>;
    cwd: string;
    /** Writes to standard output (no newline is added). */
    stdout: Writer;
    stderr: Writer;
    stdin: { isTTY?: boolean };
    /** Standard output is a terminal. */
    isTTY: boolean;
    homedir: string;
    fetch: typeof fetch;
    openBrowser(url: string): Promise<void>;
    /** Runs a program (`npm`, `pnpm --version`); never rejects, a missing program gives code 127. */
    spawn(command: string, args: string[], options?: SpawnOptions): Promise<SpawnResult>;
    now(): Date;
    /** Waits; tests pass an instant one. */
    sleep(ms: number): Promise<void>;
    prompt: Prompter;
    /** `process.versions.node`. */
    nodeVersion: string;
    /** `process.argv[1]`, used to detect the name the person typed. */
    argv1: string;
}

/** Programs that are `.cmd` shims on Windows (npm ships `npm.cmd`, not `npm.exe`). */
const WINDOWS_SHIMS = new Set(['npm', 'npx', 'pnpm', 'yarn']);

// cmd.exe metacharacters (plus the ones CreateProcess quoting leaves meaningful): each gets a caret.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** The program as Windows runs it: `npm` -> `npm.cmd`; anything with an extension or a path stays. */
export function windowsProgram(command: string): string {
    return WINDOWS_SHIMS.has(command.toLowerCase()) ? `${command}.cmd` : command;
}

function quoteWindowsArg(arg: string, doubleEscape: boolean): string {
    // CreateProcess rules: backslashes before a quote are doubled, the quote is escaped, trailing backslashes are doubled.
    let quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
    quoted = `"${quoted}"`;
    quoted = quoted.replace(CMD_META, '^$1');
    // a .cmd/.bat file parses its arguments a second time, so the escaping is applied twice for it
    return doubleEscape ? quoted.replace(CMD_META, '^$1') : quoted;
}

/**
 * The command line `cmd.exe /d /s /c "<line>"` runs for `command args...` on Windows: every argument is quoted for
 * CreateProcess and every cmd.exe metacharacter (`"`, `%`, `^`, `&`, `|`, `<`, `>`, `(`, `)`, ...) is caret-escaped,
 * twice for `.cmd`/`.bat` targets. Nothing the arguments hold can end the command or start another one.
 */
export function windowsCommandLine(command: string, args: string[]): string {
    const program = windowsProgram(command);
    const batch = /\.(cmd|bat)$/i.test(program);
    return [program.replace(CMD_META, '^$1'), ...args.map((arg) => quoteWindowsArg(arg, batch))].join(' ');
}

export interface SpawnPlan {
    file: string;
    args: string[];
    windowsVerbatimArguments?: boolean;
}

/** How to start `command args...` on `platform`: directly everywhere but Windows, which goes through cmd.exe without a shell option. */
export function spawnPlan(platform: string, command: string, args: string[], comspec = 'cmd.exe'): SpawnPlan {
    if (platform !== 'win32') return { file: command, args };
    return { file: comspec, args: ['/d', '/s', '/c', `"${windowsCommandLine(command, args)}"`], windowsVerbatimArguments: true };
}

export function defaultSpawn(command: string, args: string[], options: SpawnOptions = {}): Promise<SpawnResult> {
    return new Promise((resolve) => {
        const plan = spawnPlan(process.platform, command, args, process.env.ComSpec || 'cmd.exe');
        const child = nodeSpawn(plan.file, plan.args, {
            cwd: options.cwd,
            stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
            windowsVerbatimArguments: plan.windowsVerbatimArguments,
        });
        let stdout = '';
        let stderr = '';
        let done = false;
        let timer: NodeJS.Timeout | undefined;
        const finish = (result: SpawnResult) => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            resolve(result);
        };
        if (options.timeoutMs && options.timeoutMs > 0) {
            timer = setTimeout(() => {
                if (child.pid && process.platform === 'win32') {
                    nodeSpawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).on('error', () => undefined);
                }
                child.kill('SIGKILL');
                finish({ code: 124, stdout, stderr, timedOut: true });
            }, options.timeoutMs);
        }
        child.stdout?.on('data', (chunk) => (stdout += chunk));
        child.stderr?.on('data', (chunk) => (stderr += chunk));
        child.on('error', () => finish({ code: 127, stdout, stderr }));
        child.on('close', (code) => finish({ code: code ?? 1, stdout, stderr }));
    });
}

/** The program that opens `url` in the default browser; only http(s) URLs are accepted. No shell is involved on any platform. */
export function browserCommand(platform: string, url: string): { cmd: string; args: string[] } {
    let href: string;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
        href = parsed.href;
    } catch {
        throw new Error(`refusing to open "${url}": only http(s) URLs can be opened in a browser`);
    }
    if (platform === 'darwin') return { cmd: 'open', args: [href] };
    if (platform === 'win32') return { cmd: 'rundll32', args: ['url.dll,FileProtocolHandler', href] };
    return { cmd: 'xdg-open', args: [href] };
}

export function defaultOpenBrowser(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
        let command: { cmd: string; args: string[] };
        try {
            command = browserCommand(process.platform, url);
        } catch (error) {
            reject(error);
            return;
        }
        const child = nodeSpawn(command.cmd, command.args, { stdio: 'ignore', detached: true });
        child.on('error', reject);
        child.unref();
        resolve();
    });
}

/** @inquirer/prompts is loaded on first use, so commands that never ask start fast. The questions go to stderr so `--json` output on stdout stays one document. */
export const defaultPrompter: Prompter = {
    async input(options) {
        const { input } = await import('@inquirer/prompts');
        const { signal, ...config } = options;
        return input(config, { output: process.stderr, ...(signal ? { signal } : {}) });
    },
    async select(options) {
        const { select } = await import('@inquirer/prompts');
        return select(options as never, { output: process.stderr }) as never;
    },
    async confirm(options) {
        const { confirm } = await import('@inquirer/prompts');
        return confirm(options, { output: process.stderr });
    },
};

export function defaultDeps(): Deps {
    return {
        env: process.env,
        cwd: process.cwd(),
        stdout: (text) => void process.stdout.write(text),
        stderr: (text) => void process.stderr.write(text),
        stdin: process.stdin,
        isTTY: Boolean(process.stdout.isTTY),
        homedir: os.homedir(),
        fetch: (...args) => globalThis.fetch(...args),
        openBrowser: defaultOpenBrowser,
        spawn: defaultSpawn,
        now: () => new Date(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        prompt: defaultPrompter,
        nodeVersion: process.versions.node,
        argv1: process.argv[1] ?? 'qd',
    };
}
