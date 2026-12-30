import { parseSse } from '../lib/services/sse';

describe('parseSse', () => {
    it('parses a complete record', () => {
        const { events, rest } = parseSse('event: text\nid: 3\ndata: {"delta":"hi"}\n\n');
        expect(events).toEqual([{ type: 'text', seq: 3, data: { delta: 'hi' } }]);
        expect(rest).toBe('');
    });

    it('keeps an incomplete record as the rest, and finishes it with the next chunk', () => {
        const first = parseSse('event: text\nid: 1\ndata: {"del');
        expect(first.events).toEqual([]);
        const second = parseSse(first.rest + 'ta":"a"}\n\nevent: done\nid: 2\ndata: {"status":"completed"}\n\nevent: te');
        expect(second.events.map((e) => [e.type, e.seq])).toEqual([['text', 1], ['done', 2]]);
        expect(second.rest).toBe('event: te');
    });

    it('splits a record in the middle of the blank line separator', () => {
        const first = parseSse('event: a\nid: 1\ndata: 1\n');
        expect(first.events).toEqual([]);
        const second = parseSse(first.rest + '\n');
        expect(second.events).toEqual([{ type: 'a', seq: 1, data: 1 }]);
    });

    it('ignores comment lines, also a record that is only a comment', () => {
        const { events } = parseSse(': keep-alive\n\nevent: title\n: inside\nid: 5\ndata: {"title":"T"}\n\n');
        expect(events).toEqual([{ type: 'title', seq: 5, data: { title: 'T' } }]);
    });

    it('reads CRLF line ends', () => {
        const { events, rest } = parseSse('event: text\r\nid: 2\r\ndata: {"delta":"x"}\r\n\r\n');
        expect(events).toEqual([{ type: 'text', seq: 2, data: { delta: 'x' } }]);
        expect(rest).toBe('');
    });

    it('joins several data lines with a newline and keeps data that is not JSON as text', () => {
        const { events } = parseSse('event: x\nid: 1\ndata: a\ndata: b\n\n');
        expect(events[0].data).toBe('a\nb');
    });
});
