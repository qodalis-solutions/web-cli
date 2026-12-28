/** Minimal browser globals so processors that touch them at import or construction time can be created under Node. */
export const STUBS = `
const g = globalThis as any;
const noop = () => undefined;
const storage = () => {
    const m = new Map<string, string>();
    return {
        getItem: (k: string) => (m.has(k) ? m.get(k) : null),
        setItem: (k: string, v: unknown) => void m.set(k, String(v)),
        removeItem: (k: string) => void m.delete(k),
        clear: () => m.clear(),
        key: (i: number) => [...m.keys()][i] ?? null,
        get length() { return m.size; },
    };
};
const element = (tag = 'div'): any => ({
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    children: [],
    appendChild: (c: unknown) => c,
    removeChild: (c: unknown) => c,
    setAttribute: noop,
    getAttribute: () => null,
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
});
if (g.window === undefined) g.window = g;
if (g.self === undefined) g.self = g;
for (const fn of ['addEventListener', 'removeEventListener', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    if (g[fn] === undefined) g[fn] = noop;
}
if (g.matchMedia === undefined) g.matchMedia = () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
// Defined, not read first: Node's own localStorage getter warns when it is touched
for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(g, name, { value: storage(), configurable: true, writable: true });
}
if (g.document === undefined) {
    g.document = { ...element('html'), body: element('body'), head: element('head'), documentElement: element('html'), createElement: element, createElementNS: (_: string, t: string) => element(t), cookie: '' };
}
if (g.navigator === undefined) g.navigator = { userAgent: 'node', platform: 'node', language: 'en-US', languages: ['en-US'], clipboard: {} };
export {};
`;
