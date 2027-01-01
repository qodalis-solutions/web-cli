import { AiRig, sse } from './rig';
import { retryPolicy } from '../lib/services/turn';

const CONV = { id: 'c1', title: '', status: 'idle', lastSeq: 0 };
const TURN = sse('turn', 1, { turnId: 't1' });
const DONE = sse('done', 99, { status: 'completed' });
const UP = '\x1b[1A';
const ERASE = '\r\x1b[2K';
const plain = (l: string) => l.replace(/\x1b\[[0-9;]*m/g, '');

function rigWith(stream: string[], extra: { hold?: boolean } = {}): AiRig {
    const rig = new AiRig();
    rig.on('POST /conversations', { status: 201, json: CONV });
    rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't1', seq: 1 } });
    rig.on('GET /conversations/:id/events', { sse: stream, hold: extra.hold });
    return rig;
}

const call = (seq: number, id: string, title: string, args: unknown = { a: 1 }) =>
    sse('tool-call', seq, { callId: id, name: 'tool_' + id, title, args, class: 'read' });
const result = (seq: number, id: string, extra: Record<string, unknown> = {}) =>
    sse('tool-result', seq, { callId: id, isError: false, text: '', truncated: false, ...extra });
const text = (seq: number, delta: string) => sse('text', seq, { messageId: 'm', delta });

