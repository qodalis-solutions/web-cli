/**
 * The `cells` vectors of docs/superpowers/specs/2026-12-03-server-output-v2-vectors.json
 * (copied: the specs cannot import JSON). Keep in sync with that file; the
 * three servers run the same vectors.
 */
export const CELL_VECTORS: { type: string; value: unknown; plain: string }[] = [
    {
        type: 'text',
        value: 'abc',
        plain: 'abc',
    },
    {
        type: 'text',
        value: null,
        plain: '',
    },
    {
        type: 'code',
        value: 'npm ci',
        plain: 'npm ci',
    },
    {
        type: 'status',
        value: 'running',
        plain: 'running',
    },
    {
        type: 'number',
        value: 1234.5,
        plain: '1234.5',
    },
    {
        type: 'number',
        value: 0,
        plain: '0',
    },
    {
        type: 'number',
        value: 42,
        plain: '42',
    },
    {
        type: 'bytes',
        value: 0,
        plain: '0 B',
    },
    {
        type: 'bytes',
        value: 512,
        plain: '512 B',
    },
    {
        type: 'bytes',
        value: 1023,
        plain: '1023 B',
    },
    {
        type: 'bytes',
        value: 1024,
        plain: '1.0 KB',
    },
    {
        type: 'bytes',
        value: 1536,
        plain: '1.5 KB',
    },
    {
        type: 'bytes',
        value: 1048576,
        plain: '1.0 MB',
    },
    {
        type: 'bytes',
        value: 1610612736,
        plain: '1.5 GB',
    },
    {
        type: 'bytes',
        value: 1099511627776,
        plain: '1.0 TB',
    },
    {
        type: 'bytes',
        value: 2251799813685248,
        plain: '2048.0 TB',
    },
    {
        type: 'duration',
        value: 0,
        plain: '0 ms',
    },
    {
        type: 'duration',
        value: 250,
        plain: '250 ms',
    },
    {
        type: 'duration',
        value: 999,
        plain: '999 ms',
    },
    {
        type: 'duration',
        value: 1000,
        plain: '1 s',
    },
    {
        type: 'duration',
        value: 1500,
        plain: '1.5 s',
    },
    {
        type: 'duration',
        value: 12000,
        plain: '12 s',
    },
    {
        type: 'duration',
        value: 59940,
        plain: '59.9 s',
    },
    {
        type: 'duration',
        value: 60000,
        plain: '1m 0s',
    },
    {
        type: 'duration',
        value: 303000,
        plain: '5m 3s',
    },
    {
        type: 'duration',
        value: 7500000,
        plain: '2h 5m',
    },
    {
        type: 'duration',
        value: 273600000,
        plain: '3d 4h',
    },
    {
        type: 'datetime',
        value: '2026-12-03T10:15:00Z',
        plain: '2026-12-03T10:15:00Z',
    },
    {
        type: 'bool',
        value: true,
        plain: 'yes',
    },
    {
        type: 'bool',
        value: false,
        plain: 'no',
    },
    {
        type: 'bool',
        value: null,
        plain: '',
    },
    {
        type: 'link',
        value: 'https://qodalis.com',
        plain: 'https://qodalis.com',
    },
    {
        type: 'link',
        value: {
            text: 'Docs',
            url: 'https://cli.qodalis.com/docs',
        },
        plain: 'Docs (https://cli.qodalis.com/docs)',
    },
    {
        type: 'tags',
        value: ['a', 'b'],
        plain: 'a, b',
    },
    {
        type: 'tags',
        value: [],
        plain: '',
    },
    {
        type: 'bytes',
        value: 'n/a',
        plain: 'n/a',
    },
];

/**
 * The `session` entries of the `downgrade` vectors (same file): the v1 text of
 * a session block, which the client prints in a non-interactive terminal.
 */
export const SESSION_DOWNGRADE_VECTORS: { name: string; block: any; v1: { type: 'text'; value: string }[] }[] = [
    {
        name: 'session with title',
        block: { type: 'session', path: '/ws/v1/qcli/docker/exec', params: { host: 'local', container: 'web' }, title: 'web' },
        v1: [{ type: 'text', value: 'Interactive session: web' }],
    },
    {
        name: 'session',
        block: { type: 'session', path: '/ws/v1/qcli/docker/exec' },
        v1: [{ type: 'text', value: 'Interactive session' }],
    },
];
