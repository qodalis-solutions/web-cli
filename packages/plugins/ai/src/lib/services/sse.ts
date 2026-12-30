/** One event of the stream: `event:` is the type, `id:` the sequence number, `data:` the JSON. */
export interface SseEvent {
    type: string;
    /** `id:` of the record; 0 when the record has none (such an event is never taken for a repeat). */
    seq: number;
    data: unknown;
}

/**
 * Reads the complete records of a server-sent event stream from the text received so far. A record ends with a blank
 * line; what follows the last one (a record that is still arriving) is returned as `rest`: put it in front of the next
 * chunk. Comment lines (`: keep-alive`) are skipped, CRLF and CR line ends are read like LF.
 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
    // A CR at the very end may be the first half of a CRLF: it waits for the next chunk
    const held = buffer.endsWith('\r') ? '\r' : '';
    const text = buffer.slice(0, buffer.length - held.length).replace(/\r\n?/g, '\n');
    const records = text.split('\n\n');
    const rest = (records.pop() ?? '') + held;
    const events: SseEvent[] = [];
    for (const record of records) {
        const event = parseRecord(record);
        if (event) events.push(event);
    }
    return { events, rest };
}

function parseRecord(record: string): SseEvent | undefined {
    let type = '';
    let id = '';
    const data: string[] = [];
    for (const line of record.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') type = value;
        else if (field === 'id') id = value;
        else if (field === 'data') data.push(value);
    }
    if (!type && data.length === 0) return undefined;
    const joined = data.join('\n');
    let parsed: unknown = joined;
    try {
        parsed = JSON.parse(joined);
    } catch {
        // not JSON: the text as it is
    }
    const seq = Number(id);
    return { type: type || 'message', seq: Number.isFinite(seq) && id !== '' ? seq : 0, data: parsed };
}