describe('ai: the turn on screen', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    describe('waiting', () => {
        it('shows "Thinking…" with a spinner frame from the request, and erases it before the first text', async () => {
            const rig = rigWith([TURN, text(2, 'Hello there'), DONE]);
            await rig.run([], { value: 'hi' });
            const shown = rig.out.findIndex((l) => l.includes('Thinking…') && /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(l));
            expect(shown).toBeGreaterThanOrEqual(0);
            const erased = rig.out.findIndex((l, i) => i > shown && l === ERASE);
            expect(erased).toBeGreaterThan(shown);
            const answer = rig.out.findIndex((l) => l.includes('Hello there'));
            expect(answer).toBeGreaterThan(erased);
        });

        it('shows it again after a tool result while the model goes on', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1'), text(4, 'Done\n'), DONE]);
            await rig.run([], { value: 'hi' });
            expect(rig.out.filter((l) => l.includes('Thinking…')).length).toBeGreaterThanOrEqual(2);
        });

        it('is gone when the output is captured, with no tool lines and no footer', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1'), text(4, 'Answer'), DONE]);
            rig.muted = true;
            await rig.run([], { value: 'hi' });
            const all = rig.out.join('\n');
            expect(all).not.toContain('Thinking…');
            expect(all).not.toContain('◐');
            expect(all).not.toContain('┄');
            expect(all).not.toContain(UP);
            expect(all).toContain('Answer');
        });
    });

    describe('tool calls', () => {
        it('writes a running call and rewrites the same line when its result arrives and it is the last line', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs', { state: 'failed' }), result(3, 'k1'), DONE]);
            await rig.run([], { value: 'x' });
            const running = rig.out.find((l) => l.includes('◐') && l.includes('List jobs'));
            expect(running).toBeDefined();
            expect(running).toContain('\x1b[34m◐');
            expect(running).toContain('{"state":"failed"}');
            const rewrite = rig.out.find((l) => l.startsWith(UP) && l.includes('List jobs'));
            expect(rewrite).toBeDefined();
            expect(rewrite).toContain('\x1b[32m✓');
            expect(rewrite).toMatch(/\d+\.\ds/);
            // only one cursor-up
            expect(rig.out.filter((l) => l.includes(UP)).length).toBe(1);
        });

        it('cuts the arguments of a call to the width, so the line is one row', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs', { path: 'x'.repeat(400) }), result(3, 'k1'), DONE]);
            await rig.run([], { value: 'x' });
            const running = rig.out.find((l) => l.includes('◐') && l.includes('List jobs'))!;
                        expect(running.replace(/\x1b\[[0-9;]*m/g, '').length).toBeLessThan(100);
        });

        it('leaves the call line alone and writes the result as a new line when other output came between', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'First'), call(3, 'k2', 'Second'), result(4, 'k1'), result(5, 'k2'), DONE]);
            await rig.run([], { value: 'x' });
            expect(rig.out.some((l) => l.includes(UP) && l.includes('First'))).toBeFalse();
            expect(rig.out.some((l) => l.includes('✓') && l.includes('First') && !l.includes(UP))).toBeTrue();
            // the second one is the last line of the turn at that point? no: the result of k1 was written after it
            expect(rig.out.some((l) => l.includes(UP) && l.includes('Second'))).toBeFalse();
            expect(rig.out.some((l) => l.includes('✓') && l.includes('Second'))).toBeTrue();
        });

        it('writes a new line when text came between the call and its result', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'First'), text(3, 'note\n\n'), result(4, 'k1'), DONE]);
            await rig.run([], { value: 'x' });
            expect(rig.out.some((l) => l.includes(UP))).toBeFalse();
            expect(rig.out.some((l) => l.includes('✓') && l.includes('First'))).toBeTrue();
        });

        it('finishes a failed call as ✕ with the first line of the error in red', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'Read log'), result(3, 'k1', { isError: true, text: 'not found: nightly-export.log\nsecond line' }), DONE]);
            await rig.run([], { value: 'x' });
            const line = rig.out.find((l) => l.includes(UP) && l.includes('Read log'))!;
            expect(line).toContain('\x1b[31m✕');
            expect(line).toContain('not found: nightly-export.log');
            expect(line).not.toContain('second line');
        });

        it('uses the short text of the result as the summary, with the time', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1', { text: '3 results' }), DONE]);
            await rig.run([], { value: 'x' });
            const line = rig.out.find((l) => l.includes(UP))!;
            expect(line).toContain('3 results');
            expect(line).toMatch(/3 results · \d+\.\ds/);
        });

        it('keeps result blocks indented under the call', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1', { blocks: [{ type: 'heading', text: 'Jobs', level: 2 }] }), DONE]);
            await rig.run([], { value: 'x' });
            expect(rig.out.some((l) => l.startsWith('  ') && l.includes('Jobs') && !l.includes('List jobs'))).toBeTrue();
        });

        it('cleans the title, arguments and errors of control sequences', async () => {
            const evil = '\x1b]0;pwned\x07\x1b[2Jboom';
            const rig = rigWith([TURN, call(2, 'k1', `T ${evil}`, { p: evil }), result(3, 'k1', { isError: true, text: `bad ${evil}` }), DONE]);
            await rig.run([], { value: 'x' });
            const all = rig.out.join('\n');
            expect(all).not.toContain('\x1b]');
            expect(all).not.toContain('\x1b[2J');
            expect(all).not.toContain('\x07');
        });
    });

    describe('stopping', () => {
        it('finishes a call still running as ○ stopped, in place, before the Stopped line', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'Slow job')], { hold: true });
            rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
            const running = rig.run([], { value: 'x' });
            await new Promise((r) => setTimeout(r, 60));
            rig.abortController.abort();
            await running;
            const i = rig.out.findIndex((l) => l.includes(UP) && l.includes('Slow job'));
            expect(i).toBeGreaterThanOrEqual(0);
            expect(rig.out[i]).toContain('○');
            expect(rig.out[i]).toContain('stopped');
            const stopped = rig.out.findIndex((l) => l.includes('Stopped.'));
            expect(stopped).toBeGreaterThan(i);
        });

        it('writes the stopped line below, with no cursor-up, when the call is not the last line', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'Slow job'), text(3, 'partial\n\n')], { hold: true });
            rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
            const running = rig.run([], { value: 'x' });
            await new Promise((r) => setTimeout(r, 60));
            rig.abortController.abort();
            await running;
            expect(rig.out.some((l) => l.includes(UP))).toBeFalse();
            expect(rig.out.some((l) => l.includes('○') && l.includes('Slow job') && l.includes('stopped'))).toBeTrue();
        });

        it('erases the spinner when stopped while waiting', async () => {
            const rig = rigWith([TURN], { hold: true });
            rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
            const running = rig.run([], { value: 'x' });
            await new Promise((r) => setTimeout(r, 60));
            rig.abortController.abort();
            await running;
            const shown = rig.out.findIndex((l) => l.includes('Thinking…'));
            expect(shown).toBeGreaterThanOrEqual(0);
            expect(rig.out.findIndex((l, i) => i > shown && l === ERASE)).toBeGreaterThan(shown);
        });
    });

    describe('approval', () => {
        const approval = (extra: Record<string, unknown> = {}) => ({
            id: 'a1',
            callId: 'k1',
            tool: 'fs_rm',
            args: { path: '/data/exports/old.csv', opts: { recursive: true } },
            class: 'destructive',
            canGrant: true,
            status: 'pending',
            preview: [{ type: 'heading', text: 'Preview block', level: 2 }],
            ...extra,
        });
        function approvalRig(a: Record<string, unknown>): AiRig {
            const rig = new AiRig();
            rig.on('POST /conversations', { status: 201, json: CONV });
            rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
            rig.on(
                'GET /conversations/:id/events',
                { sse: [TURN, sse('approval', 2, a), sse('done', 3, { status: 'waiting_approval' })] },
                { sse: [text(4, 'Done.'), sse('done', 5, { status: 'completed' })] },
            );
            rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
            return rig;
        }

        it('writes the heading line, aligned key/value lines, the preview and then the unchanged question', async () => {
            const rig = approvalRig(approval());
            rig.selectAnswers = ['conversation'];
            await rig.run([], { value: 'x' });
            const heading = rig.out.findIndex((l) => l.includes('! Approval needed') && l.includes('fs_rm'));
            expect(heading).toBeGreaterThanOrEqual(0);
            expect(rig.out[heading]).toContain('\x1b[33m!');
            expect(rig.out[heading]).toMatch(/\x1b\[31m.*destructive/);
            const path = rig.out.findIndex((l) => /path\s{2,}\/data\/exports\/old\.csv/.test(plain(l)));
            const opts = rig.out.findIndex((l) => /opts\s{2,}\{"recursive":true\}/.test(plain(l)));
            expect(path).toBeGreaterThan(heading);
            expect(opts).toBeGreaterThan(path);
            const preview = rig.out.findIndex((l) => l.includes('Preview block'));
            expect(preview).toBeGreaterThan(opts);
            expect(rig.selects[0].options.map((o) => o.label)).toEqual(['Run', "Run, don't ask again", 'No']);
            expect(rig.called('POST /conversations/c1/approvals/a1')[0].body).toEqual({ decision: 'approve', scope: 'conversation' });
        });

        it('colours the class: read default, change yellow, destructive red bold', async () => {
            const read = approvalRig(approval({ class: 'read' }));
            read.selectAnswers = ['deny'];
            await read.run([], { value: 'x' });
            const readLine = read.out.find((l) => l.includes('Approval needed'))!;
            expect(readLine).not.toMatch(/\x1b\[3[13]m[^\x1b]*read/);

            const change = approvalRig(approval({ class: 'change' }));
            change.selectAnswers = ['deny'];
            await change.run([], { value: 'x' });
            expect(change.out.find((l) => l.includes('Approval needed'))).toMatch(/\x1b\[33m[^\x1b]*change/);

            const destructive = approvalRig(approval());
            destructive.selectAnswers = ['deny'];
            await destructive.run([], { value: 'x' });
            expect(destructive.out.find((l) => l.includes('Approval needed'))).toMatch(/\x1b\[1m\x1b\[31m[^\x1b]*destructive/);
        });

        it('shows at most 8 argument lines, then how many more', async () => {
            const args: Record<string, number> = {};
            for (let i = 1; i <= 11; i++) args['key' + i] = i;
            const rig = approvalRig(approval({ args }));
            rig.selectAnswers = ['deny'];
            await rig.run([], { value: 'x' });
            expect(rig.out.filter((l) => /key\d+\s{2,}\d+/.test(plain(l))).length).toBe(8);
            expect(rig.out.some((l) => l.includes('… 3 more'))).toBeTrue();
        });

        it('cleans argument keys and values', async () => {
            const rig = approvalRig(approval({ args: { 'p\x1b[2Jath': 'a\u202Egnp.txt\x1b]0;x\x07' } }));
            rig.selectAnswers = ['deny'];
            await rig.run([], { value: 'x' });
            const all = rig.out.join('\n');
            expect(all).not.toContain('\x1b[2J');
            expect(all).not.toContain('\x1b]');
            expect(all).not.toMatch(/[\u202a-\u202e]/);
        });
    });

    describe('footer', () => {
        it('counts the tools and the time after a turn that used tools', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'A'), result(3, 'k1'), call(4, 'k2', 'B'), result(5, 'k2'), text(6, 'Answer'), DONE]);
            await rig.run([], { value: 'x' });
            const footer = rig.out.find((l) => l.includes('┄'))!;
            expect(footer).toBeDefined();
            expect(footer).toContain('2 tools');
            expect(footer).toMatch(/· \d+\.\ds/);
            expect(footer).not.toMatch(/token|model/i);
        });

        it('says "1 tool" and counts approvals', async () => {
            const rig = new AiRig();
            rig.on('POST /conversations', { status: 201, json: CONV });
            rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
            rig.on(
                'GET /conversations/:id/events',
                { sse: [TURN, call(2, 'k1', 'Delete'), sse('approval', 3, { id: 'a1', callId: 'k1', tool: 'fs_rm', args: {}, class: 'change', canGrant: false, status: 'pending' }), sse('done', 4, { status: 'waiting_approval' })] },
                { sse: [result(5, 'k1'), text(6, 'ok'), sse('done', 7, { status: 'completed' })] },
            );
            rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
            rig.selectAnswers = ['once'];
            await rig.run([], { value: 'x' });
            const footer = rig.out.find((l) => l.includes('┄'))!;
            expect(footer).toContain('1 tool');
            expect(footer).not.toContain('1 tools');
            expect(footer).toContain('1 approval');
        });

        it('is written after a slow turn even with no tools, without the tools part', async () => {
            const rig = rigWith([TURN, text(2, 'Answer'), DONE]);
            let now = 0;
            spyOn(Date, 'now').and.callFake(() => (now += 3000));
            await rig.run([], { value: 'x' });
            const footer = rig.out.find((l) => l.includes('┄'))!;
            expect(footer).toBeDefined();
            expect(footer).not.toContain('tool');
            expect(footer).toMatch(/\d+\.\ds/);
        });

        it('is not written after a short turn with no tools', async () => {
            const rig = rigWith([TURN, text(2, 'Answer'), DONE]);
            await rig.run([], { value: 'x' });
            expect(rig.out.some((l) => l.includes('┄'))).toBeFalse();
        });
    });

    describe('answer text', () => {
        it('has one blank line before the first answer line after tool lines, not two', async () => {
            const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1'), text(4, 'Three jobs failed.\n\nMore.'), DONE]);
            await rig.run([], { value: 'x' });
            const answer = rig.out.findIndex((l) => l.includes('Three jobs failed.'));
            expect(rig.out[answer - 1]).toBe('');
            expect(rig.out[answer - 2]).not.toBe('');
        });
    });
});

