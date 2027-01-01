import type {
    ICliServerAuthService,
    ICliServiceProvider,
} from '../interfaces/services';
import { ICliServerAuthService_TOKEN } from '../interfaces/services';

/**
 * A static header map or a function that returns one.
 * Use a function when headers contain short-lived tokens (e.g. JWTs)
 * so that every request gets a fresh value.
 *
 * @example
 * // Static
 * headers: { 'X-Api-Key': 'abc123' }
 *
 * // Dynamic (token refresh)
 * headers: () => ({ Authorization: `Bearer ${auth.getToken()}` })
 */
export type CliHeadersProvider =
    | Record<string, string>
    | (() => Record<string, string>);

/**
 * Resolves a CliHeadersProvider to a plain header map.
 */
export function resolveHeaders(
    provider?: CliHeadersProvider,
): Record<string, string> {
    if (!provider) return {};
    return typeof provider === 'function' ? provider() : provider;
}

/**
 * Resolves auth headers for a server request using the auth service if available,
 * otherwise falls back to resolving config headers directly.
 *
 * This is the single entry point plugins should use to get headers for server requests.
 *
 * @param services  The service provider (from context.services)
 * @param serverName  The server name
 * @param configHeaders  The headers from CliServerConfig
 * @returns Resolved headers ready for use
 */
export function resolveServerHeaders(
    services: ICliServiceProvider | undefined,
    serverName: string,
    configHeaders?: CliHeadersProvider,
): Record<string, string> {
    if (services) {
        const authService = services.get<ICliServerAuthService>(
            ICliServerAuthService_TOKEN,
        );
        if (authService) {
            return authService.getHeaders(serverName, configHeaders);
        }
    }
    return resolveHeaders(configHeaders);
}

/**
 * Configuration for a remote CLI server
 */
export type CliServerConfig = {
    /** Unique identifier, used for namespacing commands */
    name: string;

    /** Base URL of the server, e.g. "https://api.example.com" */
    url: string;

    /** Whether this server is enabled. @default true */
    enabled?: boolean;

    /**
     * Custom headers sent with every request (e.g. auth tokens).
     * Can be a static object or a function that returns fresh headers
     * on each call (useful for rotating tokens / JWTs).
     */
    headers?: CliHeadersProvider;

    /** Request timeout in milliseconds. @default 30000 */
    timeout?: number;

    /**
     * How the server is watched (the `server-health:<name>` background
     * service): pinged every `interval` while connected, retried with a
     * capped backoff while down. `false` turns polling off: the server is then
     * checked only when a command fails with a network error, the browser
     * comes back online or the tab becomes visible.
     * @default { interval: 30000, retryDelay: 5000, maxRetryDelay: 60000 }
     */
    healthCheck?: false | CliServerHealthCheckOptions;
};

/**
 * Polling of a server's health (`CliServerConfig.healthCheck`). Nothing is
 * polled while the tab is hidden or the browser is offline.
 */
export type CliServerHealthCheckOptions = {
    /**
     * Milliseconds between checks while the server is connected; 0 polls
     * only while it is down. @default 30000
     */
    interval?: number;
    /** First retry delay while the server is down, doubled after each failed check. @default 5000 */
    retryDelay?: number;
    /** Longest delay between retries while the server is down. @default 60000 */
    maxRetryDelay?: number;
};

/**
 * Which rows of a longer result a server table holds. Commands that page (`--skip`,
 * `--take`) send it; servers also send it, with `truncated`, when they cut a
 * table from a command that does not page.
 */
export type CliServerTablePage = {
    /** Rows skipped before these */
    skip: number;
    /** Rows asked for */
    take: number;
    /** All rows, when the command knows it */
    total?: number;
    /** Whether more rows follow */
    hasMore: boolean;
    /** The server cut the table: `--skip` will not show the rest */
    truncated?: boolean;
};

/** Color of a span, badge, status or block (output v2). Mapped to the theme's colors by the client. */
export type CliServerTone = 'success' | 'error' | 'warning' | 'info' | 'muted' | 'accent';

