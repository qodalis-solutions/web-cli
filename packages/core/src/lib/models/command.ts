export type CliProcessCommand = {
    /**
     * The command that was entered
     */
    command: string;

    /**
     * Pipeline data passed from the previous command in a pipe chain.
     * When commands are piped (e.g. `cmd1 | cmd2`), the output of `cmd1`
     * is captured and passed here as input to `cmd2`. The shape depends
     * on what the upstream command produced (string, JSON object, array, etc.).
     */
    data?: any;

    /**
     * The chain of commands that were entered
     */
    chainCommands: string[];

    /**
     * The raw command that was entered
     */
    rawCommand: string;

    /**
     * The value of the command: the text after the command (and sub-command)
     * words, flags removed, as typed (quotes included). Prefer `positionals`
     * to read arguments.
     */
    value?: string;

    /**
     * The positional arguments, split like a shell: quotes removed
     * (`"my file.txt"` is one argument), backslash escapes applied, flags
     * excluded. `cat "a b.txt" c.txt` has `['a b.txt', 'c.txt']`. Set by the
     * engine for every command; empty when there are none.
     */
    positionals?: string[];

    /**
     * The arguments that were entered. A value is typed by the parameter's descriptor: `type: 'string'` is always
     * text, `number` and `boolean` are converted, an undeclared option becomes a number or boolean when it looks like
     * one (an integer beyond `Number.MAX_SAFE_INTEGER` stays text). The text as typed is in {@link rawArgs}.
     */
    args: Record<string, any>;

    /**
     * Every option value as typed (quotes removed, nothing converted), by name and by alias; a repeated option gives
     * a list; a flag written without a value has no entry. Set for command lines; `run()` with the object form sets
     * it from the values it was given (`String(value)`).
     */
    rawArgs?: Record<string, string | string[]>;
};