describe('ai chat and show', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));

    it('chat asks with a prompt that differs from the shell prompt, and the first line says how to leave', async () => {
        const rig = rigWith([TURN, text(2, 'Hi'), DONE]);
        rig.lineAnswers = ['hello', ''];
        await rig.run(['chat']);
        expect(rig.prompts[0]).toContain('ai');
        expect(rig.prompts[0]).toContain('❯');
        expect(rig.prompts[0]).toContain('\x1b[35m');
        const hint = rig.out.find((l) => l.includes('Ctrl+C'))!;
        expect(hint).toBeDefined();
        expect(hint).toContain('empty line');
    });

    it('show: a bold role line, the text indented by two spaces, finished tool lines, a blank line between messages', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations/:id/messages', {
            json: {
                items: [
                    { id: 'm1', role: 'user', parts: [{ kind: 'text', text: 'What jobs run?' }] },
                    {
                        id: 'm2',
                        role: 'assistant',
                        parts: [
                            { kind: 'tool-call', callId: 'k1', name: 'jobs_list', title: 'List jobs', args: { a: 1 } },
                            { kind: 'tool-call', callId: 'k2', name: 'log_read', args: {} },
                            { kind: 'text', text: 'Two **jobs**.' },
                        ],
                    },
                    { id: 'm3', role: 'tool', callId: 'k2', result: { isError: true, text: 'not found' }, parts: [] },
                ],
                total: 3,
            },
        });
        await rig.run(['show'], { value: 'c1' });
        const you = rig.out.findIndex((l) => l.includes('\x1b[1mYou'));
        expect(you).toBeGreaterThanOrEqual(0);
        expect(rig.out[you + 1]).toBe('  What jobs run?');
        expect(rig.out[you + 2]).toBe('');
        const assistant = rig.out.findIndex((l) => l.includes('\x1b[1m\x1b[36mAssistant'));
        expect(assistant).toBeGreaterThan(you);
        const okLine = rig.out.findIndex((l) => l.includes('✓') && l.includes('List jobs'));
        const failLine = rig.out.findIndex((l) => l.includes('✕') && l.includes('log_read'));
        expect(okLine).toBeGreaterThan(assistant);
        expect(failLine).toBeGreaterThan(assistant);
        const answer = rig.out.findIndex((l, i) => i > assistant && l.includes('Two') && l.startsWith('  '));
        expect(answer).toBeGreaterThan(assistant);
        expect(rig.out.filter((l) => l === '').length).toBeGreaterThanOrEqual(2);
    });
});

