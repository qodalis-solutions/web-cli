import { AiRig, sse } from './rig';
import { ProcessExitedError } from './rig';
import { retryPolicy } from '../lib/services/turn';

const CONV = { id: 'c1', title: '', status: 'idle', lastSeq: 0 };

/** A rig whose server creates conversation c1 and answers a message with the given stream. */
function rigWith(stream: string[], extra: { hold?: boolean } = {}): AiRig {
    const rig = new AiRig();
    rig.on('POST /conversations', { status: 201, json: CONV });
    rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't1', seq: 1 } });
    rig.on('GET /conversations/:id/events', { sse: stream, hold: extra.hold });
    return rig;
}

const TURN = sse('turn', 1, { turnId: 't1' });
const DONE = sse('done', 9, { status: 'completed' });

describe('ai <request>', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    it('creates a conversation, posts the message, writes the text and ends with the conversation id', async () => {
        const rig = rigWith([TURN, sse('text', 2, { messageId: 'm', delta: 'Hello ' }), sse('text', 3, { messageId: 'm', delta: 'there' }), DONE]);
        await rig.run([], { value: 'hello' });

        expect(rig.called('POST /conversations').length).toBe(1);
        expect(rig.called('POST /conversations/c1/messages')[0].body).toEqual({ text: 'hello' });
        const events = rig.called('GET /conversations/c1/events');
        expect(events.length).toBe(1);
        expect(events[0].query.get('after')).toBe('1');
        expect(rig.text).toContain('Hello there');
        expect(rig.out[rig.out.length - 1]).toContain('c1');
    });

    it('sends the X-Qd-Language header with the terminal language on every request', async () => {
        const rig = rigWith([TURN, DONE]);
        await rig.run([], { value: 'hi' });
        expect(rig.requests.length).toBeGreaterThanOrEqual(3);
        for (const request of rig.requests) expect(request.headers['x-qd-language']).toBe('de');
    });

    it('never shows an event twice (a stream that repeats a seq)', async () => {
        const rig = rigWith([TURN, sse('text', 2, { messageId: 'm', delta: 'once' }), sse('text', 2, { messageId: 'm', delta: 'once' }), DONE]);
        await rig.run([], { value: 'hi' });
        expect(rig.text.split('once').length - 1).toBe(1);
    });

    it('shows a tool call as a line, and its result blocks with the server renderer', async () => {
        const rig = rigWith([
            TURN,
            sse('tool-call', 2, { callId: 'k1', name: 'jobs_list', title: 'List the jobs', args: { a: 1 }, class: 'read' }),
            sse('tool-result', 3, { callId: 'k1', isError: false, text: 'x', truncated: false, blocks: [{ type: 'heading', text: 'Jobs', level: 2 }] }),
            DONE,
        ]);
        await rig.run([], { value: 'jobs' });
        expect(rig.text).toContain('jobs_list');
        expect(rig.text).not.toContain('List the jobs');
        expect(rig.text).toContain('Jobs');
    });

    it('does not let text, tool arguments and results from the server write control sequences', async () => {
        const evil = '\x1b]0;pwned\x07\x1b[2Jboom\x1b[31m';
        const rig = rigWith([
            TURN,
            sse('text', 2, { messageId: 'm', delta: `before ${evil} after\n` }),
            sse('tool-call', 3, { callId: 'k1', name: 't', title: `title ${evil}`, args: { path: evil }, class: 'read' }),
            sse('tool-result', 4, { callId: 'k1', isError: true, text: `failed ${evil}`, truncated: false }),
            DONE,
        ]);
        await rig.run([], { value: 'x' });
        const text = rig.text;
        expect(text).not.toContain('\x1b]');
        expect(text).not.toContain('\x07');
        expect(text).not.toContain('\x1b[2J');
        expect(text).toContain('boom');
    });

    it('prints a message for each end status that is not completed', async () => {
        const rig = rigWith([TURN, sse('done', 2, { status: 'stopped' })]);
        await rig.run([], { value: 'x' });
        expect(rig.text.toLowerCase()).toContain('stopped');

        const limit = rigWith([TURN, sse('done', 2, { status: 'limit', code: 'budget_user', message: 'You used your daily limit.' })]);
        await limit.run([], { value: 'x' });
        expect(limit.text.toLowerCase()).toContain('limit');
    });
});

