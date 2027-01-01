import { Terminal } from '@xterm/xterm';
import { CliTerminalWriter, imageChunks, imageFallback } from '../lib/services/cli-terminal-writer';
import { CapturingTerminalWriter } from '../lib/services/capturing-terminal-writer';
import { addonOf } from '../lib/images';
import { CliTestHarness } from '@qodalis/cli-testing';

const canvas = (w = 40, h = 20) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.fillRect(0, 0, w, h);
    return c;
};
const flush = (t: Terminal) => new Promise<void>((r) => t.write('', r));
const lines = (t: Terminal) => {
    const b = t.buffer.active;
    return Array.from({ length: b.length }, (_, i) => b.getLine(i)!.translateToString(true));
};

describe('writeImage', () => {
    const realChunk = imageChunks.writer;
    let hosts: HTMLElement[];
    let terms: Terminal[];
    const open = () => {
        const host = document.createElement('div');
        host.style.cssText = 'width:800px;height:400px';
        document.body.appendChild(host);
        const t = new Terminal({ cols: 80, rows: 20, allowProposedApi: true });
        t.open(host);
        hosts.push(host);
        terms.push(t);
        return t;
    };

    beforeEach(() => {
        hosts = [];
        terms = [];
    });
    afterEach(() => {
        imageChunks.writer = realChunk;
        terms.forEach((t) => t.dispose());
        hosts.forEach((h) => h.remove());
    });

    it('writes text, an image, then text, in that order (Review Focus 2)', async () => {
        const t = open();
        const w = new CliTerminalWriter(t);
        w.writeln('before');
        await w.writeImage(canvas(), { alt: 'chart' });
        w.writeln('after');
        await flush(t);
        const l = lines(t).filter((x, i, a) => i < a.lastIndexOf('after') + 1);
        expect(l[0]).toBe('before');
        expect(l[l.length - 1]).toBe('after');
        expect(l.length).toBeGreaterThan(2);
        expect(addonOf(t)!.storageUsage).toBeGreaterThan(0);
    });

    it('writes the fallback when the chunk cannot load', async () => {
        const t = open();
        imageChunks.writer = () => Promise.reject(new Error('offline'));
        await new CliTerminalWriter(t).writeImage(canvas(), { alt: 'chart' });
        await flush(t);
        expect(lines(t)[0]).toBe('[image: chart]');
    });

    it('writes the fallback for a failing URL, without an unhandled rejection (Review Focus 1)', async () => {
        const t = open();
        spyOn(window, 'fetch').and.rejectWith(new TypeError('network'));
        await new CliTerminalWriter(t).writeImage('https://example.invalid/a.png', { alt: 'chart' });
        await flush(t);
        expect(lines(t)[0]).toBe('[image: chart]');
    });

    it('writes [image] without an alt', async () => {
        const t = open();
        await new CliTerminalWriter(t).writeImage('javascript:alert(1)');
        await flush(t);
        expect(lines(t)[0]).toBe('[image]');
    });

    it('captures the fallback and does not load the chunk when muted (Review Focus 3)', async () => {
        const t = open();
        const chunk = jasmine.createSpy('chunk').and.callFake(realChunk);
        imageChunks.writer = chunk;
        const w = new CapturingTerminalWriter(new CliTerminalWriter(t), { muted: true });
        await w.writeImage(canvas(), { alt: 'chart' });
        expect(chunk).not.toHaveBeenCalled();
        expect((w as any)._lines).toContain('[image: chart]');
    });

    it('captures and draws when not muted', async () => {
        const t = open();
        const w = new CapturingTerminalWriter(new CliTerminalWriter(t));
        await w.writeImage(canvas(), { alt: 'chart' });
        expect((w as any)._lines).toContain('[image: chart]');
        expect(addonOf(t)!.storageUsage).toBeGreaterThan(0);
    });

    it('writes nothing and throws nothing when the terminal is disposed first (Review Focus 5)', async () => {
        const t = open();
        const write = spyOn(t, 'write').and.callThrough();
        let release!: () => void;
        spyOn(window, 'fetch').and.returnValue(new Promise((r) => (release = () => r(new Response(new Blob(), { status: 404 })))));
        const done = new CliTerminalWriter(t).writeImage('https://example.invalid/a.png', { alt: 'x' });
        t.dispose();
        release();
        await expectAsync(done).toBeResolved();
        expect(write).not.toHaveBeenCalled();
    });

    it('gives each terminal its own addon', async () => {
        const a = open();
        const b = open();
        await new CliTerminalWriter(a).writeImage(canvas());
        await new CliTerminalWriter(b).writeImage(canvas());
        expect(addonOf(a)).toBeDefined();
        expect(addonOf(a)).not.toBe(addonOf(b));
    });

    it('is recorded by the test harness, which writes the fallback text', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor({
            command: 'pic',
            description: 'Draws',
            processCommand: async (_c, context) => {
                await context.writer.writeImage(canvas(), { alt: 'chart', width: 10 });
            },
        });
        const result = await harness.execute('pic');
        expect(result.images[0]).toEqual({ alt: 'chart', width: 10 });
        expect(result.output).toContain('[image: chart]');
    });

    it('strips control characters from the alt text (M1)', () => {
        const text = imageFallback({ alt: 'a\x1b]8;;http://x\x07b\nc\u0085d' });
        expect(text).toBe('[image: a]8;;http://xbcd]');
        expect(/[\u0000-\u001f\u007f-\u009f]/.test(text)).toBeFalse();
    });

    it('the test harness sanitises the alt text as the writer does (N7)', async () => {
        const harness = new CliTestHarness();
        harness.registerProcessor({
            command: 'pic',
            description: 'Draws',
            processCommand: async (_c, context) => {
                await context.writer.writeImage(canvas(), { alt: 'a\x1b]8;;http://x\x07b\nc\u0085d' });
            },
        });
        const result = await harness.execute('pic');
        expect(result.output).toContain(imageFallback({ alt: 'a\x1b]8;;http://x\x07b\nc\u0085d' }));
        expect(result.output).not.toContain('\x1b');
    });

    it('draws into a terminal that is detached but not disposed (M2)', async () => {
        const t = open();
        const w = new CliTerminalWriter(t);
        const parent = t.element!.parentElement!;
        parent.removeChild(t.element!);
        await w.writeImage('javascript:alert(1)', { alt: 'x' });
        parent.appendChild(t.element!);
        await flush(t);
        expect(lines(t)[0]).toBe('[image: x]');
    });

    it('resolves, writing nothing, when the terminal is disposed while writing (M6)', async () => {
        const t = open();
        const done = new CliTerminalWriter(t).writeImage(canvas(), { alt: 'x' });
        t.dispose();
        await expectAsync(done).toBeResolved();
    });

    it('never rejects even when the fallback cannot be written (M3)', async () => {
        const t = open();
        imageChunks.writer = () => Promise.reject(new Error('offline'));
        spyOn(t, 'writeln').and.throwError('disposed');
        await expectAsync(new CliTerminalWriter(t).writeImage(canvas())).toBeResolved();
    });

    it('a command\'s writer drops an image whose command has ended (E2)', async () => {
        const t = open();
        const w = new CapturingTerminalWriter(new CliTerminalWriter(t));
        const late = w.writeImage(canvas(), { alt: 'chart' });
        w.ended = true;
        await late;
        await flush(t);
        expect(lines(t).join('').trim()).toBe('');
        expect(addonOf(t)?.storageUsage ?? 0).toBe(0);
        // the fallback text is not written either
        const bad = w.writeImage('javascript:alert(1)');
        await bad;
        await flush(t);
        expect(lines(t).join('').trim()).toBe('');
    });

    it('a writer whose command is running still draws', async () => {
        const t = open();
        const w = new CapturingTerminalWriter(new CliTerminalWriter(t));
        await w.writeImage(canvas(), { alt: 'chart' });
        await flush(t);
        expect(addonOf(t)!.storageUsage).toBeGreaterThan(0);
    });

    it('a command that ended gets no fallback text either when the image code cannot load (X4)', async () => {
        const t = open();
        imageChunks.writer = () => Promise.reject(new Error('offline'));
        const w = new CapturingTerminalWriter(new CliTerminalWriter(t));
        w.ended = true;
        await w.writeImage(canvas(), { alt: 'chart' });
        await flush(t);
        expect(lines(t).join('').trim()).toBe('');
    });

    it('a drop check the caller passed is kept next to the writer\'s own (X4)', async () => {
        const seen: { drop?: () => boolean }[] = [];
        const inner: any = { writeImage: async (_s: unknown, o: { drop?: () => boolean }) => void seen.push(o) };
        const w = new CapturingTerminalWriter(inner);
        let caller = false;
        await w.writeImage('x', { drop: () => caller } as any);
        expect(seen[0].drop!()).toBeFalse();
        caller = true;
        expect(seen[0].drop!()).toBeTrue();
        caller = false;
        w.ended = true;
        expect(seen[0].drop!()).toBeTrue();
    });
});

