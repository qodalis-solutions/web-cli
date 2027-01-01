import { CliFormField, CliServerPrompt, CliServerPromptAnswer, ICliExecutionContext } from '@qodalis/cli-core';
import { escapeControl } from './text';

/** `Name: ` for line prompts (a message ending in `:` or `?` keeps its own mark). */
function linePrompt(message: string): string {
    return /[:?]\s*$/.test(message) ? `${message.trimEnd()} ` : `${message}: `;
}

/**
 * Ask a server prompt (`event: prompt`) with the input reader and build the
 * answer to post: the value by kind (boolean, option value, option values,
 * string), or `cancelled` when the user pressed Esc or Ctrl+C or the command
 * was aborted.
 */
export async function askServerPrompt(
    prompt: CliServerPrompt,
    context: ICliExecutionContext,
): Promise<CliServerPromptAnswer> {
    const base = { streamId: prompt.streamId, id: prompt.id };
    const cancelled = (): CliServerPromptAnswer => ({ ...base, cancelled: true });
    if (context.signal?.aborted) return cancelled();

    const message = escapeControl(prompt.message ?? '');
    const options = (Array.isArray(prompt.options) ? prompt.options : [])
        .filter((o) => o && typeof o.value === 'string')
        .map((o) => ({ label: escapeControl(o.label ?? o.value), value: o.value }));
    const reader = context.reader;

    let value: boolean | number | string | string[] | Record<string, unknown> | null;
    switch (prompt.kind) {
        case 'confirm':
            value = await reader.readConfirm(message, typeof prompt.default === 'boolean' ? prompt.default : false);
            break;
        case 'select':
            if (!options.length) return cancelled();
            value = await reader.readSelect(message, options, {
                default: typeof prompt.default === 'string' ? prompt.default : undefined,
            });
            break;
        case 'multiselect': {
            if (!options.length) return cancelled();
            const checked = Array.isArray(prompt.default) ? prompt.default : [];
            value = await reader.readMultiSelect(
                message,
                options.map((o) => ({ ...o, checked: checked.includes(o.value) })),
            );
            break;
        }
        case 'password':
            value = await reader.readPassword(linePrompt(message));
            break;
        case 'number': {
            const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
            value = await reader.readNumber(message, {
                default: num(prompt.default),
                min: num(prompt.min),
                max: num(prompt.max),
                step: num(prompt.step),
            });
            break;
        }
        case 'date': {
            const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
            value = await reader.readDate(message, {
                default: str(prompt.default),
                min: str(prompt.min),
                max: str(prompt.max),
            });
            break;
        }
        case 'text':
            value = await reader.readText(message, {
                default: typeof prompt.default === 'string' ? prompt.default : undefined,
                placeholder: typeof prompt.placeholder === 'string' ? escapeControl(prompt.placeholder) : undefined,
            });
            break;
        case 'form': {
            const fields = formFields(prompt);
            if (!fields.length) return cancelled();
            value = await reader.readForm(message, fields);
            break;
        }
        case 'input':
        default:
            value = await reader.readLine(linePrompt(message), {
                default: typeof prompt.default === 'string' ? prompt.default : undefined,
                placeholder: typeof prompt.placeholder === 'string' ? escapeControl(prompt.placeholder) : undefined,
            });
            break;
    }

    if (value === null || value === undefined || context.signal?.aborted) return cancelled();
    return { ...base, value };
}

const FORM_KINDS = ['text', 'password', 'number', 'confirm', 'select', 'multiselect', 'date', 'textarea'];

/** The fields of a `form` prompt for `readForm`: what a server sent, without anything that is not a known field (texts lose control characters). */
function formFields(prompt: CliServerPrompt): CliFormField[] {
    const list = Array.isArray(prompt.fields) ? prompt.fields : [];
    const fields: CliFormField[] = [];
    for (const f of list) {
        if (!f || typeof f.name !== 'string' || !f.name || !FORM_KINDS.includes(f.kind)) continue;
        const field: CliFormField = { name: f.name, label: escapeControl(typeof f.label === 'string' ? f.label : f.name), kind: f.kind };
        if (f.required === true) field.required = true;
        if (f.default !== undefined) field.default = f.default;
        if (typeof f.placeholder === 'string') field.placeholder = escapeControl(f.placeholder);
        if (typeof f.help === 'string') field.help = escapeControl(f.help);
        if (Array.isArray(f.options)) {
            field.options = f.options
                .filter((o) => o && typeof o.value === 'string')
                .map((o) => ({ label: escapeControl(o.label ?? o.value), value: o.value }));
        }
        if (typeof f.min === 'number' || typeof f.min === 'string') field.min = f.min;
        if (typeof f.max === 'number' || typeof f.max === 'string') field.max = f.max;
        if (typeof f.step === 'number') field.step = f.step;
        fields.push(field);
    }
    return fields;
}