describe('approvals in the terminal', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    const approval = (canGrant: boolean, preview?: unknown[]) => ({
        id: 'a1',
        callId: 'k1',
        tool: 'jobs_trigger',
        args: { id: 'j1' },
        class: 'change',
        canGrant,
        status: 'pending',
        ...(preview ? { preview } : {}),
    });

    function approvalRig(canGrant: boolean, preview?: unknown[]): AiRig {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't1', seq: 1 } });
        rig.on(
            'GET /conversations/:id/events',
            { sse: [TURN, sse('approval', 2, approval(canGrant, preview)), sse('done', 3, { status: 'waiting_approval' })] },
            { sse: [sse('text', 4, { messageId: 'm', delta: 'Triggered.' }), sse('done', 5, { status: 'completed' })] },
        );
        rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
        return rig;
    }

    it('shows the preview and offers Run, Run (don\'t ask again) and No, then posts the choice and goes on', async () => {
        const rig = approvalRig(true, [{ type: 'diff', value: '--- a\n+++ b\n-old\n+new', title: 'Change' }]);
        rig.selectAnswers = ['conversation'];
        await rig.run([], { value: 'run it' });

        expect(rig.selects.length).toBe(1);
        expect(rig.selects[0].options.map((o) => o.label)).toEqual(['Run', "Run, don't ask again", 'No']);
        expect(rig.text).toContain('+new');
        expect(rig.text).toContain('jobs_trigger');
        expect(rig.called('POST /conversations/c1/approvals/a1')[0].body).toEqual({ decision: 'approve', scope: 'conversation' });
        const streams = rig.called('GET /conversations/c1/events');
        expect(streams.length).toBe(2);
        expect(streams[1].query.get('after')).toBe('3');
        expect(rig.text).toContain('Triggered.');
    });

    it('leaves out "don\'t ask again" when the approval cannot be granted', async () => {
        const rig = approvalRig(false);
        rig.selectAnswers = ['once'];
        await rig.run([], { value: 'run it' });
        expect(rig.selects[0].options.map((o) => o.label)).toEqual(['Run', 'No']);
        expect(rig.called('POST /conversations/c1/approvals/a1')[0].body).toEqual({ decision: 'approve', scope: 'once' });
    });

    it('posts deny for No', async () => {
        const rig = approvalRig(true);
        rig.selectAnswers = ['deny'];
        await rig.run([], { value: 'run it' });
        expect(rig.called('POST /conversations/c1/approvals/a1')[0].body).toEqual({ decision: 'deny' });
    });

    it('posts deny when the reader returns null (aborted)', async () => {
        const rig = approvalRig(true);
        rig.selectAnswers = [null];
        await rig.run([], { value: 'run it' });
        expect(rig.called('POST /conversations/c1/approvals/a1')[0].body).toEqual({ decision: 'deny' });
    });

    it('reloads the conversation on approval_stale and goes on without asking again', async () => {
        const rig = approvalRig(true);
        rig.on('POST /conversations/:id/approvals/:aid', { status: 409, json: { error: 'approval_stale', message: 'decided already' } });
        rig.on('GET /conversations/:id', { json: { ...CONV, status: 'running', approvals: [] } });
        rig.selectAnswers = ['once'];
        await rig.run([], { value: 'run it' });
        expect(rig.selects.length).toBe(1);
        expect(rig.called('GET /conversations/c1').length).toBe(1);
        expect(rig.text).toContain('Triggered.');
    });
});

