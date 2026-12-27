import { Rig, json } from './automation-rig';
import { parseParam } from '../lib/automation/params';

const DONE = { success: true, source: 'main', executionTime: 1, columns: ['a'], rows: [[1]], rowCount: 1, truncated: false, error: null };

describe('--param sends parameterTypes (exact numbers)', () => {
    let rig: Rig;
    beforeEach(() => {
        rig = new Rig();
        rig.on('POST', '/execute', json(DONE));
        rig.on('POST', '/explain', json({ success: true, source: 'main', plan: [] }));
        rig.on('POST', '/export', new Response('a\n1\n', { status: 200, headers: { 'Content-Type': 'text/csv' } }));
    });
    afterEach(() => rig.dispose());

    it('parseParam: typed forms carry their contract type; what a double cannot hold travels as a string', () => {
        expect(parseParam('id:number=5')[2]).toBe('number');
        expect(parseParam('id:integer=9007199254740993').slice(1)).toEqual(['9007199254740993', 'integer']);
        expect(parseParam('id:number=9007199254740993').slice(1)).toEqual(['9007199254740993', 'integer']);
        expect(parseParam('p:number=0.12345678901234567891').slice(1)).toEqual(['0.12345678901234567891', 'decimal']);
        expect(parseParam('p:decimal=1.10').slice(1)).toEqual(['1.10', 'decimal']);
        expect(parseParam('d:date=2026-01-02').slice(1)).toEqual(['2026-01-02', 'date']);
        expect(parseParam('d:datetime=2026-01-02T03:04:05Z')[2]).toBe('datetime');
        expect(parseParam('b:bool=true').slice(1)).toEqual([true, 'boolean']);
        expect(parseParam('x:null').slice(1)).toEqual([null, 'null']);
        expect(parseParam('t=hello')[2]).toBeUndefined();
        expect(() => parseParam('i:integer=1.5')).toThrowError(/integer/);
    });

    it('query sends parameters and parameterTypes; a 64-bit integer is a string typed integer', async () => {
        await rig.run('data-explorer query "SELECT @id, @n, @t" --param id:number=9007199254740993 --param n:number=5 --param t=x --json');
        const body = rig.callsTo('/execute')[0].body;
        expect(body.parameters).toEqual({ id: '9007199254740993', n: 5, t: 'x' });
        expect(body.parameterTypes).toEqual({ id: 'integer', n: 'number' });
    });

    it('explain, export and saved run send them too', async () => {
        await rig.run('data-explorer explain "SELECT @id" --param id:integer=9007199254740993 --json');
        expect(rig.callsTo('/explain')[0].body.parameterTypes).toEqual({ id: 'integer' });
        await rig.run('data-explorer export "SELECT @id" --param id:integer=9007199254740993 --format csv --stdout --json');
        expect(rig.callsTo('/export')[0].body.parameterTypes).toEqual({ id: 'integer' });
        rig.on('GET', '/saved-queries/s1', { id: 's1', name: 'q', source: 'main', language: 'sql', query: 'SELECT @id', shared: false, version: 1, parameters: { id: 1 } });
        await rig.run('data-explorer saved run s1 --param id:decimal=1.50 --json');
        const run = rig.callsTo('/execute').pop()!.body;
        expect(run.parameters.id).toBe('1.50');
        expect(run.parameterTypes).toEqual({ id: 'decimal' });
    });

    it('invalid_parameter is reported with exit code 1, naming the parameter', async () => {
        rig.on('POST', '/execute', json({ success: false, source: 'main', error: "Parameter 'id' is not a valid integer", errorCode: 'invalid_parameter' }));
        const r = await rig.run('data-explorer query "SELECT @id" --param id:integer=12 --json');
        expect(r.exitCode).toBe(1);
        expect(rig.json(r).errorCode).toBe('invalid_parameter');
        const human = await rig.run('data-explorer query "SELECT @id" --param id:integer=12');
        expect(human.exitCode).toBe(1);
        expect(human.stderr.join(' ')).toContain("'id'");
    });
});
