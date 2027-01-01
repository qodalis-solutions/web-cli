import { CliMultiSelectOption, CliMultiSelectOptions } from '@qodalis/cli-core';
import { InputModeHost } from '../input-mode';
import { InputModeBase } from './input-mode-base';

/**
 * Represents an item in the flattened display list.
 * Can be either a selectable option or a non-selectable group header.
 */
interface DisplayItem {
    type: 'option' | 'group-header';
    option?: CliMultiSelectOption;
    groupName?: string;
}

/**
 * Input mode for selecting multiple options from a checkbox list.
 *
 * Features:
 * - Arrow key navigation with wrap-around
 * - Space to toggle checked state
 * - 'a' to select all / deselect all visible, enabled options; 'i' inverts them
 * - Home/End and PageUp/PageDown, a range row for long lists, min/max limits
 * - Disabled option skipping
 * - Group headers (non-selectable dividers)
 * - Optional type-to-filter search with highlighted matches
 * - Scroll support for long lists
 * - Description display (dim italic)
 * - onChange callback on toggle
 * - Modern checkboxes: ◉ (green) for checked, ○ (dim) for unchecked
 */
export class MultiSelectInputMode extends InputModeBase<string[]> {
    private selectedIndex = 0;
    private scrollOffset = 0;
    private maxVisible: number;
    private filter = '';
    private filteredOptions: CliMultiSelectOption[];
    /** Tracks checked state by option value */
    private checkedState: Map<string, boolean>;
    /** The error row's text, cleared by the next key */
    private errorText: string | null = null;
    /** Set by every redraw, so a key that changed nothing still clears a shown error */
    private redrawn = false;

    constructor(
        host: InputModeHost,
        resolve: (value: string[] | null) => void,
        private readonly promptText: string,
        private readonly options: CliMultiSelectOption[],
        private readonly selectOptions?: CliMultiSelectOptions,
    ) {
        super(host, resolve, promptText);
        this.deferFooter = true;
        this.filteredOptions = [...options];
        this.maxVisible = this.windowSize();

        // Initialize checked state from options
        this.checkedState = new Map();
        for (const opt of options) {
            this.checkedState.set(opt.value, opt.checked === true);
        }
    }

    activate(): void {
        // Hide cursor during selection
        this.host.terminal.write('\x1b[?25l');

        this.selectedIndex = 0;
        this.maxVisible = this.windowSize();

        this.renderAll();
    }

    /**
     * Handle keyboard events. When searchable and filter is non-empty,
     * Escape clears the filter instead of aborting.
     */
    override handleKeyEvent(event: KeyboardEvent): boolean {
        if (this.selectOptions?.searchable && this.filter.length > 0) {
            if (event.code === 'Escape') {
                this.clearFilter();
                return false;
            }
        }
        return super.handleKeyEvent(event);
    }

    async handleInput(data: string): Promise<void> {
        const hadError = this.errorText !== null;
        this.errorText = null;
        this.redrawn = false;
        const searchable = this.selectOptions?.searchable === true;

        if (data === '\x1b[A') {
            this.moveSelection(-1);
        } else if (data === '\x1b[B') {
            this.moveSelection(1);
        } else if (data === '\x1b[H' || data === '\x1b[1~' || data === '\x1bOH') {
            this.jumpTo(0);
        } else if (data === '\x1b[F' || data === '\x1b[4~' || data === '\x1bOF') {
            this.jumpTo(this.getSelectableCount() - 1);
        } else if (data === '\x1b[5~') {
            this.page(-1);
        } else if (data === '\x1b[6~') {
            this.page(1);
        } else if (data === ' ') {
            this.toggleCurrent();
        } else if (data === (searchable ? '\x01' : 'a')) {
            this.toggleAll();
        } else if (data === (searchable ? '\t' : 'i')) {
            this.invertVisible();
        } else if (data === '\r') {
            this.submit();
        } else if (data === '\u007F') {
            if (searchable && this.filter.length > 0) {
                this.filter = Array.from(this.filter).slice(0, -1).join('');
                this.applyFilter();
                this.renderAll();
            }
        } else if (data.startsWith('\x1b')) {
            // Ignore other escape sequences
        } else if (searchable) {
            // Typed or pasted text: control characters are dropped, never run as keys
            const text = data.replace(/[\u0000-\u001f\u007f]/g, '');
            if (text.length > 0) {
                this.filter += text;
                this.applyFilter();
                this.renderAll();
            }
        }

        if (hadError && !this.redrawn && !this.isResolved) this.renderAll();
    }

    onResize(cols: number, rows: number): void {
        this.clearFromFirstRow();
        this.maxVisible = this.windowSize();
        this.ensureVisible();
        this.renderAll();
        this.refit();
    }

