import { CliProcessCommand, quoteShellWord, splitShellWords } from '@qodalis/cli-core';
import { CliTestHarness } from '@qodalis/cli-testing';
import { parseOptions, OptionSpec, OptionsError, ParsedOptions, toDescriptors } from '../lib/automation/options';
import { parseParam, readParameters } from '../lib/automation/params';
import { RawJson, serializeBody } from '../lib/raw-json';
import { terminalSafeJson } from '../lib/automation/runtime';
import { rowObjects, uniqueNames, csvOfSet, columnsOf } from '../lib/automation/render';
import { followPages } from '../lib/automation/paging';
import { exitCodeOf, fail, succeed, failureBody } from '../lib/automation/outcome';
import { automationCommands } from '../lib/automation';

const SPECS: OptionSpec[] = [
    { name: 'source', aliases: ['s'], kind: 'string', description: '' },
    { name: 'param', aliases: ['p'], kind: 'list', description: '' },
    { name: 'yes', aliases: ['y'], kind: 'boolean', description: '' },
    { name: 'json', kind: 'boolean', description: '' },
    { name: 'size', kind: 'string', description: '' },
];

/** Runs `line` through the real engine (parser, descriptors) and reads the options the way the commands do. */
async function read(line: string, specs: OptionSpec[] = SPECS): Promise<ParsedOptions> {
    const harness = new CliTestHarness();
    let seen: CliProcessCommand | undefined;
    harness.registerProcessor({
        command: 'probe',
        description: 'probe',
        acceptsRawInput: true,
        parameters: toDescriptors(specs),
        async processCommand(command: CliProcessCommand) {
            seen = command;
        },
    });
    await harness.execute(line);
    if (!seen) throw new Error(`the probe did not run for: ${line}`);
    return parseOptions(seen, specs);
}

describe('option reading', () => {
    it('keeps every value as the exact text written (no number coercion)', async () => {
        const o = await read('probe --source 007 --size=18446744073709551615 SELECT');
        expect(o.str('source')).toBe('007');
        expect(o.str('size')).toBe('18446744073709551615');
        expect(o.positionals).toEqual(['SELECT']);
    });

    it('reads lists, aliases, booleans, --no-x and --flag=false', async () => {
        const o = await read('probe -p a=1 --param b=2 -s main -y --no-json');
        expect(o.list('param')).toEqual(['a=1', 'b=2']);
        expect(o.str('source')).toBe('main');
        expect(o.bool('yes')).toBe(true);
        expect(o.bool('json')).toBe(false);
        expect((await read('probe --yes=false')).bool('yes')).toBe(false);
        await expectAsync(read('probe --yes=maybe')).toBeRejectedWithError(OptionsError);
    });

    it('does not take a quoted word that starts with a dash for an option', async () => {
        const o = await read('probe "-- a comment\nSELECT 1" --json');
        expect(o.positionals).toEqual(['-- a comment\nSELECT 1']);
        expect(o.bool('json')).toBe(true);
    });

    it('refuses unknown options and a missing value', async () => {
        await expectAsync(read('probe --nope')).toBeRejectedWithError(/Unknown option --nope/);
        await expectAsync(read('probe --source')).toBeRejectedWithError(/needs a value/);
    });

    it('whole-number options are range checked', async () => {
        const o = await read('probe --size 0');
        expect(() => o.int('size', 1, 100)).toThrowError(/whole number from 1 to 100/);
        expect((await read('probe --size 7')).int('size', 1, 100)).toBe(7);
        expect((await read('probe')).int('size', 1, 100)).toBeUndefined();
    });

    it('takes the object form of run() verbatim', async () => {
        const harness = new CliTestHarness();
        let seen: CliProcessCommand | undefined;
        harness.registerProcessor({
            command: 'probe',
            description: 'probe',
            parameters: toDescriptors(SPECS),
            async processCommand(command: CliProcessCommand) {
                seen = command;
            },
        });
        await harness.run({ command: 'probe', args: ['-- a comment'], options: { source: '0042', param: ['a=1', 'b=2'], yes: true } });
        const o = parseOptions(seen!, SPECS);
        expect(o.str('source')).toBe('0042');
        expect(o.list('param')).toEqual(['a=1', 'b=2']);
        expect(o.bool('yes')).toBe(true);
        expect(o.positionals).toEqual(['-- a comment']);
    });
});

