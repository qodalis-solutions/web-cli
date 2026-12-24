import * as path from 'path';
import { CommandSpec } from '../command';
import { globalFlags } from '../globals';
import { SHELLS, Shell, completionScript } from '../completion-script';
import { QdError } from '../errors';

const installHints = (prog: string): Record<Shell, string[]> => ({
    bash: [`# bash: add to ~/.bashrc`, `source <(${prog} completion bash)`],
    zsh: [`# zsh: add to ~/.zshrc`, `source <(${prog} completion zsh)`],
    fish: [`# fish: save once`, `${prog} completion fish > ~/.config/fish/completions/${prog}.fish`],
});

export const completionCommand: CommandSpec = {
    name: 'completion',
    group: 'Tools',
    summary: 'Print a shell completion script',
    usage: 'completion [bash|zsh|fish]',
    description: 'Prints the completion script for a shell, generated from the command table. Without a shell it prints how to install it for yours.',
    flags: [],
    args: [{ name: 'shell', description: 'Shell to complete for', choices: [...SHELLS] }],
    examples: ['{prog} completion zsh', 'source <({prog} completion bash)', '{prog} completion'],
    npmEquivalent: 'npm completion',
    docs: 'qd/reference',
    async run(ctx, { args }) {
        const shell = args[0];
        if (shell) {
            if (!(SHELLS as readonly string[]).includes(shell)) {
                throw new QdError('EUSAGE', `unknown shell "${shell}" (bash, zsh or fish)`, { hint: `Usage: ${ctx.prog} completion [bash|zsh|fish]` });
            }
            const script = completionScript(shell as Shell, ctx.commands, globalFlags);
            ctx.emit({ shell, script }, script.replace(/\n$/, ''));
            return;
        }
        const detected = path.basename(ctx.env.SHELL ?? '') as Shell;
        const hints = installHints(ctx.prog);
        const shown = (SHELLS as readonly string[]).includes(detected) ? [detected] : [...SHELLS];
        ctx.emit({ shells: shown, hints: Object.fromEntries(shown.map((s) => [s, hints[s]])) }, shown.flatMap((s, i) => [...(i ? [''] : []), ...hints[s]]));
    },
};