    // ── Private helpers ──────────────────────────────────────────────

    /**
     * Build flattened display list with group headers inserted.
     */
    private buildDisplayList(): DisplayItem[] {
        const items: DisplayItem[] = [];
        let lastGroup: string | undefined;

        for (const opt of this.filteredOptions) {
            if (opt.group && opt.group !== lastGroup) {
                items.push({ type: 'group-header', groupName: opt.group });
                lastGroup = opt.group;
            }
            items.push({ type: 'option', option: opt });
        }
        return items;
    }

    /**
     * Get the total count of selectable items (non-disabled options).
     */
    private getSelectableCount(): number {
        return this.filteredOptions.filter(o => !o.disabled).length;
    }

    /**
     * Get an array of currently checked values (preserving original order).
     */
    private getCheckedValues(): string[] {
        const result: string[] = [];
        for (const opt of this.options) {
            if (this.checkedState.get(opt.value) === true) {
                result.push(opt.value);
            }
        }
        return result;
    }

    /**
     * How many selectable options the window shows: the page size, the terminal height and the list,
     * less the group headers and disabled rows that sit among them, so the control never outgrows the screen.
     */
    private windowSize(): number {
        const byRows = Math.max(1, this.host.getTerminalRows() - 4);
        const page = this.selectOptions?.pageSize;
        let size = page && page > 0 ? Math.min(Math.floor(page), byRows) : byRows;
        size = Math.min(this.getSelectableCount(), size);
        const groups = new Set(this.filteredOptions.filter((o) => o.group).map((o) => o.group)).size;
        const disabled = this.filteredOptions.filter((o) => o.disabled).length;
        while (size > 1 && size + Math.min(groups, size) + Math.min(disabled, size) > byRows) size--;
        return Math.max(0, size);
    }

    /** PageUp/PageDown: the window and the highlight move one page (at the end of the list the highlight goes to the end). */
    private page(direction: 1 | -1): void {
        const count = this.getSelectableCount();
        if (count === 0) return;
        const offset = Math.max(0, Math.min(this.scrollOffset + direction * this.maxVisible, count - this.maxVisible));
        const moved = offset - this.scrollOffset;
        this.scrollOffset = offset;
        this.selectedIndex = moved === 0
            ? (direction > 0 ? count - 1 : 0)
            : Math.max(0, Math.min(count - 1, this.selectedIndex + moved));
        this.ensureVisible();
        this.renderAll();
    }