describe('typed parameters', () => {
    it('reads text, number, bool, null and json', () => {
        expect(parseParam('a=hello world').slice(0, 2)).toEqual(['a', 'hello world']);
        expect(parseParam('a:text=5').slice(0, 2)).toEqual(['a', '5']);
        expect(parseParam('a:bool=true').slice(0, 2)).toEqual(['a', true]);
        expect(parseParam('a:bool=0').slice(0, 2)).toEqual(['a', false]);
        expect(parseParam('a:null').slice(0, 2)).toEqual(['a', null]);
        expect(parseParam('a=').slice(0, 2)).toEqual(['a', '']);
        expect(parseParam('a:json=[1,2]')[1] instanceof RawJson).toBeTrue();
        // Beyond 2^53 a number travels as its text, typed integer (a double would round it)
        expect(parseParam('a:number=9007199254740993').slice(1)).toEqual(['9007199254740993', 'integer']);
    });

    it('refuses what it cannot type', () => {
        expect(() => parseParam('a:number=abc')).toThrowError(/needs a number/);
        expect(() => parseParam('a:bool=maybe')).toThrowError(/true or false/);
        expect(() => parseParam('a:json={')).toThrowError(/valid JSON/);
        expect(() => parseParam('a:wat=1')).toThrowError(/unknown type/);
        expect(() => parseParam('a:null=1')).toThrowError(/no value/);
        expect(() => parseParam('=1')).toThrowError(/name=value/);
        expect(() => parseParam('novalue')).toThrowError(/needs a value/);
    });

    it('writes numbers and json into the request as typed, so a 64-bit integer keeps every digit', () => {
        const body = serializeBody({
            parameters: { n: new RawJson('9007199254740993'), ids: new RawJson('[1, 2]'), s: '"quoted"', t: 'x' },
        });
        expect(body).toBe('{"parameters":{"n":9007199254740993,"ids":[1, 2],"s":"\\"quoted\\"","t":"x"}}');
        expect(serializeBody({ a: 1 })).toBe('{"a":1}');
    });

    it('--params alone is sent as written; with --param the two are merged and --param wins', async () => {
        const PARAMS: OptionSpec[] = [
            { name: 'params', kind: 'string', description: '' },
            { name: 'param', kind: 'list', description: '' },
        ];
        const only = await read(`probe --params '{"id":9007199254740993}'`, PARAMS);
        const alone = readParameters(only) as RawJson;
        expect(alone.text).toBe('{"id":9007199254740993}');
        const both = await read(`probe --params '{"id":1,"k":"v"}' --param id:number=2`, PARAMS);
        const merged = readParameters(both) as Record<string, unknown>;
        expect(serializeBody(merged)).toBe('{"id":2,"k":"v"}');
        expect(readParameters(await read('probe', []))).toBeUndefined();
    });

    it('--params must be a JSON object', async () => {
        const spec: OptionSpec[] = [
            { name: 'params', kind: 'string', description: '' },
            { name: 'param', kind: 'list', description: '' },
        ];
        for (const bad of ['[1]', '5', 'nope', 'null']) {
            const opts = await read(`probe --params '${bad}'`, spec);
            expect(() => readParameters(opts)).toThrowError(/JSON object/);
        }
    });
});

describe('terminal-safe JSON', () => {
    it('escapes C1 controls, line separators and bidi overrides, and nothing else', () => {
        const text = '{"a":"x\u009b31m ‮","b":"é"}';
        const safe = terminalSafeJson(text);
        expect(safe).toBe('{"a":"x\\u009b31m\\u2028\\u202e","b":"é"}');
        expect(JSON.parse(safe)).toEqual(JSON.parse(text));
    });
});

describe('rows as JSON objects', () => {
    it('names columns that share a name like the server exports do', () => {
        expect(uniqueNames(['id', 'id', 'x', 'id'])).toEqual(['id', 'id_2', 'x', 'id_3']);
        const set: any = { columns: ['id', 'id'], rows: [[1, 2]], rowCount: 1, truncated: false, executionTime: 0 };
        expect(rowObjects(set)).toEqual([{ id: 1, id_2: 2 }]);
        expect(csvOfSet(set)).toBe('id,id\n1,2');
    });

    it('document rows are their own objects and their columns are the keys', () => {
        const set: any = { columns: null, rows: [{ a: 1 }, { b: 2 }], rowCount: 2, truncated: false, executionTime: 0 };
        expect(rowObjects(set)).toEqual([{ a: 1 }, { b: 2 }]);
        expect(columnsOf(set)).toEqual(['a', 'b']);
    });
});

