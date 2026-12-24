import * as path from 'path';
import { mergeFlags, parseCommandArgs, usageLine, validateArgs, wordIndices } from './args';
import { CommandSpec, Parsed, resolveWords } from './command';
import { commandTable } from './command-table';
import { colorsEnabled, makeColors, resolveMarks } from './colors';
import { createContext } from './context';
import { Deps, defaultDeps } from './deps';
import { EXIT_FAILURE, QdError, closest } from './errors';
import { envVars, globalFlags } from './globals';
import { renderCommandHelp, renderOverview } from './help';
import { LIBRARY_VERSION } from './lib/version';
import { safeJson, sanitize } from './sanitize';

/** `qodalis` when typed that way, `qd` for everything else (qd, index.js, a temporary npx path). */
export function programName(argv1: string, env: Record<string, string | undefined> = {}): string {
    const hint = env.QODALIS_PROG;
    if (hint === 'qd' || hint === 'qodalis') return hint;
    const base = path.basename(argv1 ?? '').replace(/\.(c|m)?js$/i, '').replace(/\.(cmd|exe|ps1)$/i, '');
    return base === 'qodalis' ? 'qodalis' : 'qd';
}

/** The words of argv that name a command (and sub-command), and everything else in order. */
function splitCommandWords(argv: string[], table: CommandSpec[]): { words: string[]; rest: string[] } {
    const used = new Set<number>();
    const words: string[] = [];
    const take = (flags: typeof globalFlags, level: CommandSpec[] | undefined, depth: number): void => {
        const indices = wordIndices(argv, flags).filter((i) => !used.has(i));
        const index = indices[0];
        if (index === undefined) return;
        used.add(index);
        words.push(argv[index]);
        const spec = level && level.find((c) => c.name === argv[index] || c.aliases?.includes(argv[index]));
        if (spec?.subcommands && depth < 3) {
            const subFlags = mergeFlags(globalFlags, spec.flags, ...spec.subcommands.map((s) => s.flags));
            take(subFlags, spec.subcommands, depth + 1);
        }
    };
    take(globalFlags, table, 0);
    return { words, rest: argv.filter((_, i) => !used.has(i)) };
}

function renderError(error: QdError, prog: string, json: boolean, deps: Deps, color: boolean): void {
    const hint = error.hint ? error.hint.split('{prog}').join(prog) : undefined;
    if (json) {
        deps.stdout(safeJson({ error: { code: error.code, message: error.message, hint: hint ?? null } }) + '\n');
        return;
    }
    const red = (s: string) => (color ? `\u001b[31m${s}\u001b[39m` : s);
    // messages can carry store or npm text: strip control characters (the colour above is added after)
    deps.stderr(`${prog} ${red('error')} ${sanitize(error.code)}: ${sanitize(error.message, { keepNewlines: true })}\n`);
    if (hint) deps.stderr(`  ${sanitize(hint, { keepNewlines: true })}\n`);
}

/**
 * Runs the tool and returns the exit code; never calls process.exit. Every outside effect
 * (env, cwd, output, prompts, network, child processes) goes through `deps`.
 */
export async function run(argv: string[], partial: Partial<Deps> = {}): Promise<number> {
    const deps: Deps = { ...defaultDeps(), ...partial };
    const prog = programName(deps.argv1, deps.env);
    const json = argv.includes('--json');
    const color = colorsEnabled(deps.env, deps.isTTY);

    try {
        const { words, rest } = splitCommandWords(argv, commandTable);
        const helpEnv = () => ({ prog, version: LIBRARY_VERSION, table: commandTable, globalFlags, envVars, c: makeColors(color) });

        if (words.length === 0) {
            const wantsVersion = rest.includes('--version') || rest.includes('-v');
            if (wantsVersion) {
                deps.stdout(json ? safeJson({ version: LIBRARY_VERSION }) + '\n' : `${LIBRARY_VERSION}\n`);
                return 0;
            }
            const unknownFlag = rest.find((t) => t.startsWith('-') && t !== '--' && !globalFlags.some((f) => t === `--${f.name}` || t.startsWith(`--${f.name}=`) || (f.short && t === `-${f.short}`)));
            if (unknownFlag) {
                throw new QdError('EUSAGE', `unknown flag "${unknownFlag}"`, { hint: `Run: ${prog} help` });
            }
            deps.stdout(resolveMarks(renderOverview(helpEnv())) + '\n');
            return 0;
        }

        const { path: chain, rest: unused } = resolveWords(commandTable, words);
        if (chain.length === 0 || unused.length > 0) {
            const level = chain.length ? chain[chain.length - 1].subcommands ?? [] : commandTable;
            const typed = unused[0] ?? words[0];
            const near = closest(typed, level.flatMap((c) => [c.name, ...(c.aliases ?? [])]));
            const full = [...chain.map((c) => c.name), typed].join(' ');
            throw new QdError('EUSAGE', `unknown command "${full}"${near ? `. Did you mean "${[...chain.map((c) => c.name), near].join(' ')}"?` : ''}`, {
                hint: `Run: ${prog} help${chain.length ? ' ' + chain.map((c) => c.name).join(' ') : ''}`,
            });
        }

        const command = chain[chain.length - 1];
        const flags = mergeFlags(globalFlags, command.flags);
        const parsed: Parsed = parseCommandArgs(prog, chain, rest, flags);

        if (parsed.flags.help) {
            deps.stdout(resolveMarks(renderCommandHelp(helpEnv(), chain)) + '\n');
            return 0;
        }
        if (parsed.flags.version) {
            deps.stdout(parsed.flags.json ? safeJson({ version: LIBRARY_VERSION }) + '\n' : `${LIBRARY_VERSION}\n`);
            return 0;
        }

        validateArgs(prog, chain, parsed.args);
        const ctx = createContext({ deps, prog, commands: commandTable, flags: parsed.flags });
        ctx.debug(`${usageLine(prog, chain)} (registry ${ctx.registry})`);
        const code = await command.run(ctx, parsed);
        return typeof code === 'number' ? code : 0;
    } catch (error) {
        if (error instanceof QdError) {
            renderError(error, prog, json, deps, color);
            return error.exitCode;
        }
        if ((error as Error)?.name === 'ExitPromptError') return 130; // Ctrl+C in a prompt
        const message = error instanceof Error ? error.message : String(error);
        renderError(new QdError('EUNKNOWN', message), prog, json, deps, color);
        if (argv.includes('--verbose') && error instanceof Error && error.stack) deps.stderr(error.stack + '\n');
        return EXIT_FAILURE;
    }
}
