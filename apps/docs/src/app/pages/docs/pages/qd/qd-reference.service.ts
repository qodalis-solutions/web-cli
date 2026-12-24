import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, shareReplay } from 'rxjs';

export interface QdFlag {
    name: string;
    short?: string;
    type: 'boolean' | 'string';
    valueName?: string;
    description: string;
    default?: string | boolean;
    choices?: string[];
}

export interface QdArg {
    name: string;
    required?: boolean;
    variadic?: boolean;
    description: string;
    choices?: string[];
}

export interface QdCommand {
    name: string;
    path: string;
    aliases: string[];
    group: string;
    summary: string;
    usage: string;
    description: string;
    flags: QdFlag[];
    args: QdArg[];
    examples: string[];
    npmEquivalent: string | null;
    docs: string;
    subcommands: QdCommand[];
}

export interface QdReference {
    program: string;
    docs: string;
    globalFlags: QdFlag[];
    envVars: { name: string; description: string }[];
    errorCodes: { code: string; meaning: string; whatToDo: string }[];
    exitCodes: { code: number; meaning: string }[];
    commands: QdCommand[];
}

/** The command reference of `qd`: generated from the tool's own command table (`pnpm run qd:reference`). */
@Injectable({ providedIn: 'root' })
export class QdReferenceService {
    private readonly http = inject(HttpClient);

    /** Loaded once, shared by the reference and troubleshooting pages. */
    readonly reference$: Observable<QdReference> = this.http
        .get<QdReference>('assets/qd/command-reference.json')
        .pipe(shareReplay(1));
}

/** `--name <value>` with its short form, as shown in usage. */
export function flagLabel(flag: QdFlag): string {
    const long = `--${flag.name}${flag.type === 'string' ? ` <${flag.valueName ?? 'value'}>` : ''}`;
    return flag.short ? `-${flag.short}, ${long}` : long;
}

/** Commands and their sub-commands as one list, in table order. */
export function flatten(commands: QdCommand[]): QdCommand[] {
    return commands.flatMap((command) => [command, ...flatten(command.subcommands)]);
}

export function anchor(command: QdCommand): string {
    return command.path.replace(/\s+/g, '-');
}
