import { BoardView, CommentView, Page, ProjectView, Query, StatusCategory, StatusView, LabelView, TaskView } from './models';

const PREFIX = '/api/v1/qcli/tasks';

/** The server answered with an error status; `code` is the `error` of its body (`not_found`, `conflict`, ...). */
export class TasksApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code?: string,
        readonly field?: string,
        readonly body?: any,
    ) {
        super(message);
        this.name = 'TasksApiError';
    }

    /** The tasks plugin's own "not found" (a task, project or key that is missing or cannot be seen), as opposed to a route that does not exist. */
    get isTaskNotFound(): boolean {
        return this.status === 404 && this.code === 'not_found';
    }

    /** The version conflict answer: the task as it is now, when the server sends it. */
    get currentTask(): TaskView | undefined {
        return this.status === 409 && this.code === 'conflict' && !this.field ? this.body?.task : undefined;
    }
}

/** The request never got an answer (offline, refused, a certificate, CORS). */
export class TasksNetworkError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TasksNetworkError';
    }
}

const qs = (query?: Query): string => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
        if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const text = params.toString();
    return text ? `?${text}` : '';
};

const e = encodeURIComponent;

/** The tasks API of one connected server, called with the headers of the signed-in session. */
export class TasksClient {
    constructor(
        readonly serverName: string,
        private readonly baseUrl: string,
        private readonly headers: () => Record<string, string>,
    ) {}

    /** Tells two sessions of one server apart (the completion cache and the identity are kept per session). */
    get identityKey(): string {
        return `${this.serverName}|${this.headers()['Authorization'] ?? ''}`;
    }

    async request<T>(method: string, path: string, options: { query?: Query; body?: unknown; signal?: AbortSignal; prefix?: string } = {}): Promise<T> {
        const url = `${this.baseUrl.replace(/\/+$/, '')}${options.prefix ?? PREFIX}${path}${qs(options.query)}`;
        const headers: Record<string, string> = { Accept: 'application/json', ...this.headers() };
        if (options.body !== undefined) headers['Content-Type'] = 'application/json';
        let response: Response;
        try {
            response = await fetch(url, {
                method,
                headers,
                body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
                signal: options.signal,
            });
        } catch (err) {
            throw new TasksNetworkError(err instanceof Error ? err.message : String(err));
        }
        const text = await response.text().catch(() => '');
        let body: any;
        try {
            body = text ? JSON.parse(text) : undefined;
        } catch {
            body = undefined;
        }
        if (response.ok && text && body === undefined && response.status !== 204) {
            // A proxy, a login page or the SPA fallback answers 200 with something that is not the API
            throw new TasksApiError(502, 'the server did not answer with JSON (is this the server URL, and does it have the tasks plugin?)', 'not_json');
        }
        if (!response.ok) {
            const message = (body && (body.message ?? body.error)) || `${response.status} ${response.statusText}`.trim();
            throw new TasksApiError(response.status, String(message), body?.error, body?.field, body);
        }
        return body as T;
    }

    // ---- tasks
    listTasks(query: Query, signal?: AbortSignal): Promise<Page<TaskView>> {
        return this.request('GET', '/tasks', { query, signal });
    }
    getTask(ref: string): Promise<TaskView> {
        return this.request('GET', `/tasks/${e(ref)}`);
    }
    createTask(body: Record<string, unknown>): Promise<TaskView> {
        return this.request('POST', '/tasks', { body });
    }
    updateTask(ref: string, body: Record<string, unknown>): Promise<TaskView> {
        return this.request('PUT', `/tasks/${e(ref)}`, { body });
    }
    deleteTask(ref: string, expectedVersion: number): Promise<void> {
        return this.request('DELETE', `/tasks/${e(ref)}`, { query: { expectedVersion } });
    }
    moveTask(ref: string, statusId: string): Promise<TaskView> {
        return this.request('POST', `/tasks/${e(ref)}/move`, { body: { statusId } });
    }
    listComments(ref: string, size = 20): Promise<Page<CommentView>> {
        return this.request('GET', `/tasks/${e(ref)}/comments`, { query: { size } });
    }
    addComment(ref: string, body: string): Promise<CommentView> {
        return this.request('POST', `/tasks/${e(ref)}/comments`, { body: { body } });
    }

    // ---- projects
    listProjects(query: Query = {}, signal?: AbortSignal): Promise<Page<ProjectView>> {
        return this.request('GET', '/projects', { query, signal });
    }
    getProject(key: string): Promise<ProjectView> {
        return this.request('GET', `/projects/${e(key)}`);
    }
    createProject(body: { key: string; name: string; private?: boolean; description?: string }): Promise<ProjectView> {
        return this.request('POST', '/projects', { body });
    }
    async listStatuses(key: string): Promise<StatusView[]> {
        return (await this.request<Page<StatusView>>('GET', `/projects/${e(key)}/statuses`)).items;
    }
    async listLabels(key: string): Promise<LabelView[]> {
        return (await this.request<Page<LabelView>>('GET', `/projects/${e(key)}/labels`)).items;
    }
    board(key: string): Promise<BoardView> {
        return this.request('GET', `/projects/${e(key)}/board`);
    }

    async getMembers(key: string): Promise<Array<{ kind: string; subjectId: string; role: string }>> {
        return (await this.request<Page<{ kind: string; subjectId: string; role: string }>>('GET', `/projects/${e(key)}/members`)).items;
    }

    // ---- who is signed in (the users plugin of the server)
    session(): Promise<{ user?: { id?: string; name?: string } } | undefined> {
        return this.request('GET', '/sessions/current', { prefix: '/api/v1/qcli' });
    }
    authMe(): Promise<{ username?: string } | undefined> {
        return this.request('GET', '/auth/me', { prefix: '/api/v1/qcli' });
    }

    // ---- my work
    myWorkCount(): Promise<{ total: number; totals: Record<string, number>; timeZone?: string; today?: string }> {
        return this.request('GET', '/my-work/count');
    }
}

export type { StatusCategory };