/** Icons a server can name (output v2): Unicode glyphs with an ASCII fallback in the client. */
export type CliServerIconName =
    | 'check'
    | 'cross'
    | 'warn'
    | 'info'
    | 'dot'
    | 'arrow'
    | 'folder'
    | 'file'
    | 'db'
    | 'user'
    | 'clock'
    | 'lock'
    | 'key'
    | 'plug'
    | 'server'
    | 'star'
    | 'play'
    | 'pause'
    | 'stop'
    | 'refresh';

/**
 * Inline rich text (output v2). Raw ANSI in any string is shown escaped by the
 * client, never interpreted.
 */
export type CliServerSpan = {
    text: string;
    tone?: CliServerTone;
    bold?: boolean;
    dim?: boolean;
    italic?: boolean;
    underline?: boolean;
    /** Rendered as inline code */
    code?: boolean;
    /** A URL */
    link?: string;
    /** A command line the user can run */
    command?: string;
    /** Drawn before the text */
    icon?: CliServerIconName;
};

/** Type of a typed table column or key-value entry (output v2). */
export type CliServerColumnType =
    | 'text'
    | 'status'
    | 'number'
    | 'bytes'
    | 'duration'
    | 'datetime'
    | 'bool'
    | 'link'
    | 'code'
    | 'tags';

/**
 * A typed table column (output v2). With columns, table rows hold raw values:
 * a string for text, code, status and datetime (ISO 8601), a number for
 * number, bytes and duration (milliseconds), a boolean for bool, a URL or
 * `{ text, url }` for link, a string array for tags; `null` is an empty cell.
 */
export type CliServerColumn = {
    key?: string;
    title: string;
    type: CliServerColumnType;
    /** Default: right for number, bytes and duration, left otherwise */
    align?: 'left' | 'right';
    /** Status only: value -> tone */
    tones?: Record<string, CliServerTone>;
};

/** A raw cell value of a typed table (output v2). */
export type CliServerCellValue =
    | string
    | number
    | boolean
    | null
    | undefined
    | string[]
    | { text: string; url: string };

/** One node of a `tree` block (output v2). */
export type CliServerTreeNode = {
    label: string;
    spans?: CliServerSpan[];
    icon?: CliServerIconName;
    children?: CliServerTreeNode[];
};

/** A key-value entry; with `type` the value is raw and formatted like a table cell (output v2). */
export type CliServerKeyValueEntry = {
    key: string;
    value: any;
    type?: CliServerColumnType;
    tones?: Record<string, CliServerTone>;
};

/** A follow-up command of an `actions` block (output v2). */
export type CliServerAction = { label: string; command: string; tone?: CliServerTone };

/**
 * A single output item in a server response. The first five types are output
 * v1; the rest, and the optional fields marked v2, need `outputVersion: 2` in
 * the request. Every block may carry an `id`: a later block with the same id
 * replaces it.
 */
export type CliServerOutput = (
    | {
          type: 'text';
          value: string;
          style?: 'success' | 'error' | 'info' | 'warning';
          /** v2: rich text; `value` stays the plain text */
          spans?: CliServerSpan[];
      }
    | {
          type: 'table';
          headers: string[];
          /** Strings (v1) or, with `columns`, raw values */
          rows: any[][];
          page?: CliServerTablePage;
          /** v2: typed columns */
          columns?: CliServerColumn[];
          /** v2: the command that opens each row */
          rowCommands?: (string | null)[];
          /** v2: asks for the pager */
          interactive?: boolean;
      }
    | { type: 'list'; items: string[]; ordered?: boolean }
    | { type: 'json'; value: any }
    | { type: 'key-value'; entries: CliServerKeyValueEntry[] }
    | { type: 'heading'; text: string; level?: 1 | 2; icon?: CliServerIconName }
    | { type: 'panel'; title?: string; tone?: CliServerTone; blocks: CliServerOutput[] }
    | { type: 'badges'; items: { label: string; tone?: CliServerTone; icon?: CliServerIconName }[] }
    | { type: 'tree'; nodes: CliServerTreeNode[] }
    | {
          type: 'progress';
          id: string;
          label?: string;
          value?: number;
          total?: number;
          done?: boolean;
          tone?: CliServerTone;
      }
    | { type: 'code'; value: string; language?: string; title?: string }
    | { type: 'diff'; value: string; title?: string }
    | {
          type: 'chart';
          kind: 'sparkline' | 'bar';
          title?: string;
          unit?: string;
          values?: number[];
          items?: { label: string; value: number; tone?: CliServerTone }[];
      }
    | {
          type: 'callout';
          tone: 'tip' | 'info' | 'warning' | 'danger' | 'success';
          title?: string;
          value: string;
          spans?: CliServerSpan[];
      }
    | { type: 'link'; text?: string; url: string }
    | { type: 'actions'; items: CliServerAction[] }
    | {
          /**
           * Asks the client to open an interactive session on one of the
           * server's WebSockets (the shell protocol); only sent to clients
           * that request `sessions: true`. A command writes at most one, last.
           */
          type: 'session';
          /** A path on the same server, starting with `/ws/` */
          path: string;
          /** String values added to the query (`cols` and `rows` are added by the client) */
          params?: Record<string, string>;
          /** Shown when the session starts and ends */
          title?: string;
      }
) & { id?: string };