describe('ai: stopping, errors and the server', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    it('posts /stop on Ctrl+C (the command signal aborts)', async () => {
        const rig = rigWith([TURN, sse('text', 2, { messageId: 'm', delta: 'thinking' })], { hold: true });
        rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
        const running = rig.run([], { value: 'long task' });
        await new Promise((r) => setTimeout(r, 50));
        rig.abortController.abort();
        await running;
        expect(rig.called('POST /conversations/c1/stop').length).toBe(1);
    });

    it('attaches to the running turn when the conversation answers turn_running', async () => {
        const rig = rigWith([sse('text', 8, { messageId: 'm', delta: 'still going' }), DONE]);
        rig.on('POST /conversations/:id/messages', { status: 409, json: { error: 'turn_running', message: 'running' } });
        rig.on('GET /conversations/:id', { json: { ...CONV, status: 'running', lastSeq: 7, approvals: [] } });
        await rig.run([], { value: 'again' });
        expect(rig.called('GET /conversations/c1/events')[0].query.get('after')).toBe('7');
        expect(rig.text).toContain('still going');
    });

    it('retries the stream when the server is shutting down, and says it restarts', async () => {
        const rig = rigWith([]);
        rig.on(
            'GET /conversations/:id/events',
            { status: 503, json: { error: 'shutting_down', message: 'bye' } },
            { sse: [TURN, sse('text', 2, { messageId: 'm', delta: 'back' }), DONE] },
        );
        await rig.run([], { value: 'x' });
        expect(rig.called('GET /conversations/c1/events').length).toBe(2);
        expect(rig.text.toLowerCase()).toContain('restart');
        expect(rig.text).toContain('back');
    });

    it('says an administrator must set the assistant up on not_configured', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 503, json: { error: 'not_configured', message: 'no' } });
        await rig.run([], { value: 'hi' });
        expect(rig.text.toLowerCase()).toContain('administrator');
        expect(rig.exits).toEqual([1]);
    });

    it('says to connect a server when none is connected', async () => {
        const rig = new AiRig({ servers: [] });
        await rig.run([], { value: 'hi' });
        expect(rig.text.toLowerCase()).toContain('connect');
        expect(rig.requests.length).toBe(0);
    });

    it('uses the server named by --server and names the linked servers when it is unknown', async () => {
        const rig = new AiRig({ servers: [{ name: 'node', url: 'http://node.test' }, { name: 'py', url: 'http://py.test' }] });
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', { sse: [DONE] });
        await rig.run([], { value: 'hi', args: { server: 'py' } });
        expect(rig.requests[0].url.startsWith('http://py.test/api/v1/qd/ai')).toBeTrue();

        const unknown = new AiRig({ servers: [{ name: 'node', url: 'http://node.test' }, { name: 'py', url: 'http://py.test' }] });
        await unknown.run([], { value: 'hi', args: { server: 'nope' } });
        expect(unknown.text).toContain('nope');
        expect(unknown.text).toContain('node');
        expect(unknown.text).toContain('py');
        expect(unknown.requests.length).toBe(0);
    });

    it('finds a server the manager has linked (not in the host options)', async () => {
        const rig = new AiRig({ servers: [], connections: { team: { url: 'http://team.test' } } });
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', { sse: [DONE] });
        await rig.run([], { value: 'hi', args: { server: 'team' } });
        expect(rig.requests[0].url.startsWith('http://team.test/api/v1/qd/ai')).toBeTrue();
    });
});

describe('ai chat', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    it('loops, one turn per line, until an empty line', async () => {
        const rig = rigWith([TURN, sse('text', 2, { messageId: 'm', delta: 'ok' }), DONE]);
        rig.lineAnswers = ['first', 'second', ''];
        await rig.run(['chat']);
        expect(rig.called('POST /conversations').length).toBe(1);
        expect(rig.called('POST /conversations/c1/messages').map((r) => r.body.text)).toEqual(['first', 'second']);
        expect(rig.out[rig.out.length - 1]).toContain('c1');
    });

    it('ends on Ctrl+D (null) and continues an existing conversation with --continue', async () => {
        const rig = rigWith([TURN, DONE]);
        rig.on('GET /conversations/:id', { json: { ...CONV, id: 'old', status: 'idle', approvals: [] } });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.lineAnswers = ['more', null];
        await rig.run(['chat'], { args: { continue: 'old' } });
        expect(rig.called('POST /conversations').length).toBe(0);
        expect(rig.called('POST /conversations/old/messages').length).toBe(1);
    });
});