    /** Scroll so the highlighted option is inside the window and the window stays inside the list. */
    private ensureVisible(): void {
        const count = this.getSelectableCount();
        if (this.selectedIndex < this.scrollOffset) {
            this.scrollOffset = this.selectedIndex;
        } else if (this.selectedIndex >= this.scrollOffset + this.maxVisible) {
            this.scrollOffset = this.selectedIndex - this.maxVisible + 1;
        }
        this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, count - this.maxVisible));
    }

    private jumpTo(index: number): void {
        if (this.getSelectableCount() === 0) return;
        this.selectedIndex = index;
        this.ensureVisible();
        this.renderAll();
    }

    /**
     * Move selection in the given direction (+1 or -1), skipping disabled options.
     * Wraps around at boundaries.
     */
    private moveSelection(direction: 1 | -1): void {
        const selectableCount = this.getSelectableCount();
        if (selectableCount === 0) return;

        let next = this.selectedIndex + direction;
        if (next < 0) next = selectableCount - 1;
        if (next >= selectableCount) next = 0;
        this.jumpTo(next);
    }

    private showError(message: string): void {
        this.errorText = message;
        this.renderAll();
    }

    /** Whether checking `extra` more options would go past `max`. */
    private exceedsMax(extra: number): boolean {
        const max = this.selectOptions?.max;
        return max !== undefined && this.getCheckedValues().length + extra > max;
    }

    /**
     * Toggle the checked state of the currently selected option.
     */
    private toggleCurrent(): void {
        const selectables = this.filteredOptions.filter(o => !o.disabled);
        if (selectables.length === 0 || this.selectedIndex >= selectables.length) return;

        const opt = selectables[this.selectedIndex];
        const current = this.checkedState.get(opt.value) === true;
        if (!current && this.exceedsMax(1)) {
            this.showError(`Select at most ${this.selectOptions!.max}`);
            return;
        }
        this.checkedState.set(opt.value, !current);
        this.changed();
    }

    /**
     * Toggle the visible, enabled options: if all are checked, uncheck them; otherwise check them.
     */
    private toggleAll(): void {
        const visible = this.filteredOptions.filter(o => !o.disabled);
        if (visible.length === 0) return;
        const allChecked = visible.every(o => this.checkedState.get(o.value) === true);
        const adding = allChecked ? 0 : visible.filter(o => this.checkedState.get(o.value) !== true).length;
        if (this.exceedsMax(adding)) {
            this.showError(`Select at most ${this.selectOptions!.max}`);
            return;
        }
        for (const opt of visible) {
            this.checkedState.set(opt.value, !allChecked);
        }
        this.changed();
    }

    /** Flip every visible, enabled option. */
    private invertVisible(): void {
        const visible = this.filteredOptions.filter(o => !o.disabled);
        if (visible.length === 0) return;
        const checked = visible.filter(o => this.checkedState.get(o.value) === true).length;
        if (this.exceedsMax(visible.length - checked - checked)) {
            this.showError(`Select at most ${this.selectOptions!.max}`);
            return;
        }
        for (const opt of visible) {
            this.checkedState.set(opt.value, this.checkedState.get(opt.value) !== true);
        }
        this.changed();
    }

    private changed(): void {
        if (this.selectOptions?.onChange) {
            this.selectOptions.onChange(this.getCheckedValues());
        }
        this.renderAll();
    }

    /** Enter: resolve with the checked values, unless fewer than `min` or more than `max` are checked. */
    private submit(): void {
        const checked = this.getCheckedValues();
        const { min, max } = this.selectOptions ?? {};
        if (min !== undefined && checked.length < min) {
            this.showError(`Select at least ${min}`);
            return;
        }
        if (max !== undefined && checked.length > max) {
            this.showError(`Select at most ${max}`);
            return;
        }
        const labels = checked.map(v => this.options.find(o => o.value === v)?.label ?? v);
        this.finish(checked, labels.length > 0 ? labels.join(', ') : 'none');
    }

    /**
     * Apply the current filter text to the options list.
     */
    private applyFilter(): void {
        if (this.filter.length === 0) {
            this.filteredOptions = [...this.options];
        } else {
            const lower = this.filter.toLowerCase();
            this.filteredOptions = this.options.filter(
                o => o.label.toLowerCase().includes(lower),
            );
        }
        this.selectedIndex = 0;
        this.scrollOffset = 0;
        this.maxVisible = this.windowSize();
    }

    /**
     * Clear the filter and restore full option list.
     */
    private clearFilter(): void {
        this.filter = '';
        this.applyFilter();
        this.renderAll();
    }

    /**
     * Clear all previously rendered lines and re-render everything.
     */
    private renderAll(): void {
        this.redrawn = true;
        this.clearExtraLines();
        this.renderPrompt();
        this.renderOptions();
        this.renderHelpBar();

        // Move cursor back up to prompt line
        if (this.rows > 0) {
            this.host.terminal.write(`\x1b[${this.rows}A`);
        }
    }

    /**
     * Render the prompt line.
     */
    private renderPrompt(): void {
        this.host.terminal.write('\x1b[2K\r'); // Clear current line
        const label = this.label(this.promptText);
        if (this.selectOptions?.searchable) {
            const shown = this.filter.length > 0
                ? `${label}  \x1b[2m/\x1b[0m ${this.filter}`
                : `${label} \x1b[2mType to filter...\x1b[0m`;
            this.host.terminal.write(this.question(shown));
        } else {
            this.host.terminal.write(this.question(label));
        }
    }

    /**
     * Render the visible slice of the option list.
     */
    private renderOptions(): void {
        const items = this.buildDisplayList();
        const selectables = this.filteredOptions.filter(o => !o.disabled);

        const visibleStart = this.scrollOffset;
        const visibleEnd = Math.min(
            selectables.length,
            this.scrollOffset + this.maxVisible,
        );

        if (this.filter.length > 0 && selectables.length === 0) {
            this.writeRow('\x1b[2m  No matches\x1b[0m');
            this.rows++;
        }

        // Render display items, tracking selectable index
        let selectableIdx = 0;
        for (const item of items) {
            if (item.type === 'group-header') {
                if (this.isGroupVisible(item.groupName!, items, visibleStart, visibleEnd)) {
                    this.writeRow(
                        `\x1b[35m\u2500\u2500 ${item.groupName} \u2500\u2500\x1b[0m`,
                    );
                    this.rows++;
                }
            } else {
                const opt = item.option!;
                if (opt.disabled) {
                    if (this.isDisabledOptionVisible(items, item, visibleStart, visibleEnd)) {
                        this.renderOptionLine(opt, false);
                        this.rows++;
                    }
                } else {
                    if (selectableIdx >= visibleStart && selectableIdx < visibleEnd) {
                        const isSelected = selectableIdx === this.selectedIndex;
                        this.renderOptionLine(opt, isSelected);
                        this.rows++;
                    }
                    selectableIdx++;
                }
            }
        }

        // How many are checked, and the window's place in a longer list
        const status = [`${this.getCheckedValues().length} selected`];
        if (selectables.length > this.maxVisible) {
            status.push(`${visibleStart + 1}\u2013${visibleEnd} of ${selectables.length}`);
        }
        this.writeRow(`\x1b[2m  ${status.join(' \u00B7 ')}\x1b[0m`);
        this.rows++;
    }

    /**
     * Check if a group header should be visible given the current visible range.
     */
    private isGroupVisible(
        groupName: string,
        items: DisplayItem[],
        visibleStart: number,
        visibleEnd: number,
    ): boolean {
        let selectableIdx = 0;
        for (const item of items) {
            if (item.type === 'option' && !item.option!.disabled) {
                if (
                    item.option!.group === groupName &&
                    selectableIdx >= visibleStart &&
                    selectableIdx < visibleEnd
                ) {
                    return true;
                }
                selectableIdx++;
            }
        }
        return false;
    }

    /**
     * Check if a disabled option should be visible (adjacent to visible selectables).
     */
    private isDisabledOptionVisible(
        items: DisplayItem[],
        disabledItem: DisplayItem,
        visibleStart: number,
        visibleEnd: number,
    ): boolean {
        const idx = items.indexOf(disabledItem);
        let selectableIdx = 0;

        for (let i = 0; i < items.length; i++) {
            if (items[i].type === 'option' && !items[i].option!.disabled) {
                if (i > idx) {
                    return selectableIdx >= visibleStart && selectableIdx < visibleEnd;
                }
                selectableIdx++;
            }
        }
        return selectableIdx > 0 && (selectableIdx - 1) >= visibleStart && (selectableIdx - 1) < visibleEnd;
    }

    /**
     * Render a single option line with checkbox indicator.
     */
    private renderOptionLine(opt: CliMultiSelectOption, isSelected: boolean): void {
        const isChecked = this.checkedState.get(opt.value) === true;
        const desc = opt.description
            ? ` \x1b[2;3m\u2014 ${opt.description}\x1b[0m`
            : '';

        // Checkbox indicator
        const checkbox = isChecked
            ? '\x1b[32m\u25C9\x1b[0m' // green ◉
            : '\x1b[2m\u25CB\x1b[0m';  // dim ○

        if (opt.disabled) {
            const disabledCheckbox = isChecked
                ? '\x1b[2m\u25C9\x1b[0m'
                : '\x1b[2m\u25CB\x1b[0m';
            this.writeRow(
                `    ${disabledCheckbox} \x1b[2m${opt.label}${desc} (disabled)\x1b[0m`,
            );
        } else if (isSelected) {
            this.writeRow(
                `  \x1b[36m\u276F\x1b[0m ${checkbox} \x1b[1m${this.highlightMatch(opt.label, '\x1b[1m')}\x1b[0m${desc}`,
            );
        } else {
            this.writeRow(
                `    ${checkbox} ${this.highlightMatch(opt.label, '')}${desc}`,
            );
        }
    }

    /**
     * Underline the matched filter text within the label; `resume` restores the row's style after it.
     */
    private highlightMatch(label: string, resume: string): string {
        if (!this.filter || this.filter.length === 0) return label;

        const lower = label.toLowerCase();
        const filterLower = this.filter.toLowerCase();
        // A case fold that changes the length would misplace the match
        if (lower.length !== label.length) return label;
        const idx = lower.indexOf(filterLower);
        if (idx < 0) return label;

        const before = label.substring(0, idx);
        const match = label.substring(idx, idx + this.filter.length);
        const after = label.substring(idx + this.filter.length);
        return `${before}\x1b[4m${match}\x1b[0m${resume}${after}`;
    }

    /**
     * Render the help bar at the bottom.
     */
    private renderHelpBar(): void {
        const all = this.selectOptions?.searchable ? 'ctrl+a all' : 'a all';
        const invert = this.selectOptions?.searchable ? 'tab invert' : 'i invert';
        let help: string[];

        if (this.selectOptions?.searchable) {
            if (this.filter.length > 0) {
                const matchCount = this.filteredOptions.filter(o => !o.disabled).length;
                const totalCount = this.options.filter(o => !o.disabled).length;
                help = [`${matchCount} of ${totalCount} matches`, 'space to toggle', all, invert, 'enter to submit', 'esc to clear filter'];
            } else {
                help = ['space to toggle', all, invert, 'type to filter', 'enter to submit', 'esc to cancel'];
            }
        } else {
            help = ['space to toggle', all, invert, 'enter to submit', 'esc to cancel'];
        }
        this.error(this.errorText);
        this.hint(help);
        this.writeFooterRows();
    }
}
