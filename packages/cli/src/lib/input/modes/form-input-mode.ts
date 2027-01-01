import {
    CliFormField,
    CliFormOptions,
    CliSelectOption,
    truncateToWidth,
    visibleLength,
} from '@qodalis/cli-core';
import { IInputMode, InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';
import { applyEditingKey, CliKillRing, CliLineBuffer } from '../cli-line-buffer';

const codePoints = (text: string): string[] => Array.from(text);
const UP = ['\x1b[A', '\x1bOA'];
const DOWN = ['\x1b[B', '\x1bOB'];
const LEFT = ['\x1b[D', '\x1bOD'];
const RIGHT = ['\x1b[C', '\x1bOC'];
const SHIFT_TAB = '\x1b[Z';
const CTRL_S = '\x13';
const TEXT_KINDS = ['text', 'password', 'number', 'date'];
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The state of one field: text kinds edit `text` at `cursor`, the others hold `value`. */
interface FieldState {
    text: string;
    cursor: number;
    value: unknown;
}

/**
 * Input mode for a form: labelled fields in one column, edited in place. Text, password,
 * number and date are typed in the row, confirm toggles, select cycles; multiselect and
 * textarea open their own control under the form and return to it with the value.
 */
export class FormInputMode extends InputModeBase<Record<string, unknown>> {
    private readonly state = new Map<string, FieldState>();
    private readonly killRing: CliKillRing = { text: '' };
    private current = 0;
    private scroll = 0;
    private formError: string | null = null;
    private sub: IInputMode | 'loading' | null = null;

    constructor(
        host: InputModeHost,
        resolve: (value: Record<string, unknown> | null) => void,
        private readonly title: string,
        private readonly fields: CliFormField[],
        private readonly options?: CliFormOptions,
    ) {
        super(host, resolve, title);
        this.deferFooter = true;
        for (const field of fields) {
            this.state.set(field.name, this.initial(field));
        }
    }

    activate(): void {
        this.host.terminal.write('\x1b[?25l');
        this.hint(['tab next', 'shift+tab back', 'enter next', 'ctrl+s submit', 'esc cancel']);
        this.renderAll();
    }

    override cancelPrompt(): void {
        if (this.sub && this.sub !== 'loading') this.sub.cancelPrompt?.();
        this.sub = null;
        this.cancel();
    }

    onResize(): void {
        if (this.sub) return;
        this.renderAll();
    }

    async handleInput(data: string): Promise<void> {
        if (this.sub) return;
        if (this.formError) {
            this.formError = null;
        }
        if (data === CTRL_S) {
            this.submit();
            return;
        }
        if (data === '\t' || DOWN.includes(data)) {
            this.go(1);
        } else if (data === SHIFT_TAB || UP.includes(data)) {
            this.go(-1);
        } else if (this.onSubmitRow()) {
            if (data === '\r' || data === ' ') this.submit();
            else this.renderAll();
        } else {
            await this.handleField(this.shown()[this.current], data);
        }
    }

    // ── Fields ───────────────────────────────────────────────────────

    private initial(field: CliFormField): FieldState {
        const d = field.default;
        switch (field.kind) {
            case 'confirm':
                return { text: '', cursor: 0, value: d === true };
            case 'select': {
                const options = field.options ?? [];
                const found = options.find((o) => o.value === d);
                return { text: '', cursor: 0, value: found ? found.value : options[0]?.value ?? '' };
            }
            case 'multiselect':
                return { text: '', cursor: 0, value: Array.isArray(d) ? d.map(String) : [] };
            case 'textarea': {
                const text = d == null ? '' : String(d);
                return { text, cursor: 0, value: text };
            }
            default: {
                const text = d == null ? '' : String(d);
                return { text, cursor: text.length, value: null };
            }
        }
    }

    /** The typed value of a field, as `when` and `validate` see it (invalid numbers are `null`). */
    private read(field: CliFormField): unknown {
        const s = this.state.get(field.name)!;
        switch (field.kind) {
            case 'number': {
                const t = s.text.trim();
                const n = t === '' ? NaN : Number(t);
                return Number.isFinite(n) ? n : null;
            }
            case 'confirm':
            case 'select':
            case 'multiselect':
                return s.value;
            default:
                return s.text;
        }
    }

    private values(fields: CliFormField[] = this.fields): Record<string, unknown> {
        const values: Record<string, unknown> = {};
        for (const field of fields) values[field.name] = this.read(field);
        return values;
    }

    /** The fields that are shown now (their `when` is true for the values of every field). */
    private shown(): CliFormField[] {
        const all = this.values();
        return this.fields.filter((f) => !f.when || f.when({ ...all }));
    }

    private onSubmitRow(): boolean {
        return this.current >= this.shown().length;
    }

    private go(direction: 1 | -1): void {
        const count = this.shown().length + 1;
        this.current = (this.current + direction + count) % count;
        this.renderAll();
    }

    private async handleField(field: CliFormField, data: string): Promise<void> {
        const s = this.state.get(field.name)!;
        switch (field.kind) {
            case 'confirm':
                if (data === '\r') this.go(1);
                else if (data === ' ' || LEFT.includes(data) || RIGHT.includes(data)) s.value = !s.value;
                else if (data === 'y' || data === 'Y') s.value = true;
                else if (data === 'n' || data === 'N') s.value = false;
                else return;
                this.renderAll();
                return;
            case 'select':
                this.handleSelect(field, s, data);
                return;
            case 'multiselect':
            case 'textarea':
                if (data === '\r' || data === ' ') await this.open(field);
                return;
            default:
                this.handleText(field, s, data);
        }
    }

    private handleSelect(field: CliFormField, s: FieldState, data: string): void {
        const options = field.options ?? [];
        if (data === '\r') {
            this.go(1);
            return;
        }
        if (!options.length) return;
        const at = Math.max(0, options.findIndex((o) => o.value === s.value));
        if (RIGHT.includes(data) || data === ' ') {
            s.value = options[(at + 1) % options.length].value;
        } else if (LEFT.includes(data)) {
            s.value = options[(at - 1 + options.length) % options.length].value;
        } else if (data.length > 0 && !data.startsWith('\x1b') && !/[\u0000-\u001f\u007f]/.test(data)) {
            // Type to jump: the next option whose label starts with the typed letter
            const letter = data.toLowerCase();
            for (let i = 1; i <= options.length; i++) {
                const option = options[(at + i) % options.length];
                if (option.label.toLowerCase().startsWith(letter)) {
                    s.value = option.value;
                    break;
                }
            }
        } else {
            return;
        }
        this.renderAll();
    }

    private handleText(field: CliFormField, s: FieldState, data: string): void {
        if (data === '\r') {
            this.go(1);
        } else if (data === '\u007F') {
            if (s.cursor > 0) {
                const before = codePoints(s.text.slice(0, s.cursor));
                const removed = before.pop()!;
                s.text = before.join('') + s.text.slice(s.cursor);
                s.cursor -= removed.length;
            }
        } else if (LEFT.includes(data)) {
            if (s.cursor > 0) s.cursor -= codePoints(s.text.slice(0, s.cursor)).pop()!.length;
        } else if (RIGHT.includes(data)) {
            if (s.cursor < s.text.length) s.cursor += codePoints(s.text.slice(s.cursor))[0].length;
        } else if (this.editingKey(s, data)) {
            // Home/End, Ctrl+A/E/U/K/W/Y
        } else if (data.startsWith('\x1b')) {
            return;
        } else {
            let text = data.replace(/[\u0000-\u001f\u007f]+/g, '');
            if (field.kind === 'number') text = text.replace(/[^0-9.eE+-]/g, '');
            if (field.kind === 'date') text = text.replace(/[^0-9\-/.]/g, '');
            if (!text) return;
            s.text = s.text.slice(0, s.cursor) + text + s.text.slice(s.cursor);
            s.cursor += text.length;
        }
        this.renderAll();
    }

    private editingKey(s: FieldState, data: string): boolean {
        const buffer = new CliLineBuffer();
        buffer.setText(s.text);
        buffer.cursorPosition = s.cursor;
        if (!applyEditingKey(buffer, data, this.killRing)) return false;
        s.text = buffer.text;
        s.cursor = buffer.cursorPosition;
        return true;
    }

    // ── Opening a control for a multiselect or textarea field ────────

    private async open(field: CliFormField): Promise<void> {
        const s = this.state.get(field.name)!;
        this.sub = 'loading';
        const below = this.rows;
        // Under the form's last row: the control starts on a fresh row there
        this.host.terminal.write(`${below > 0 ? `\x1b[${below}B` : ''}\r\n`);
        const done = (answer: unknown): void => {
            if (answer != null) {
                if (field.kind === 'multiselect') s.value = answer;
                else {
                    s.text = String(answer);
                    s.value = s.text;
                }
            }
            this.sub = null;
            // The control left its answered line on the fresh row: erase it, go back to the form's first row
            this.host.terminal.write(`\x1b[A\x1b[2K\r${below + 1 > 0 ? `\x1b[${below + 1}A` : ''}`);
            this.renderAll();
        };
        let mode: IInputMode;
        if (field.kind === 'multiselect') {
            const { MultiSelectInputMode } = await import('./multi-select-input-mode');
            const chosen = new Set(s.value as string[]);
            const options = (field.options ?? []).map((o) => ({ ...o, checked: chosen.has(o.value) }));
            mode = new MultiSelectInputMode(this.host, (v) => done(v), field.label, options, { searchable: options.length > 12 });
        } else {
            const { TextInputMode } = await import('./text-input-mode');
            mode = new TextInputMode(this.host, (v) => done(v), field.label, {
                default: s.text,
                placeholder: field.placeholder,
                submit: 'enter',
            });
        }
        if (this.sub !== 'loading') return; // cancelled while loading
        this.sub = mode;
        this.host.pushMode(mode);
    }

    // ── Submit ───────────────────────────────────────────────────────

    private problem(field: CliFormField, values: Record<string, unknown>): string | null {
        const s = this.state.get(field.name)!;
        const value = this.read(field);
        const empty =
            field.kind === 'number' || TEXT_KINDS.includes(field.kind) || field.kind === 'textarea'
                ? s.text.trim() === ''
                : field.kind === 'multiselect'
                  ? (value as unknown[]).length === 0
                  : field.kind === 'select'
                    ? value === ''
                    : false;
        if (empty) {
            return field.required ? `${field.label} is required` : field.validate?.(this.result(field, value), values) ?? null;
        }
        if (field.kind === 'number') {
            if (value === null) return 'Please enter a valid number';
            if (typeof field.min === 'number' && (value as number) < field.min) return `Value must be at least ${field.min}`;
            if (typeof field.max === 'number' && (value as number) > field.max) return `Value must be at most ${field.max}`;
        } else if (field.kind === 'date') {
            const refused = this.dateProblem(s.text.trim(), field);
            if (refused) return refused;
        }
        return field.validate?.(this.result(field, value), values) ?? null;
    }

    private dateProblem(text: string, field: CliFormField): string | null {
        const m = DATE.exec(text);
        if (!m) return 'Invalid date format, expected YYYY-MM-DD';
        const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (month < 1 || month > 12) return 'Month must be between 1 and 12';
        const maxDay = new Date(year, month, 0).getDate();
        if (day < 1 || day > maxDay) return `Day must be between 1 and ${maxDay} for the given month`;
        if (typeof field.min === 'string' && text < field.min) return `Date must not be before ${field.min}`;
        if (typeof field.max === 'string' && text > field.max) return `Date must not be after ${field.max}`;
        return null;
    }

    /** The value a field gives in the result (an empty number is `null`, text is trimmed of nothing). */
    private result(field: CliFormField, value: unknown): unknown {
        if (field.kind === 'date' && typeof value === 'string') return value.trim();
        return value;
    }

    private submit(): void {
        const fields = this.shown();
        const values: Record<string, unknown> = {};
        for (const field of fields) values[field.name] = this.result(field, this.read(field));
        for (let i = 0; i < fields.length; i++) {
            const message = this.problem(fields[i], values);
            if (message) {
                this.current = i;
                this.formError = message;
                this.renderAll();
                return;
            }
        }
        const shown = fields
            .map((f) => `${f.label}=${this.display(f, true)}`)
            .join(', ');
        this.finish(values, shown);
    }

    // ── Drawing ──────────────────────────────────────────────────────

    /** How a field's value reads in its row (`forAnswer`: no cursor, no placeholder). */
    private display(field: CliFormField, forAnswer = false): string {
        const s = this.state.get(field.name)!;
        switch (field.kind) {
            case 'password':
                return '\u2022'.repeat(forAnswer ? 4 : codePoints(s.text).length);
            case 'confirm':
                return s.value ? 'Yes' : 'No';
            case 'select': {
                const label = (field.options ?? []).find((o) => o.value === s.value)?.label ?? '';
                return forAnswer ? label : `\u2039 ${label} \u203A`;
            }
            case 'multiselect': {
                const chosen = s.value as string[];
                const labels = chosen.map((v) => (field.options ?? []).find((o: CliSelectOption) => o.value === v)?.label ?? v);
                if (forAnswer) return labels.join('+');
                return labels.length ? `${labels.join(', ')} (${labels.length})` : '';
            }
            case 'textarea': {
                const lines = s.text.split('\n');
                const more = lines.length - 1;
                return lines[0] + (more > 0 ? ` (+${more} ${more === 1 ? 'line' : 'lines'})` : '');
            }
            default:
                return s.text;
        }
    }

    private windowSize(): number {
        return Math.max(1, Math.min(this.shown().length + 1, this.host.getTerminalRows() - 7));
    }

    private renderAll(): void {
        const fields = this.shown();
        const slots = fields.length + 1;
        this.current = Math.min(this.current, slots - 1);
        const size = this.windowSize();
        if (this.current < this.scroll) this.scroll = this.current;
        if (this.current >= this.scroll + size) this.scroll = this.current - size + 1;
        this.scroll = Math.max(0, Math.min(this.scroll, slots - size));

        const cols = this.host.getTerminalCols();
        const widest = Math.max(1, ...fields.map((f) => visibleLength(f.label)));
        const labelCol = Math.max(3, Math.min(widest + 4, Math.floor(cols / 3)));

        this.clearExtraLines();
        this.host.terminal.write('\x1b[2K\r' + this.question(this.title));
        if (this.scroll > 0) this.rowOf(`\x1b[2m  \u2191 ${this.scroll} more\x1b[0m`);
        const end = Math.min(slots, this.scroll + size);
        for (let i = this.scroll; i < end; i++) {
            if (i === fields.length) {
                const label = `[ ${this.options?.submitLabel ?? 'Submit'} ]`;
                this.rowOf(i === this.current ? `  \x1b[36m\u276F\x1b[0m \x1b[1m${label}\x1b[0m` : `    ${label}`);
            } else {
                this.rowOf(this.fieldRow(fields[i], i === this.current, labelCol, cols));
                if (i === this.current && this.formError) {
                    this.rowOf(`  \x1b[31m\u2715 ${this.formError}\x1b[0m`);
                }
            }
        }
        if (end < slots) this.rowOf(`\x1b[2m  \u2193 ${slots - end} more\x1b[0m`);
        const help = fields[this.current]?.help;
        if (help) this.rowOf(`\x1b[2m  ${help}\x1b[0m`);
        if (this.formError && this.current >= fields.length) this.rowOf(`  \x1b[31m\u2715 ${this.formError}\x1b[0m`);
        this.writeFooterRows();
        if (this.rows > 0) this.host.terminal.write(`\x1b[${this.rows}A`);
    }

    private rowOf(text: string): void {
        this.writeRow(text);
        this.rows++;
    }

    private fieldRow(field: CliFormField, current: boolean, labelCol: number, cols: number): string {
        const lead = current ? '  \x1b[36m\u276F\x1b[0m ' : '    ';
        const name = truncateToWidth(field.label, labelCol - 2);
        const padded = name + ' '.repeat(Math.max(0, labelCol - visibleLength(name)));
        const label = current ? `\x1b[1m${padded}\x1b[0m` : `\x1b[2m${padded}\x1b[0m`;
        const room = Math.max(1, cols - 1 - 4 - labelCol);
        return lead + label + this.valueCell(field, current, room);
    }

    private valueCell(field: CliFormField, current: boolean, room: number): string {
        const s = this.state.get(field.name)!;
        const shown = this.display(field);
        if (!shown) {
            const hint = field.placeholder ? truncateToWidth(field.placeholder, Math.max(0, room - 1), '') : '';
            const none = field.kind === 'multiselect' ? 'none' : '';
            if (current && TEXT_KINDS.includes(field.kind)) return `\x1b[7m \x1b[0m\x1b[2m${hint}\x1b[0m`;
            return `\x1b[2m${hint || none}\x1b[0m`;
        }
        if (current && TEXT_KINDS.includes(field.kind)) {
            // Slide the text so the cursor cell stays inside the room
            const chars = codePoints(field.kind === 'password' ? shown : s.text);
            const at = codePoints(s.text.slice(0, s.cursor)).length;
            let start = 0;
            let used = visibleLength(chars.slice(0, at).join(''));
            while (used > room - 1 && start < at) {
                used -= visibleLength(chars[start]);
                start++;
            }
            const before = chars.slice(start, at).join('');
            const cell = chars[at] ?? ' ';
            const after = truncateToWidth(chars.slice(at + 1).join(''), Math.max(0, room - used - visibleLength(cell)), '');
            return `${before}\x1b[7m${cell}\x1b[0m${after}`;
        }
        return truncateToWidth(shown, room);
    }
}