describe('ai: errors with a next step', () => {
    const errorOf = (rig: AiRig) => rig.views.find((v) => v.kind === 'error')!.args as [string, { hint?: string }];

    it('no server: points to `server add`', async () => {
        const rig = new AiRig({ servers: [] });
        await rig.run([], { value: 'x' });
        const [message, options] = errorOf(rig);
        expect(message).toContain('No server is connected');
        expect(options.hint).toContain('server add');
        expect(rig.exits).toEqual([1]);
    });

    it('401: the sign-in hint', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 401, json: { error: 'unauthorized', message: 'no' } });
        await rig.run([], { value: 'x' });
        const [message, options] = errorOf(rig);
        expect(message).toContain('Sign in');
        expect(options.hint).toContain('login');
    });

    it('403 server_access: ask an administrator for the ai:use permission', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 403, json: { error: 'server_access', message: 'no' } });
        await rig.run([], { value: 'x' });
        const [, options] = errorOf(rig);
        expect(options.hint).toContain('ai:use');
    });

    it('not_configured: tells to ask an administrator', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 503, json: { error: 'not_configured', message: 'x' } });
        await rig.run([], { value: 'x' });
        const [, options] = errorOf(rig);
        expect(options.hint).toMatch(/administrator/i);
    });

    it('--json still answers with JSON and no view', async () => {
        const rig = new AiRig({ servers: [] });
        await rig.run(['history'], { args: { json: true } });
        expect(rig.views.some((v) => v.kind === 'error')).toBeFalse();
    });
});

