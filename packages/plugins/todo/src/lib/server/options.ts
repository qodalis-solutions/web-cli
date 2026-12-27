import { ICliCommandParameterDescriptor } from '@qodalis/cli-core';

type Verb = 'ls' | 'add' | 'edit';

const text = (name: string, description: string, aliases?: string[], repeatable = false): ICliCommandParameterDescriptor => ({
    name,
    description,
    type: 'string',
    required: false,
    ...(aliases ? { aliases } : {}),
    ...(repeatable ? { repeatable: true } : {}),
});
const flag = (name: string, description: string): ICliCommandParameterDescriptor => ({ name, description, type: 'boolean', required: false });

const PROJECT = text('project', 'The project key', ['p']);
const DUE = text('due', 'Due date: a day (2026-12-30) or a word (today, tomorrow, fri, +3d, -2d)', ['d']);
const START = text('start', 'Start date, as --due');
const PRIORITY = text('priority', 'Priority (urgent, high, medium, low, none, or p1..p4)');
const STATUS = text('status', 'Status of the project');
const ASSIGNEE = text('assignee', 'A person (@name); repeat it or separate names with commas', ['a'], true);
const LABEL = text('label', 'A label; repeat it or separate names with commas', ['l'], true);
const DESCRIPTION = text('description', 'The description');
const JSON_FLAG = flag('json', 'Print the result as JSON');

/**
 * The options of `ls`, `add` and `edit` in server mode. They are declared only while server mode is on: declaring them in local mode
 * would make the engine take the words after them (`todo add Call mom -a lot`) and change what the local commands save.
 */
const SERVER_OPTIONS: Record<Verb, ICliCommandParameterDescriptor[]> = {
    ls: [
        PROJECT,
        text('status', 'Only tasks in this status'),
        text('assignee', 'Only tasks of this person (@name)', ['a']),
        text('label', 'Only tasks with this label', ['l']),
        text('priority', 'Only tasks with this priority'),
        text('q', 'Search text (the free words of the line do the same)'),
        text('sort', 'Sort field'),
        text('page', 'Page number'),
        text('size', 'Page size'),
        text('due', 'Only tasks due by this day or word', ['d']),
        flag('all', 'Include done tasks and other people\'s'),
        JSON_FLAG,
    ],
    add: [PROJECT, DUE, START, PRIORITY, STATUS, ASSIGNEE, LABEL, DESCRIPTION, text('parent', 'The parent task (ref)'), JSON_FLAG],
    edit: [DUE, START, PRIORITY, STATUS, ASSIGNEE, LABEL, DESCRIPTION, JSON_FLAG],
};

/** `own` plus, in server mode, the server options of the verb that `own` does not declare. */
export function withServerOptions(verb: Verb, own: ICliCommandParameterDescriptor[], serverMode: boolean): ICliCommandParameterDescriptor[] {
    if (!serverMode) return own;
    const names = new Set(own.map((p) => p.name));
    return [...own, ...SERVER_OPTIONS[verb].filter((p) => !names.has(p.name))];
}
