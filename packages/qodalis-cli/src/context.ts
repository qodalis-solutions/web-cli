import { ConfigStore, DEFAULT_REGISTRY, normalizeRegistry } from './config';
import type { CommandSpec } from './command';
import { Colors, colorsEnabled, makeColors } from './colors';
import { Deps } from './deps';
import { QdError } from './errors';
import { safeJson, sanitizeLine } from './sanitize';

export type TokenSource = 'flag' | 'env' | 'saved';

export interface ResolvedToken {
    token: string;
    source: TokenSource;
}

/**
 * What every command's `run` gets. Output goes through it, never through console.log, so
 * `--json`, `--quiet` and the test writers apply everywhere.
 */
export interface Context {
    /** `qd`, or `qodalis` when typed that way: use it in every text. */
    prog: string;
    deps: Deps;
    cwd: string;
    env: Record<string, string | undefined>;
    /** The whole command table (help and completion read it). */
    commands: CommandSpec[];
    json: boolean;
    quiet: boolean;
    verbose: boolean;
    yes: boolean;
    color: boolean;
    c: Colors;
    /** A person can answer prompts: stdin and stdout are TTYs and CI is unset. */
    interactive: boolean;
    config: ConfigStore;
    /** --registry > QODALIS_REGISTRY > ~/.qodalisrc > https://plugins.qodalis.com, no trailing slash. */
    registry: string;
    fetch: typeof fetch;

    /** The result of a command, on stdout; suppressed by --json (use `emit`). Not affected by --quiet. */
    out(line?: string): void;
    /** Informational line on stdout; suppressed by --quiet and --json. */
    info(line?: string): void;
    /** One result: the JSON document under --json, else the human lines. The only way to print JSON. */
    emit(data: unknown, human?: string | string[]): void;
    /** `qd notice ...` on stderr; suppressed by --quiet and --json. */
    notice(message: string): void;
    /** `qd warn ...` on stderr; suppressed by --json. */
    warn(message: string): void;
    /** `qd debug ...` on stderr, only with --verbose. */
    debug(message: string): void;
    /** Throws a QdError. */
    fail(code: string, message: string, hint?: string): never;

    /** --token > QODALIS_TOKEN > the token saved for `registry`. */
    getToken(): ResolvedToken | undefined;
    /** Like getToken, but throws ENEEDAUTH. */
    requireToken(): ResolvedToken;
    /** A question needs a person: throws EUSAGE naming the flag to pass when there is none. */
    requireInteractive(flagHint: string): void;
}

export interface ContextOptions {
    deps: Deps;
    prog: string;
    commands: CommandSpec[];
    flags: Record<string, string | boolean | undefined>;
}

export function createContext({ deps, prog, commands, flags }: ContextOptions): Context {
    const env = deps.env;
    const json = flags.json === true;
    const quiet = flags.quiet === true;
    const verbose = flags.verbose === true;
    const color = colorsEnabled(env, deps.isTTY);
    const c = makeColors(color);
    const config = new ConfigStore(deps.homedir);
    const interactive = Boolean(deps.stdin.isTTY) && deps.isTTY && !env.CI;
    // every human line is stripped of control characters (store/npm text can carry escape sequences); JSON is not
    const line = (write: (text: string) => void) => (text = '') => write(sanitizeLine(text) + '\n');
    const stdout = line(deps.stdout);
    const stderr = line(deps.stderr);

    let registry: string | undefined;
    const ctx: Context = {
        prog,
        deps,
        cwd: deps.cwd,
        env,
        commands,
        json,
        quiet,
        verbose,
        yes: flags.yes === true,
        color,
        c,
        interactive,
        config,
        get registry() {
            if (registry === undefined) {
                const raw = (typeof flags.registry === 'string' && flags.registry) || env.QODALIS_REGISTRY || config.getRegistry() || DEFAULT_REGISTRY;
                registry = normalizeRegistry(raw);
            }
            return registry;
        },
        fetch: deps.fetch,
        out(text) {
            if (!json) stdout(text);
        },
        info(text) {
            if (!json && !quiet) stdout(text);
        },
        emit(data, human) {
            if (json) {
                deps.stdout(safeJson(data) + '\n');
            } else if (human !== undefined) {
                for (const text of Array.isArray(human) ? human : [human]) stdout(text);
            }
        },
        notice(message) {
            if (!json && !quiet) stderr(`${prog} ${c.cyan('notice')} ${message}`);
        },
        warn(message) {
            if (!json) stderr(`${prog} ${c.yellow('warn')} ${message}`);
        },
        debug(message) {
            if (verbose) stderr(`${prog} ${c.dim('debug')} ${message}`);
        },
        fail(code, message, hint) {
            throw new QdError(code, message, { hint });
        },
        getToken() {
            if (typeof flags.token === 'string' && flags.token) return { token: flags.token, source: 'flag' };
            if (env.QODALIS_TOKEN) return { token: env.QODALIS_TOKEN, source: 'env' };
            const saved = config.loadToken(ctx.registry);
            return saved ? { token: saved.token, source: 'saved' } : undefined;
        },
        requireToken() {
            const resolved = ctx.getToken();
            if (!resolved) throw new QdError('ENEEDAUTH', 'not signed in', { hint: `Run: ${prog} login` });
            return resolved;
        },
        requireInteractive(flagHint) {
            if (json) throw new QdError('EUSAGE', 'cannot ask questions with --json: a required answer is missing', { hint: flagHint });
            if (!interactive) throw new QdError('EUSAGE', 'cannot ask questions here (no terminal, or CI is set)', { hint: flagHint });
        },
    };
    return ctx;
}