describe('ai history, show and usage', () => {
    it('history --json writes JSON, without provider or model fields', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations', { json: { items: [{ id: 'c1', title: 'T', status: 'idle', providerType: 'anthropic', model: 'claude-x', updatedAt: '2026-12-30T10:00:00Z' }], total: 1 } });
        await rig.run(['history'], { args: { json: true } });
        expect(rig.outputs.length).toBe(1);
        expect(JSON.stringify(rig.outputs[0])).toContain('c1');
        expect(JSON.parse(rig.out[0])).toEqual(rig.outputs[0]);
        expect(rig.text).not.toMatch(/anthropic|claude/i);
    });

    it('history lists the conversations in a table with the paging asked for', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations', { json: { items: [{ id: 'c1', title: 'First', status: 'idle', updatedAt: '2026-12-30T10:00:00Z' }], total: 1 } });
        await rig.run(['history'], { args: { page: 2, size: 5 } });
        const request = rig.called('GET /conversations')[0];
        expect(request.query.get('page')).toBe('2');
        expect(request.query.get('size')).toBe('5');
        expect(rig.text).toContain('First');
        expect(rig.views.map((v) => v.kind)).toEqual(['table']);
        expect(JSON.stringify(rig.views[0].args[0])).toContain('Status');
    });

    describe('history: the Updated column', () => {
        const ISO = '2027-01-01T17:41:42.658Z';
        const local = (iso: string) => {
            const d = new Date(iso);
            const z = (n: number) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
        };
        const updated = async (value: string, muted = false) => {
            const rig = new AiRig();
            rig.muted = muted;
            rig.on('GET /conversations', { json: { items: [{ id: 'c1', title: 'T', status: 'idle', updatedAt: value }], total: 1 } });
            await rig.run(['history']);
            return (rig.views[0].args[1] as any[][])[0][3];
        };

        it('is the local date and time on the terminal', async () => {
            expect(await updated(ISO)).toBe(local(ISO));
            expect(await updated(ISO)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
        });

        it('keeps a value that is not a date as it is', async () => {
            expect(await updated('yesterday')).toBe('yesterday');
            expect(await updated('')).toBe('');
        });

        it('keeps the ISO text when the output is captured', async () => {
            expect(await updated(ISO, true)).toBe(ISO);
        });

        it('--json keeps the ISO text', async () => {
            const rig = new AiRig();
            rig.on('GET /conversations', { json: { items: [{ id: 'c1', title: 'T', status: 'idle', updatedAt: ISO }], total: 1 } });
            await rig.run(['history'], { args: { json: true } });
            expect(rig.out.join('')).toContain(ISO);
        });
    });

    it('history marks a conversation that is restarting, waiting or interrupted, not as success (X7)', async () => {
        const rig = new AiRig();
        const item = (id: string, status: string) => ({ id, title: id, status, updatedAt: '2026-12-30T10:00:00Z' });
        rig.on('GET /conversations', { json: { items: [item('a', 'restarting'), item('b', 'waiting_approval'), item('c', 'interrupted'), item('d', 'running'), item('e', 'failed'), item('f', 'idle')], total: 6 } });
        await rig.run(['history']);
        const rows = rig.views[0].args[1] as any[][];
        const status = (id: string) => rows.find((r) => r[0] === id)![2].status;
        expect(['a', 'b', 'c', 'd', 'e', 'f'].map(status)).toEqual(['running', 'warning', 'warning', 'running', 'error', 'off']);
    });

    it('history with no conversations goes through the table empty state', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations', { json: { items: [], total: 0 } });
        await rig.run(['history']);
        expect(rig.views.length).toBe(1);
        expect((rig.views[0].args[1] as unknown[]).length).toBe(0);
        expect((rig.views[0].args[2] as any).empty).toContain('No conversations');
    });

    it('show prints the messages of a conversation', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations/:id/messages', {
            json: {
                items: [
                    { id: 'm1', role: 'user', parts: [{ kind: 'text', text: 'What jobs run?' }], createdAt: 'x' },
                    { id: 'm2', role: 'assistant', parts: [{ kind: 'text', text: 'Two **jobs**.' }], createdAt: 'x' },
                ],
                total: 2,
            },
        });
        await rig.run(['show'], { value: 'c1' });
        expect(rig.text).toContain('What jobs run?');
        expect(rig.text).toContain('jobs');
    });

    it('usage prints the days and never a model', async () => {
        const rig = new AiRig();
        rig.on('GET /usage', {
            json: {
                items: [
                    { day: '2026-12-29', model: 'claude-x', input: 10, output: 5, cacheRead: 0, cacheWrite: 0, billable: 15 },
                    { day: '2026-12-29', model: 'claude-y', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, billable: 2 },
                ],
                total: 2,
            },
        });
        await rig.run(['usage']);
        expect(rig.views.map((v) => v.kind)).toEqual(['table']);
        expect(rig.tables.length).toBe(0);
        expect(rig.text).toContain('2026-12-29');
        expect(rig.text).toContain('17');
        expect(rig.text).not.toMatch(/claude/i);
    });

    it('usage --json writes JSON without model fields', async () => {
        const rig = new AiRig();
        rig.on('GET /usage', { json: { items: [{ day: '2026-12-29', model: 'claude-x', input: 1, output: 1, billable: 2 }], total: 1 } });
        await rig.run(['usage'], { args: { json: true } });
        expect(JSON.stringify(rig.outputs[0])).not.toMatch(/claude|model/);
    });

    it('works against a status without provider or model, and names none of them', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: { ...CONV, providerType: 'anthropic', model: 'claude-x' } });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', {
            sse: [TURN, sse('done', 2, { status: 'error', code: 'provider_unavailable', message: 'anthropic claude-x is overloaded' })],
        });
        await rig.run([], { value: 'hi' });
        expect(rig.text).not.toMatch(/anthropic|claude/i);
    });
});