describe('paging walker', () => {
    it('follows pages until a short page, the total or the cap', async () => {
        const pages = [[1, 2], [3, 4], [5]];
        const walked = await followPages<number[]>(
            { page: 1, size: 2 },
            false,
            100,
            2,
            async (read) => ({ kind: 'ok', data: pages[read.page - 1] ?? [], status: 200, headers: new Headers() }),
            (d) => ({ count: d.length }),
        );
        expect(walked.failure).toBeUndefined();
        expect(walked.pages).toEqual(pages);
        expect(walked.capped).toBeFalse();
    });

    it('stops at the cap and says so; a failed page ends the walk', async () => {
        const capped = await followPages<number[]>(
            { page: 1, size: 2 },
            false,
            3,
            2,
            async () => ({ kind: 'ok', data: [1, 2], status: 200, headers: new Headers() }),
            (d) => ({ count: d.length, total: 100 }),
        );
        expect(capped.capped).toBeTrue();
        expect(capped.pages!.length).toBe(2);
        const failed = await followPages<number[]>(
            { page: 1, size: 2 },
            false,
            100,
            2,
            async () => ({ kind: 'failed', error: 'boom' }),
            () => ({ count: 0 }),
        );
        expect(failed.failure?.kind).toBe('failed');
    });

    it('follows cursors until there is none', async () => {
        const seen: (string | undefined)[] = [];
        const walked = await followPages<{ next?: string }>(
            { page: 1, size: 2 },
            true,
            100,
            2,
            async (read) => {
                seen.push(read.cursor);
                return { kind: 'ok', data: read.cursor === undefined ? { next: 'a' } : read.cursor === 'a' ? { next: 'b' } : {}, status: 200, headers: new Headers() };
            },
            (d) => ({ count: 1, nextCursor: d.next }),
        );
        expect(seen).toEqual([undefined, 'a', 'b']);
        expect(walked.capped).toBeFalse();
    });
});

describe('outcomes', () => {
    it('exit status: 0, 1, and 2 for a confirmation that is needed', () => {
        expect(exitCodeOf(succeed({}))).toBe(0);
        expect(exitCodeOf(fail('read_only', 'x'))).toBe(1);
        expect(exitCodeOf(fail('confirmation_required', 'x'))).toBe(2);
    });

    it('a failure is { success: false, error, errorCode } plus its extra fields', () => {
        expect(failureBody(fail('not_found', 'gone', { id: 'a' }))).toEqual({ success: false, error: 'gone', errorCode: 'not_found', id: 'a' });
    });
});

describe('command tree', () => {
    const walk = (list: any[], path: string[] = []): { path: string[]; p: any }[] =>
        list.flatMap((p) => [{ path: [...path, p.command], p }, ...walk(p.processors ?? [], [...path, p.command])]);

    it('has every operation and each command and option is described', () => {
        const all = walk(automationCommands());
        const names = all.map((e) => e.path.join(' '));
        for (const expected of ['sources', 'use', 'schema', 'objects', 'describe', 'browse', 'count', 'query', 'explain', 'cancel', 'export', 'saved', 'saved list', 'saved show', 'saved save', 'saved update', 'saved delete', 'saved run']) {
            expect(names).toContain(expected);
        }
        for (const { path, p } of all) {
            expect((p.description ?? '').length).withContext(path.join(' ')).toBeGreaterThan(10);
            for (const parameter of p.parameters ?? []) {
                expect(parameter.description.length).withContext(`${path.join(' ')} --${parameter.name}`).toBeGreaterThan(5);
            }
            const optionNames = (p.parameters ?? []).map((x: any) => x.name);
            for (const common of ['server', 'source', 'output', 'json']) expect(optionNames).toContain(common);
        }
    });

    it('a query with quotes, newlines, dollars, braces and pipes survives quoteShellWord', () => {
        for (const text of ['a "b" c', "it's", 'x\ny', '{"a":{"$gt":1}}', 'a|b>c;d&&e', '$HOME `x` $(y)', '{a,b}', 'back\\slash']) {
            expect(splitShellWords(quoteShellWord(text))).toEqual([text]);
        }
    });
});