describe('writeLink (X6)', () => {
    const open = () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const t = new Terminal({ cols: 80, rows: 10, allowProposedApi: true });
        t.open(host);
        return { t, done: () => (t.dispose(), host.remove()) };
    };

    it('writes a hyperlink only for http, https and mailto addresses without control characters', async () => {
        const { t, done } = open();
        const writes: string[] = [];
        const real = t.write.bind(t);
        const realLn = t.writeln.bind(t);
        t.write = ((d: string, cb?: () => void) => (writes.push(String(d)), real(d, cb))) as typeof t.write;
        t.writeln = ((d: string, cb?: () => void) => (writes.push(String(d)), realLn(d, cb))) as typeof t.writeln;
        const w = new CliTerminalWriter(t);
        w.writeLink('docs', 'https://x.test');
        w.writeLink('mail', 'mailto:a@b.test');
        w.writeLink('evil', 'https://x.test\x07\x1b[2Jz');
        w.writeLink('script', 'javascript:alert(1)');
        await flush(t);
        const all = writes.join('');
        expect(all).toContain('\x1b]8;;https://x.test\x07docs');
        expect(all).toContain('\x1b]8;;mailto:a@b.test\x07mail');
        expect(all).not.toContain('\x1b[2J');
        expect(all).not.toContain('\x1b]8;;javascript');
        expect(lines(t).filter((l) => l.startsWith('evil'))).toEqual(['evil (https://x.test[2Jz)']);
        expect(lines(t).filter((l) => l.startsWith('script'))).toEqual(['script (javascript:alert(1))']);
        done();
    });
});