describe('ai: the screen after the fix round', () => {
    beforeEach(() => (retryPolicy.delayMs = 0));
    const after = (rig: AiRig) => rig.out.slice(rig.out.findIndex((l) => l === 'Ctrl+C\r\n') + 1);
    const settle = () => new Promise((r) => setTimeout(r, 60));

    it('A1: Ctrl+C with a call running finishes its line before the engine echo, and writes no cursor-up after it', async () => {
        const rig = rigWith([TURN, call(2, 'k1', 'Slow job')], { hold: true });
        rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
        const running = rig.run([], { value: 'x' });
        await settle();
        rig.ctrlC();
        await running;
        const echo = rig.out.indexOf('Ctrl+C\r\n');
        const finished = rig.out.findIndex((l) => l.includes('○') && l.includes('Slow job') && l.includes('stopped'));
        expect(finished).toBeGreaterThanOrEqual(0);
        expect(finished).toBeLessThan(echo);
        expect(after(rig).some((l) => l.includes(UP))).toBeFalse();
    });

    it('A1: Ctrl+C with the spinner shown erases it before the engine echo', async () => {
        const rig = rigWith([TURN], { hold: true });
        rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
        const running = rig.run([], { value: 'x' });
        await settle();
        rig.ctrlC();
        await running;
        const echo = rig.out.indexOf('Ctrl+C\r\n');
        const erased = rig.out.findIndex((l, i) => i < echo && l === ERASE && rig.out.slice(0, i).some((x) => x.includes('Thinking')));
        expect(erased).toBeGreaterThanOrEqual(0);
        // nothing draws the spinner again after the echo
        expect(after(rig).some((l) => l.includes('Thinking'))).toBeFalse();
    });

    it('A2: a CJK title is measured in cells, so the call line stays one row on a 40-column terminal', async () => {
        const rig = rigWith([TURN, call(2, 'k1', '日本語のとても長いタイトルがここにあります', { 引数: '値'.repeat(50) }), result(3, 'k1'), DONE]);
        rig.terminal.cols = 40;
        await rig.run([], { value: 'x' });
        const running = rig.out.find((l) => l.includes('◐'))!;
        // wide characters count two cells
        const cells = [...plain(running)].reduce((n, ch) => n + (ch.codePointAt(0)! >= 0x1100 && /[぀-ヿ一-鿿]/.test(ch) ? 2 : 1), 0);
        expect(cells).toBeLessThan(40);
    });

    it('A2: the result is a new line when the width changed between the call and the result', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't1', seq: 1 } });
        rig.on('GET /conversations/:id/events', (req) => {
            void req;
            return { sse: [TURN, call(2, 'k1', 'List jobs'), result(3, 'k1'), DONE] };
        });
        // the width changes when the call line has been written
        let changed = false;
        const writeln = rig.context.writer.writeln;
        rig.context.writer.writeln = (t: string) => {
            writeln.call(rig.context.writer, t);
            if (!changed && t.includes('◐')) {
                changed = true;
                rig.terminal.cols = 60;
            }
        };
        await rig.run([], { value: 'x' });
        expect(rig.out.some((l) => l.includes(UP))).toBeFalse();
        expect(rig.out.some((l) => l.includes('✓') && l.includes('List jobs'))).toBeTrue();
    });

    it('A3: a call waiting for an approval is rewritten as ○ waiting for approval when its line is the last', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on(
            'GET /conversations/:id/events',
            { sse: [TURN, call(2, 'k1', 'Delete file'), sse('approval', 3, { id: 'a1', callId: 'k1', tool: 'fs_rm', args: {}, class: 'destructive', canGrant: false, status: 'pending' }), sse('done', 4, { status: 'waiting_approval' })] },
            { sse: [result(5, 'k1'), sse('done', 6, { status: 'completed' })] },
        );
        rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
        rig.selectAnswers = ['once'];
        await rig.run([], { value: 'x' });
        const line = rig.out.find((l) => l.includes(UP) && l.includes('Delete file'))!;
        expect(line).toContain('○');
        expect(line).toContain('waiting for approval');
        // its result is a new line
        expect(rig.out.filter((l) => l.includes(UP)).length).toBe(1);
        expect(rig.out.some((l) => l.includes('✓') && l.includes('Delete file'))).toBeTrue();
    });

    it('A4: an error thrown mid-turn finishes the running calls before it propagates', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', { sse: [TURN, call(2, 'k1', 'Slow job')] }, { status: 500, json: { error: 'boom', message: 'x' } });
        await rig.run([], { value: 'x' });
        expect(rig.out.some((l) => l.includes('Slow job') && l.includes('○') && l.includes('stopped'))).toBeTrue();
        expect(rig.views.some((v) => v.kind === 'error')).toBeTrue();
    });

    it('A5: captured output has no Stopped line, no reconnect line and no limit line on stdout', async () => {
        const rig = rigWith([TURN, text(2, 'Answer'), sse('done', 3, { status: 'limit' })]);
        rig.muted = true;
        await rig.run([], { value: 'x' });
        const all = rig.out.join('\n');
        expect(all).toContain('Answer');
        expect(all).not.toContain('limit');
        expect(all).not.toContain('Stopped.');
        expect(rig.errors).toEqual([]);
        expect(rig.shown.join('\n')).toContain('limit');
    });

    it('A5: captured output still asks for an approval', async () => {
        const rig = new AiRig();
        rig.muted = true;
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on(
            'GET /conversations/:id/events',
            { sse: [TURN, sse('approval', 2, { id: 'a1', callId: 'k', tool: 'fs_rm', args: { path: '/x' }, class: 'change', canGrant: false, status: 'pending' }), sse('done', 3, { status: 'waiting_approval' })] },
            { sse: [sse('done', 4, { status: 'completed' })] },
        );
        rig.on('POST /conversations/:id/approvals/:aid', { status: 202, json: {} });
        rig.selectAnswers = ['deny'];
        await rig.run([], { value: 'x' });
        // the block goes to the terminal, not into the pipe
        expect(rig.out.join('\n')).not.toContain('Approval needed');
        const shown = rig.shown.join('\n');
        expect(shown).toContain('Approval needed');
        expect(shown).toContain('fs_rm');
        expect(shown).toContain('/x');
        expect(rig.selects.length).toBe(1);
    });

    it('A6: ai show gives a failed call its error line', async () => {
        const rig = new AiRig();
        rig.on('GET /conversations/:id/messages', {
            json: {
                items: [
                    { id: 'm2', role: 'assistant', parts: [{ kind: 'tool-call', callId: 'k2', name: 'log_read', args: {} }] },
                    { id: 'm3', role: 'tool', callId: 'k2', result: { isError: true, text: 'not found: a.log\nmore' }, parts: [] },
                ],
                total: 2,
            },
        });
        await rig.run(['show'], { value: 'c1' });
        const line = rig.out.find((l) => l.includes('✕') && l.includes('log_read'))!;
        expect(line).toContain('not found: a.log');
        expect(line).not.toContain('more');
    });

    it('A7: the Thinking line is shown again after a reconnect', async () => {
        const rig = new AiRig();
        rig.on('POST /conversations', { status: 201, json: CONV });
        rig.on('POST /conversations/:id/messages', { status: 202, json: { turnId: 't', seq: 1 } });
        rig.on('GET /conversations/:id/events', { network: true }, { sse: [text(2, 'Back'), DONE] });
        await rig.run([], { value: 'x' });
        const reconnect = rig.out.findIndex((l) => l.toLowerCase().includes('reconnecting'));
        expect(reconnect).toBeGreaterThanOrEqual(0);
        expect(rig.out.slice(reconnect + 1).some((l) => l.includes('Thinking…'))).toBeTrue();
    });

    it('A8: the Thinking text is cut to the width', async () => {
        const rig = rigWith([TURN, text(2, 'x'), DONE]);
        rig.terminal.cols = 8;
        await rig.run([], { value: 'x' });
        const frame = rig.out.find((l) => l.includes('⠋'))!;
        expect(plain(frame).replace(ERASE, '').length).toBeLessThanOrEqual(8 - 1);
    });

    it('a tool result in flight after Ctrl+C is not written', async () => {
        const rig = rigWith([TURN, call(2, 'k1', 'Slow job'), result(3, 'k1', { text: 'x'.repeat(200) }), DONE]);
        rig.on('POST /conversations/:id/stop', { status: 202, json: {} });
        const writeln = rig.context.writer.writeln;
        let pressed = false;
        rig.context.writer.writeln = (t: string) => {
            writeln.call(rig.context.writer, t);
            if (!pressed && t.includes('◐')) {
                pressed = true;
                rig.ctrlC();
            }
        };
        await rig.run([], { value: 'x' });
        expect(pressed).toBeTrue();
        expect(rig.out.some((l) => l.includes('↳'))).toBeFalse();
    });

    it('a call line is not rewritten in place on a terminal of 20 columns or fewer', async () => {
        const rig = rigWith([TURN, call(2, 'k1', 'List jobs'), result(3, 'k1'), DONE]);
        rig.terminal.cols = 20;
        await rig.run([], { value: 'x' });
        expect(rig.out.some((l) => l.includes(UP))).toBeFalse();
        expect(rig.out.some((l) => l.includes('✓'))).toBeTrue();
    });
});
