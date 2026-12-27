/** The parts of the tasks API answers that the terminal reads (the full shapes are in the tasks plugin spec, section 6). */

export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent';
export type StatusCategory = 'todo' | 'active' | 'done';

export interface Person {
    id: string;
    name: string;
}

export interface StatusView {
    id: string;
    name: string;
    category: StatusCategory;
    position?: number;
    color?: string | null;
}

export interface LabelView {
    id: string;
    name: string;
    color?: string | null;
}

export interface TaskView {
    id: string;
    ref: string;
    projectKey: string;
    number: number;
    title: string;
    description?: string;
    status: StatusView;
    priority: Priority;
    reporter: Person | null;
    assignees: Person[];
    labels: LabelView[];
    parentRef: string | null;
    subtaskCount: number;
    dueAt: string | null;
    startAt: string | null;
    version: number;
    createdAt: string;
    updatedAt: string;
    watching?: boolean;
}

export interface ProjectView {
    id: string;
    key: string;
    name: string;
    description: string;
    private: boolean;
    archived: boolean;
    role: 'viewer' | 'member' | 'admin';
    /** True when the account (or one of its groups) is in the members list, as opposed to a role from `tasks:admin`; absent on older servers. */
    member?: boolean;
    taskCount?: number;
    openCount?: number;
    statuses?: StatusView[];
    labels?: LabelView[];
}

export interface CommentView {
    id: string;
    author: Person;
    body: string | null;
    createdAt: string;
}

export interface Page<T> {
    items: T[];
    total: number;
}

export interface BoardColumn extends StatusView {
    total: number;
    items: TaskView[];
}

export interface BoardView {
    project: { id: string; key: string; name: string; archived: boolean };
    statuses: BoardColumn[];
}

/** A query as the API takes it: names to text, `undefined` left out. */
export type Query = Record<string, string | number | undefined>;
