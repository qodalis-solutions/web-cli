import {
    CliFormField,
    CliFormOptions,
    CliSelectOption,
    truncateToWidth,
    visibleLength,
} from '@qodalis/cli-core';
import { IInputMode, InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';
import { oneLine } from '../one-line';
import { TitleItem, titleRow } from '../../view/view-rows';
import { applyEditingKey, CliKillRing, CliLineBuffer } from '../cli-line-buffer';

const codePoints = (text: string): string[] => Array.from(text);
const UP = ['\x1b[A', '\x1bOA'];
const DOWN = ['\x1b[B', '\x1bOB'];
const LEFT = ['\x1b[D', '\x1bOD'];
const RIGHT = ['\x1b[C', '\x1bOC'];
const SHIFT_TAB = '\x1b[Z';
const CTRL_S = '\x13';
const TEXT_KINDS = ['text', 'password', 'number', 'date'];
const SUBMIT = '\u0000submit';
const NEXT_SECTION = ['\x1b[1;5C', '\x1b[6~'];
const PREVIOUS_SECTION = ['\x1b[1;5D', '\x1b[5~'];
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
    /** The current field by name (or SUBMIT): a `when` that hides a field above it must not move the focus. */
    private currentKey = '';
    private scroll = 0;
    private formError: string | null = null;
    private sub: IInputMode | 'loading' | null = null;
    /** Sections: the current one's name, and the fields a submit found invalid (their sections are marked). */
    private section = '';
    private readonly invalid = new Set<string>();
    private readonly sectioned: boolean;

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
        this.sectioned = fields.some((f) => !!f.section);
        this.currentKey = this.shown()[0]?.name ?? SUBMIT;
    }

    activate(): void {
        // The host activates the form again when a child control pops: the form is redrawn by `done`
        if (this.sub) return;
        this.host.terminal.write('\x1b[?25l');
        this.hint(
            this.sectioned
                ? ['tab next', 'pgdn section', 'ctrl+s submit', 'esc cancel']
                : ['tab next', 'shift+tab back', 'enter next', 'ctrl+s submit', 'esc cancel'],
        );
        this.renderAll();
    }

    override cancelPrompt(): void {
        if (this.sub && this.sub !== 'loading') this.sub.cancelPrompt?.();
        this.sub = null;
        this.cancel();
    }

    override handleKeyEvent(event: KeyboardEvent): boolean {
        // Esc or Ctrl+C while a child control's code loads: nothing opens afterwards
        if (this.sub === 'loading' && (event.code === 'Escape' || (event.code === 'KeyC' && event.ctrlKey))) {
            this.sub = null;
        }
        return super.handleKeyEvent(event);
    }

    onResize(): void {
        if (this.sub) return;
        this.clearFromFirstRow();
        this.renderAll();
    }

    async handleInput(data: string): Promise<void> {
        if (this.sub) return;
        const hadError = this.formError !== null;
        this.formError = null;
        await this.handle(data);
        // An error a key cleared is no longer drawn, even when the key changed nothing
        if (hadError && !this.isResolved && !this.sub) this.renderAll();
    }

    private async handle(data: string): Promise<void> {
        if (data === CTRL_S) {
            this.submit();
            return;
        }
        if (this.sectioned && (NEXT_SECTION.includes(data) || PREVIOUS_SECTION.includes(data))) {
            this.switchSection(NEXT_SECTION.includes(data) ? 1 : -1);
        } else if (this.sectioned && (DOWN.includes(data) || UP.includes(data))) {
            this.step(DOWN.includes(data) ? 1 : -1);
        } else if (data === '\t' || DOWN.includes(data)) {
            this.go(1);
        } else if (data === SHIFT_TAB || UP.includes(data)) {
            this.go(-1);
        } else if (this.onSubmitRow()) {
            if (data === '\r' || data === ' ') this.submit();
            else this.renderAll();
        } else {
            await this.handleField(this.sync()[this.current], data);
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
                const text = d == null ? '' : oneLine(String(d));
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

    private sectionOf(field: CliFormField): string {
        return field.section || this.options?.generalLabel || 'General';
    }

    /** The shown fields (with sections: grouped by section, in order of first appearance), with the current index found again from the current field's name. */
    private sync(): CliFormField[] {
        let fields = this.shown();
        if (this.sectioned) {
            const names = [...new Set(fields.map((f) => this.sectionOf(f)))];
            fields = names.flatMap((n) => fields.filter((f) => this.sectionOf(f) === n));
        }
        let index = this.currentKey === SUBMIT ? fields.length : fields.findIndex((f) => f.name === this.currentKey);
        if (index < 0) index = Math.min(this.current, fields.length);
        this.setCurrent(index, fields);
        if (this.sectioned) {
            if (index < fields.length) this.section = this.sectionOf(fields[index]);
            else if (!this.sectionNames(fields).includes(this.section)) {
                // The section of the current field is gone: the nearest shown one is the last
                this.section = this.sectionNames(fields).pop() ?? '';
            }
        }
        return fields;
    }

    /** The section names that have a shown field, in order. */
    private sectionNames(fields: CliFormField[]): string[] {
        return [...new Set(fields.map((f) => this.sectionOf(f)))];
    }

    private switchSection(direction: 1 | -1): void {
        const fields = this.sync();
        const names = this.sectionNames(fields);
        if (names.length < 2) return;
        const at = names.indexOf(this.section);
        // A current section that is no longer shown counts as "before the first"
        const target = at < 0 ? names[direction > 0 ? 0 : names.length - 1] : names[(at + direction + names.length) % names.length];
        this.section = target;
        this.scroll = 0;
        this.setCurrent(fields.findIndex((f) => this.sectionOf(f) === target), fields);
        this.renderAll();
    }

    /**
     * ↓ and ↑ in a form with sections follow the rows on screen: the fields of the section, its `[ Submit ]`, and
     * on to the first field of the next section (Tab and Shift+Tab go from field to field across the sections).
     */
    private step(direction: 1 | -1): void {
        const fields = this.sync();
        const names = this.sectionNames(fields);
        const inSection = fields.map((f, i) => (this.sectionOf(f) === this.section ? i : -1)).filter((i) => i >= 0);
        const at = Math.max(0, names.indexOf(this.section));
        const onSubmit = this.current >= fields.length;
        if (direction > 0) {
            if (onSubmit) {
                this.section = names[(at + 1) % names.length];
                this.setCurrent(fields.findIndex((f) => this.sectionOf(f) === this.section), fields);
            } else if (this.current === inSection[inSection.length - 1]) {
                this.setCurrent(fields.length, fields);
            } else {
                this.setCurrent(this.current + 1, fields);
            }
        } else if (onSubmit) {
            this.setCurrent(inSection[inSection.length - 1], fields);
        } else if (this.current === inSection[0]) {
            this.section = names[(at - 1 + names.length) % names.length];
            this.setCurrent(fields.length, fields);
        } else {
            this.setCurrent(this.current - 1, fields);
        }
        this.scroll = 0;
        this.renderAll();
    }

    private setCurrent(index: number, fields: CliFormField[]): void {
        this.current = index;
        this.currentKey = index >= fields.length ? SUBMIT : fields[index].name;
    }

    private onSubmitRow(): boolean {
        return this.sync().length === this.current;
    }

    private go(direction: 1 | -1): void {
        const fields = this.sync();
        const count = fields.length + 1;
        this.setCurrent((this.current + direction + count) % count, fields);
        this.renderAll();
    }

    private async handleField(field: CliFormField, data: string): Promise<void> {
        this.touched = field.name;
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
        } else if (this.editingKey(field, s, data)) {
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

    private editingKey(field: CliFormField, s: FieldState, data: string): boolean {
        const buffer = new CliLineBuffer();
        buffer.setText(s.text);
        buffer.cursorPosition = s.cursor;
        // A password's cut text never enters the ring the visible fields share
        const ring = field.kind === 'password' ? { text: '' } : this.killRing;
        if (!applyEditingKey(buffer, data, ring)) return false;
        s.text = buffer.text;
        s.cursor = buffer.cursorPosition;
        return true;
    }

    // ── Opening a control for a multiselect or textarea field ────────

    private async open(field: CliFormField): Promise<void> {
        const s = this.state.get(field.name)!;
        this.sub = 'loading';
        const done = (answer: unknown): void => {
            if (answer != null) {
                if (field.kind === 'multiselect') s.value = answer;
                else {
                    s.text = String(answer);
                    s.value = s.text;
                }
            }
            this.sub = null;
            // The control left its answered line where the form began: erase it and draw the form there again
            this.host.terminal.write('\x1b[A\r\x1b[J');
            this.renderAll();
        };
        // Load first: nothing is drawn or pushed for a form that was cancelled in the meantime
        const loaded =
            field.kind === 'multiselect'
                ? (await import('./multi-select-input-mode')).MultiSelectInputMode
                : (await import('./text-input-mode')).TextInputMode;
        if (this.isResolved || this.sub !== 'loading') return;
        let mode: IInputMode;
        if (field.kind === 'multiselect') {
            const chosen = new Set(s.value as string[]);
            const options = (field.options ?? []).map((o) => ({ ...o, label: oneLine(o.label), checked: chosen.has(o.value) }));
            mode = new (loaded as typeof import('./multi-select-input-mode').MultiSelectInputMode)(
                this.host, (v) => done(v), oneLine(field.label), options, { searchable: options.length > 12 });
        } else {
            mode = new (loaded as typeof import('./text-input-mode').TextInputMode)(
                this.host, (v) => done(v), oneLine(field.label), {
                    default: s.text,
                    placeholder: field.placeholder,
                    submit: 'enter',
                });
        }
        // The form gives its rows to the control, which starts on the form's first row
        this.clearExtraLines();
        this.host.terminal.write('\r\x1b[2K');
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
        const fields = this.sync();
        const all = this.shown();
        const values: Record<string, unknown> = {};
        for (const field of all) values[field.name] = this.result(field, this.read(field));
        this.invalid.clear();
        let first = -1;
        for (let i = 0; i < fields.length; i++) {
            const message = this.problem(fields[i], values);
            if (!message) continue;
            if (first < 0) {
                first = i;
                this.formError = oneLine(message);
                // Without sections the first problem stops the check, as it always did
                if (!this.sectioned) break;
            }
            this.invalid.add(fields[i].name);
        }
        if (first >= 0) {
            this.setCurrent(first, fields);
            this.renderAll();
            return;
        }
        const shown = all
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

    /** Too few rows for the scroll rows and the field's help: they are left out, the form keeps to the terminal. */
    private tight(): boolean {
        return this.host.getTerminalRows() < (this.sectioned ? 8 : 7);
    }

    private windowSize(slots: number): number {
        const rows = this.host.getTerminalRows();
        // The question, the section row, the error row and the hint row stay
        if (this.tight()) return Math.max(1, Math.min(slots, rows - (2 + (this.sectioned ? 1 : 0) + (this.formError ? 1 : 0))));
        return Math.max(1, Math.min(slots, rows - (this.sectioned ? 8 : 7)));
    }

    /** The field a key last changed: only its mark is checked again (with the values a submit would check). */
    private touched = '';

    /** A field whose problem a submit found and that is valid now is no longer marked. */
    private pruneInvalid(fields: CliFormField[]): void {
        if (!this.touched || !this.invalid.has(this.touched)) return;
        const field = fields.find((f) => f.name === this.touched);
        const values: Record<string, unknown> = {};
        for (const f of fields) values[f.name] = this.result(f, this.read(f));
        if (!field || !this.problem(field, values)) this.invalid.delete(this.touched);
    }

    /** `Account   Access !   Notes`: the current section bold and underlined, a `!` red after a section with a problem; scrolls like the tabbed view's row. */
    private tabRow(fields: CliFormField[]): string {
        const items: TitleItem[] = this.sectionNames(fields).map((name) => {
            const flag = fields.some((f) => this.sectionOf(f) === name && this.invalid.has(f.name));
            const label = oneLine(name);
            const text = name === this.section ? `\x1b[1;4m${label}\x1b[0m` : label;
            return { text: text + (flag ? ' \x1b[31m!\x1b[0m' : ''), width: visibleLength(label) + (flag ? 2 : 0), flag };
        });
        const current = Math.max(0, this.sectionNames(fields).indexOf(this.section));
        return titleRow(items, current, Math.max(1, this.host.getTerminalCols() - 1));
    }

    private renderAll(): void {
        const all = this.sync();
        this.pruneInvalid(all);
        // The rows of the current section (all of them without sections), then the submit row
        const indices = all.map((_, i) => i).filter((i) => !this.sectioned || this.sectionOf(all[i]) === this.section);
        const fields = this.sectioned ? indices.map((i) => all[i]) : all;
        const slots = indices.length + 1;
        const at = this.current >= all.length ? indices.length : Math.max(0, indices.indexOf(this.current));
        const size = this.windowSize(slots);
        if (at < this.scroll) this.scroll = at;
        if (at >= this.scroll + size) this.scroll = at - size + 1;
        this.scroll = Math.max(0, Math.min(this.scroll, slots - size));

        const cols = this.host.getTerminalCols();
        // One label column for every section, so it does not move when the tab changes
        const widest = Math.max(1, ...all.map((f) => visibleLength(oneLine(f.label))));
        const labelCol = Math.max(3, Math.min(widest + 4, Math.floor(cols / 3)));
        const currentField = all[this.current];

        this.clearExtraLines();
        this.host.terminal.write('\x1b[2K\r' + this.question(this.title));
        if (this.sectioned) this.rowOf(this.tabRow(all));
        const tight = this.tight();
        if (this.scroll > 0 && !tight) this.rowOf(`\x1b[2m  \u2191 ${this.scroll} more\x1b[0m`);
        const end = Math.min(slots, this.scroll + size);
        for (let i = this.scroll; i < end; i++) {
            if (i === fields.length) {
                const label = `[ ${this.options?.submitLabel ?? 'Submit'} ]`;
                this.rowOf(i === at ? `  \x1b[36m\u276F\x1b[0m \x1b[1m${label}\x1b[0m` : `    ${label}`);
            } else {
                this.rowOf(this.fieldRow(fields[i], i === at, labelCol, cols));
                if (i === at && this.formError) {
                    this.rowOf(`  \x1b[31m\u2715 ${this.formError}\x1b[0m`);
                }
            }
        }
        if (end < slots && !tight) this.rowOf(`\x1b[2m  \u2193 ${slots - end} more\x1b[0m`);
        const help = oneLine(currentField?.help);
        if (help && !tight) this.rowOf(`\x1b[2m  ${help}\x1b[0m`);
        if (this.formError && this.current >= all.length) this.rowOf(`  \x1b[31m\u2715 ${this.formError}\x1b[0m`);
        this.writeFooterRows();
        if (this.rows > 0) this.host.terminal.write(`\x1b[${this.rows}A`);
    }

    private rowOf(text: string): void {
        this.writeRow(text);
        this.rows++;
    }

    private fieldRow(field: CliFormField, current: boolean, labelCol: number, cols: number): string {
        const lead = current ? '  \x1b[36m\u276F\x1b[0m ' : '    ';
        const name = truncateToWidth(oneLine(field.label), labelCol - 2);
        const padded = name + ' '.repeat(Math.max(0, labelCol - visibleLength(name)));
        const label = current ? `\x1b[1m${padded}\x1b[0m` : `\x1b[2m${padded}\x1b[0m`;
        const room = Math.max(1, cols - 1 - 4 - labelCol);
        return lead + label + this.valueCell(field, current, room);
    }

    private valueCell(field: CliFormField, current: boolean, room: number): string {
        const s = this.state.get(field.name)!;
        const shown = oneLine(this.display(field));
        if (!shown) {
            const hint = field.placeholder ? truncateToWidth(oneLine(field.placeholder), Math.max(0, room - 1), '') : '';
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
            while (used + visibleLength(chars[at] ?? ' ') > room && start < at) {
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