describe('ai: a turn that ends with an error', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    for (const [code, expected] of [
        ['identity_ended', /sign-in/i],
        ['interrupted', /interrupted/i],
        ['budget_user', /limit/i],
        ['provider_unavailable', /not available/i],
    ] as const) {
        it(`reports ${code}, prints the conversation id with its hint, and sets the exit code without throwing`, async () => {
            const rig = rigWith([TURN, sse('done', 2, { status: 'error', code, message: 'x' })]);
            await rig.run([], { value: 'hi' });
            expect(rig.text).toMatch(expected);
            expect(rig.text).not.toContain('Cannot reach');
            expect(rig.out[rig.out.length - 1]).toContain('ai chat --continue c1');
            expect(rig.exits).toEqual([1]);
        });
    }

    it('lets a ProcessExitedError pass through untouched', async () => {
        const rig = rigWith([TURN, DONE]);
        rig.on('POST /conversations', () => {
            throw new ProcessExitedError(3);
        });
        await expectAsync(rig.run([], { value: 'hi' })).toBeRejectedWithError(/exited with code 3/);
        expect(rig.text).not.toContain('Cannot reach');
    });

    it('stays in the ai chat loop after a failed turn', async () => {
        const rig = rigWith([]);
        rig.on(
            'GET /conversations/:id/events',
            { sse: [TURN, sse('done', 2, { status: 'error', code: 'budget_user' })] },
            { sse: [sse('text', 3, { messageId: 'm', delta: 'second answer' }), sse('done', 4, { status: 'completed' })] },
        );
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } }, { status: 202, json: { turnId: 't', seq: 2 } });
        rig.lineAnswers = ['one', 'two', ''];
        await rig.run(['chat']);
        expect(rig.called('POST /conversations/c1/messages').length).toBe(2);
        expect(rig.text).toContain('second answer');
        expect(rig.text).toContain('c1');
        expect(rig.exits).toEqual([1]);
    });
});

