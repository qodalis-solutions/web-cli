import { CliServerPrompt, CliServerPromptAnswer, ICliExecutionContext } from '@qodalis/cli-core';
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

    let value: boolean | number | string | string[] | null;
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
