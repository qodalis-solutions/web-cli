import { CLI_JSON_OPTION, escapeJsonForTerminal, isJsonOutput, writeJsonResult } from '../lib/utils/json-output';
import { CliRunExitCode } from '../lib/models/run';

describe('structured output convention', () => {
    it('--json (or --output json) asks for JSON; nothing else does', () => {
        expect(CLI_JSON_OPTION).toBe('json');
        expect(isJsonOutput({ json: true })).toBeTrue();
        expect(isJsonOutput({ output: 'JSON' })).toBeTrue();
        expect(isJsonOutput({ output: 'table' })).toBeFalse();
        expect(isJsonOutput({ json: 'yes' })).toBeFalse();
        expect(isJsonOutput({})).toBeFalse();
        expect(isJsonOutput(undefined)).toBeFalse();
    });

    it('escapes what a terminal could act on and leaves the JSON the same', () => {
        const text = '{"a":"x\u009b31m ‮","b":"é"}';
        const safe = escapeJsonForTerminal(text);
        expect(safe).toBe('{"a":"x\\u009b31m\\u2028\\u202e","b":"é"}');
        expect(JSON.parse(safe)).toEqual(JSON.parse(text));
    });

    function fakeContext() {
        const lines: string[] = [];
        const process = { data: undefined as unknown, exitCode: undefined as number | undefined, output(d: unknown) { this.data = d; }, exit(code?: number) { this.exitCode = code; } };
        return { lines, process, context: { writer: { writeln: (t: string) => lines.push(t) }, process } as any };
    }

    it('writeJsonResult returns the data and prints exactly one JSON line', () => {
        const { lines, process, context } = fakeContext();
        writeJsonResult(context, { a: 1 });
        expect(lines).toEqual(['{"a":1}']);
        expect(process.data).toEqual({ a: 1 });
        expect(process.exitCode).toBeUndefined();
    });

    it('prints a given text as it is (a server answer passed through) and exits with the code asked', () => {
        const { lines, process, context } = fakeContext();
        writeJsonResult(context, { success: false }, { text: '{ "success":false }', exitCode: 2 });
        expect(lines).toEqual(['{ "success":false }']);
        expect(process.exitCode).toBe(2);
    });

    it('the exit codes run() reports are the shell conventions', () => {
        expect(CliRunExitCode).toEqual({ Aborted: 130, Timeout: 124, NotFound: 127 });
    });
});

describe('structured output convention: --output as a file name', () => {
    it('{ output: false } ignores --output json (a command whose --output names a file) but not --json', () => {
        expect(isJsonOutput({ output: 'json' }, { output: false })).toBeFalse();
        expect(isJsonOutput({ output: 'json' }, {})).toBeTrue();
        expect(isJsonOutput({ json: true, output: 'a.txt' }, { output: false })).toBeTrue();
    });
});
