import { CommandSpec, DOCS_URL, docsUrl, fill } from './command';
import { envVars, errorCodes, exitCodes, globalFlags } from './globals';
import { commandTable } from './command-table';
import { LIBRARY_VERSION } from './lib/version';

function commandJson(spec: CommandSpec, prog: string, parents: string[]): unknown {
    return {
        name: spec.name,
        path: [...parents, spec.name].join(' '),
        aliases: spec.aliases ?? [],
        group: spec.group,
        summary: spec.summary,
        usage: `${prog} ${[...parents, spec.usage].join(' ')}`.replace(/\s+/g, ' '),
        description: spec.description ?? spec.summary,
        flags: spec.flags,
        args: spec.args ?? [],
        examples: spec.examples.map((example) => fill(example, prog)),
        npmEquivalent: spec.npmEquivalent ?? null,
        docs: docsUrl(spec),
        subcommands: (spec.subcommands ?? []).map((sub) => commandJson(sub, prog, [...parents, spec.name])),
    };
}

/** The whole command reference as plain data (the docs site's generator and the tests read it). */
export function renderReferenceJson(prog = 'qd'): unknown {
    return {
        program: prog,
        version: LIBRARY_VERSION,
        docs: DOCS_URL,
        globalFlags,
        envVars,
        errorCodes: errorCodes.map((e) => ({ ...e, whatToDo: fill(e.whatToDo, prog) })),
        exitCodes,
        commands: commandTable.map((spec) => commandJson(spec, prog, [])),
    };
}