describe('ai: restarts, Ctrl+C and results', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    it('rides out a long restart: the retry count starts again after an event arrives', async () => {
        const down = { status: 503, json: { error: 'shutting_down', message: 'bye' } };
        const rig = rigWith([]);
        rig.on(
            'GET /conversations/:id/events',
            down, down, down, down,
            { sse: [sse('text', 2, { messageId: 'm', delta: 'part one ' })] },
            down, down, down, down,
            { sse: [sse('text', 3, { messageId: 'm', delta: 'part two' }), sse('done', 4, { status: 'completed' })] },
        );
        await rig.run([], { value: 'x' });
        expect(rig.called('GET /conversations/c1/events').length).toBe(10);
        expect(rig.text).toContain('part one');
        expect(rig.text).toContain('part two');
    });

    it('stops the turn when Ctrl+C comes before the message request answers', async () => {
        const rig = rigWith([TURN, DONE]);
        rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
        rig.on('POST /conversations/:id/messages', () => {
            rig.abortController.abort();
            return { status: 202, json: { turnId: 't', seq: 1 } };
        });
        await rig.run([], { value: 'x' });
        expect(rig.called('POST /conversations/c1/stop').length).toBe(1);
    });

    it('retries a decision refused with shutting_down, and says the server restarts', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on(
            'GET /conversations/:id/events',
            { sse: [TURN, sse('approval', 2, { id: 'a1', callId: 'k', tool: 't', args: {}, class: 'change', canGrant: false, status: 'pending' }), sse('done', 3, { status: 'waiting_approval' })] },
            { sse: [sse('done', 4, { status: 'completed' })] },
        );
        rig.on('POST /conversations/:id/approvals/:aid', { status: 503, json: { error: 'shutting_down', message: 'bye' } }, { status: 202, json: {} });
        rig.selectAnswers = ['once'];
        await rig.run([], { value: 'x' });
        expect(rig.called('POST /conversations/c1/approvals/a1').length).toBe(2);
        expect(rig.text.toLowerCase()).toContain('restart');
    });

    it('shows a successful result without blocks as a dim line, and says when it was cut', async () => {
        const rig = rigWith([
            TURN,
            sse('tool-result', 2, { callId: 'k1', isError: false, text: 'three jobs are running', truncated: false }),
            sse('tool-result', 3, { callId: 'k2', isError: false, text: '', truncated: true }),
            DONE,
        ]);
        await rig.run([], { value: 'x' });
        expect(rig.text).toContain('three jobs are running');
        expect(rig.text.toLowerCase()).toContain('truncated');
    });

    it('removes bidi overrides from the arguments shown with an approval', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', {
            sse: [TURN, sse('approval', 2, { id: 'a1', callId: 'k', tool: 'fs_rm', args: { path: 'a\u202Egnp.txt\u2066' }, class: 'destructive', canGrant: false, status: 'pending' }), sse('done', 3, { status: 'waiting_approval' })],
        });
        rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
        rig.selectAnswers = ['deny'];
        await rig.run([], { value: 'x' });
        expect(rig.text).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u2028\u2029]/);
        expect(rig.text).toContain('gnp.txt');
    });
});

describe('ai --json follows the commands\' convention', () => {
    it('writes one JSON line and hands the data to process.output, for history, show and usage', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations', { json: { items: [{ id: 'c1', title: 'T', status: 'idle' }], total: 1 } });
        rig.on('GET /conversations/:id/messages', { json: { items: [{ id: 'm1', role: 'user', parts: [{ kind: 'text', text: 'hi' }] }], total: 1 } });
        rig.on('GET /usage', { json: { items: [{ day: '2026-12-29', input: 1, output: 1, billable: 2 }], total: 1 } });
        await rig.run(['history'], { args: { json: true } });
        await rig.run(['show'], { value: 'c1', args: { json: true } });
        await rig.run(['usage'], { args: { json: true } });
        expect(rig.outputs.length).toBe(3);
        expect(rig.out.length).toBe(3);
        rig.out.forEach((line, i) => expect(JSON.parse(line)).toEqual(rig.outputs[i]));
    });

    it('answers a failure in JSON mode with one JSON line and the exit code', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations', { status: 503, json: { error: 'not_configured', message: 'no' } });
        await rig.run(['history'], { args: { json: true } });
        expect(rig.out.length).toBe(1);
        expect(JSON.parse(rig.out[0]).success).toBe(false);
        expect(rig.exits).toEqual([1]);
    });

    it('declares supportsJsonOutput', () => {
        expect(new AiRig().processor.supportsJsonOutput).toBeTrue();
    });
});
