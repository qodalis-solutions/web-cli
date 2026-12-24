import { CommandSpec, FlagSpec } from './command';
import { mergeFlags } from './args';

export const SHELLS = ['bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

interface Node {
    /** Words that lead here: [] for the root, ['owner'], ['owner', 'claim']. */
    words: string[];
    spec?: CommandSpec;
    children: CommandSpec[];
    flags: FlagSpec[];
    values: string[];
}

/** Flattens the table into the nodes a completion script needs. Derived only from the table. */
function nodes(table: CommandSpec[], globalFlags: FlagSpec[]): Node[] {
    const result: Node[] = [{ words: [], children: table, flags: globalFlags, values: [] }];
    const visit = (spec: CommandSpec, words: string[]) => {
        const flags = mergeFlags(globalFlags, spec.flags);
        const values = (spec.args ?? []).flatMap((arg) => arg.choices ?? []);
        for (const name of [spec.name, ...(spec.aliases ?? [])]) {
            result.push({ words: [...words, name], spec, children: spec.subcommands ?? [], flags, values });
        }
        for (const sub of spec.subcommands ?? []) visit(sub, [...words, spec.name]);
    };
    for (const spec of table) visit(spec, []);
    return result;
}

const names = (specs: CommandSpec[]) => specs.flatMap((s) => [s.name, ...(s.aliases ?? [])]);
const longFlags = (flags: FlagSpec[]) => flags.flatMap((f) => [`--${f.name}`, ...(f.short ? [`-${f.short}`] : [])]);
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function completionScript(shell: Shell, table: CommandSpec[], globalFlags: FlagSpec[], progs: string[] = ['qd', 'qodalis']): string {
    const all = nodes(table, globalFlags);
    if (shell === 'bash') return bash(all, progs);
    if (shell === 'zsh') return zsh(all, progs);
    return fish(all, table, globalFlags, progs);
}

function bash(all: Node[], progs: string[]): string {
    const cases = all
        .filter((n) => n.words.length > 0)
        .map((n) => `        ${shellQuote(n.words.join(' '))}) opts=${shellQuote([...names(n.children), ...n.values, ...longFlags(n.flags)].join(' '))} ;;`);
    const root = all[0];
    return `# bash completion for ${progs.join(' and ')}, generated from the command table
_qd_completion() {
    local cur="\${COMP_WORDS[COMP_CWORD]}" path="" opts i word
    for ((i = 1; i < COMP_CWORD; i++)); do
        word="\${COMP_WORDS[i]}"
        case "$word" in -*) continue ;; esac
        path="\${path:+$path }$word"
    done
    case "$path" in
${cases.join('\n')}
        *) opts=${shellQuote([...names(root.children), ...longFlags(root.flags)].join(' '))} ;;
    esac
    COMPREPLY=($(compgen -W "$opts" -- "$cur"))
}
complete -F _qd_completion ${progs.join(' ')}
`;
}

function zsh(all: Node[], progs: string[]): string {
    const describe = (specs: CommandSpec[]) =>
        specs.flatMap((s) => [s.name, ...(s.aliases ?? [])].map((n) => shellQuote(`${n}:${s.summary.replace(/:/g, '\\:')}`))).join(' ');
    const cases = all
        .filter((n) => n.words.length > 0)
        .map((n) => {
            return `        ${shellQuote(n.words.join(' '))})${n.children.length ? ` _cmds=(${describe(n.children)});` : ''} _vals=(${n.values.map(shellQuote).join(' ')}); _flags=(${longFlags(n.flags).map(shellQuote).join(' ')}) ;;`;
        });
    const root = all[0];
    return `#compdef ${progs.join(' ')}
# zsh completion, generated from the command table
_qd() {
    local -a _cmds _vals _flags
    local path="" i
    for ((i = 2; i < CURRENT; i++)); do
        [[ "\${words[i]}" == -* ]] && continue
        path="\${path:+$path }\${words[i]}"
    done
    case "$path" in
${cases.join('\n')}
        *) _cmds=(${describe(root.children)}); _flags=(${longFlags(root.flags).map(shellQuote).join(' ')}) ;;
    esac
    (( \${#_cmds} )) && _describe 'command' _cmds
    (( \${#_vals} )) && compadd -- "\${_vals[@]}"
    [[ "\${words[CURRENT]}" == -* ]] && compadd -- "\${_flags[@]}"
}
compdef _qd ${progs.join(' ')}
`;
}

function fish(all: Node[], table: CommandSpec[], globalFlags: FlagSpec[], progs: string[]): string {
    const lines = ['# fish completion, generated from the command table'];
    const esc = (s: string) => s.replace(/'/g, "\\'");
    for (const prog of progs) {
        lines.push(`complete -c ${prog} -f`);
        for (const spec of table) {
            for (const name of [spec.name, ...(spec.aliases ?? [])]) {
                lines.push(`complete -c ${prog} -n '__fish_use_subcommand' -a ${name} -d '${esc(spec.summary)}'`);
            }
        }
        for (const flag of globalFlags) lines.push(flagLine(prog, '', flag));
        for (const node of all.filter((n) => n.words.length === 1)) {
            const word = node.words[0];
            const condition = `'__fish_seen_subcommand_from ${word}'`;
            for (const flag of node.spec!.flags) lines.push(flagLine(prog, condition, flag));
            for (const sub of node.children) {
                for (const name of [sub.name, ...(sub.aliases ?? [])]) {
                    lines.push(`complete -c ${prog} -n ${condition} -a ${name} -d '${esc(sub.summary)}'`);
                }
            }
            for (const value of node.values) lines.push(`complete -c ${prog} -n ${condition} -a ${value}`);
        }
    }
    return lines.join('\n') + '\n';
}

function flagLine(prog: string, condition: string, flag: FlagSpec): string {
    const parts = [`complete -c ${prog}`];
    if (condition) parts.push(`-n ${condition}`);
    if (flag.short) parts.push(`-s ${flag.short}`);
    parts.push(`-l ${flag.name}`);
    if (flag.type === 'string') parts.push(flag.choices ? `-x -a '${flag.choices.join(' ')}'` : '-r');
    parts.push(`-d '${flag.description.replace(/'/g, "\\'")}'`);
    return parts.join(' ');
}
