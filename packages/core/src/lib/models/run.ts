import type { ICliTranslationService } from '../interfaces/services';

/**
 * Calling commands from code: what `run()` takes and gives back, and how a command is described to a program.
 */

/** A command to run: a command line, or a command and its arguments given as data (nothing is parsed or coerced). */
export type CliRunCommand =
    | string
    | {
          /**
           * The full command path, as a string (`'data-explorer saved run'`) or as an array of words
           * (`['data-explorer', 'saved', 'run']`). Every word must name a command or sub-command (or an alias):
           * a word that does not resolves to exit code 127 and names it. Arguments never go here: they are `args`.
           */
          command: string | string[];
          /**
           * Positional arguments, one by one and never joined: they reach the command as `command.positionals`
           * (and as `command.value`, each word quoted so that the word boundaries survive a re-parse).
           */
          args?: string[];
          /**
           * Option values by name, passed verbatim (`command.args`); a value keeps its type, `'0042'` stays text.
           * An option declared `repeatable` always arrives as an array (a single value becomes a one-element array).
           */
          options?: Record<string, unknown>;
      };

/** Exit codes `run()` reports for what it ended itself. */
export const CliRunExitCode = {
    /** The command was aborted (the caller's signal, or its parent's abort): the shell convention for SIGINT. */
    Aborted: 130,
    /** `timeoutMs` passed: the convention of `timeout(1)`. */
    Timeout: 124,
    /** The command does not exist. */
    NotFound: 127,
} as const;

export interface CliRunOptions {
    /** Aborts the command: its `context.signal` fires and `run` ends with `error.code: 'aborted'` and exit code 130. */
    signal?: AbortSignal;
    /**
     * Collect what the command writes into `output` (and `error.message`) instead of printing it.
     * @default true
     */
    capture?: boolean;
    /**
     * Whether the command may reach a person. When false, `readLine`, `readConfirm`, `readSelect` and the other
     * prompts reject with an error (`error.code: 'prompt'`), and entering full-screen mode, entering a context
     * processor or submitting a line to the terminal is refused (`error.code: 'interactive'`, exit code 1, like any failure): a
     * non-interactive run never takes over the person's terminal.
     * @default false
     */
    interactive?: boolean;
    /**
     * Stop the command after this many milliseconds: `error.code: 'timeout'`, exit code 124. The command is also
     * aborted. When `interactive` is false and this is not given, the run stops after 60,000 ms; `0` means no
     * timeout. An interactive run has no default timeout (a person is answering).
     */
    timeoutMs?: number;
    /** Piped input: what the command receives as `command.data`, as if `cmd` followed `input | `. */
    input?: unknown;
    /**
     * Resolve the command among the commands of the person's current context processor (the sub-commands of the
     * REPL they are in) instead of the root commands. A run is a fresh program call, so the default is the root.
     * @default false
     */
    inContext?: boolean;
}

export interface CliCommandResult {
    /** 0 when the command succeeded. 130 aborted, 124 timed out, 127 not found, otherwise what the command exited with (a negative code is reported as 1). */
    exitCode: number;
    /**
     * What the command returned with `context.process.output(...)`, and nothing else: a command that only wrote text
     * has no `data` (its text is in `output`), so a program never mistakes screen text for a structured value.
     */
    data?: unknown;
    /** What the command wrote to the terminal (stdout and diagnostics), with colours removed; only with `capture`. */
    output?: string;
    /** Set when `exitCode` is not 0. */
    error?: {
        message: string;
        /** `aborted`, `timeout`, `not_found`, `prompt`, `interactive`, or the `errorCode` of the command's failure object, else `failed`. */
        code?: string;
        /** The `name` of the error a command threw (`'TypeError'`, ...), when it threw one. */
        name?: string;
    };
}

/** What `describe()` lists for one parameter. */
export interface CliParameterDescription {
    name: string;
    aliases?: string[];
    type: string;
    required: boolean;
    default?: unknown;
    description: string;
    /** The values it accepts, when declared. */
    allowedValues?: string[];
    /** Labels of the allowed values, by value, when the language pack has them. */
    allowedValueLabels?: Record<string, string>;
    examples?: string[];
    /** The option may be given several times (`type: 'array'` or `repeatable`). */
    repeatable: boolean;
}

/** What `describe()` lists for one command and, nested, its sub-commands. JSON-serialisable. */
export interface CliCommandDescription {
    name: string;
    /** The full command path: `['data-explorer', 'saved', 'run']`. */
    path: string[];
    aliases?: string[];
    description?: string;
    longDescription?: string;
    /** The module or plugin it comes from. */
    module?: string;
    version?: string;
    parameters: CliParameterDescription[];
    /** The command takes free text after its name (`command.value`, `command.positionals`). */
    acceptsValue: boolean;
    examples?: string[];
    /** `--json` prints exactly one JSON line (see the structured output convention). */
    structuredOutput: boolean;
    hidden?: boolean;
    commands: CliCommandDescription[];
}

export interface CliDescribeOptions {
    /**
     * The language of the descriptions: `'en'` for English (the literal text), another code for that language pack.
     * Default: the current locale. Names, aliases, types and values are never translated.
     */
    locale?: string;
    /** Read the descriptions through this translator (default: the registry's, set by the engine). */
    translator?: ICliTranslationService;
    /** Only this command (its words, `'data-explorer saved'`), with its sub-commands. */
    command?: string;
    /** Include commands marked `hidden`. @default false */
    includeHidden?: boolean;
}