/** The kind of question a server command asks (output v2 prompts). */
export type CliServerPromptKind = 'confirm' | 'select' | 'multiselect' | 'input' | 'password' | 'number' | 'date' | 'text' | 'form';

/** `event: prompt` on `/execute/stream` (requests with `interactive: true`). */
export type CliServerPrompt = {
    /** The same for every prompt of one request */
    streamId: string;
    /** `p1`, `p2`, ... */
    id: string;
    kind: CliServerPromptKind;
    message: string;
    default?: any;
    /** select and multiselect only */
    options?: { label: string; value: string }[];
    placeholder?: string;
    /** number and date only: the lowest value (a number, or a `YYYY-MM-DD` date) */
    min?: number | string;
    /** number and date only: the highest value */
    max?: number | string;
    /** number only: how much ↑/↓ change the value */
    step?: number;
    /** form only: the fields (as `CliFormField`, without the functions) */
    fields?: CliServerPromptField[];
};

/** A field of a `form` prompt: `CliFormField` without `validate` and `when`. */
export type CliServerPromptField = {
    name: string;
    label: string;
    kind: 'text' | 'password' | 'number' | 'confirm' | 'select' | 'multiselect' | 'date' | 'textarea';
    required?: boolean;
    default?: any;
    placeholder?: string;
    help?: string;
    options?: { label: string; value: string }[];
    min?: number | string;
    max?: number | string;
    step?: number;
};

/** Body of `POST <base>/execute/stream/answer`. */
export type CliServerPromptAnswer =
    | { streamId: string; id: string; value: boolean | number | string | string[] | Record<string, unknown> }
    | { streamId: string; id: string; cancelled: true };

/**
 * Structured response from a server command execution
 */
export type CliServerResponse = {
    exitCode: number;
    outputs: CliServerOutput[];
};

/**
 * Metadata about a remote command processor, returned by GET /api/qd/commands
 */
export type CliServerCommandDescriptor = {
    command: string;
    description?: string;
    version?: string;
    /** Other names of the command (servers with command metadata) */
    aliases?: string[];
    /** Example command lines for help */
    examples?: { command: string; description?: string }[];
    /** Longer help text: paragraphs separated by a blank line */
    documentation?: string;
    /** The group the command is listed under in help */
    module?: string;
    /** One emoji for help */
    icon?: string;
    parameters?: {
        name: string;
        aliases?: string[];
        description: string;
        required: boolean;
        type: string;
        defaultValue?: any;
        /** The only values the parameter takes */
        allowedValues?: string[];
        /** Example values */
        examples?: string[];
        /** The value is a secret: masked in the history and in events. A `password` or `secret` type means the same. */
        secret?: boolean;
    }[];
    processors?: CliServerCommandDescriptor[];
};

/**
 * Server capabilities returned by GET /api/qd/capabilities
 */
export type CliServerCapabilities = {
    /** Whether this server supports remote shell access */
    shell: boolean;
    /** Server operating system (e.g. "linux", "win32", "darwin") */
    os?: string;
    /** Path to the shell binary on the server */
    shellPath?: string;
    /** Server version string */
    version?: string;
    /** Whether this server supports SSE streaming execution */
    streaming?: boolean;
    /** Highest output version the server writes (2: output v2) */
    outputVersion?: number;
    /** Whether streamed commands can ask questions (`event: prompt`) */
    prompts?: boolean;
    /** Whether commands can ask the client to open interactive sessions (`session` blocks) */
    sessions?: boolean;
};
