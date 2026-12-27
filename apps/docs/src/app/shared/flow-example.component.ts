import { Component, Input } from '@angular/core';
import { FLOWS_EXAMPLES } from '../data/flows-examples.generated';

/**
 * Shows a canonical example (docs/superpowers/specs/flows-examples, read at build time) or a part of it:
 * `step` is the id of one step, `part="trigger"` the header and trigger. Never pass YAML of your own.
 */
@Component({
    standalone: false,
    selector: 'docs-flow-example',
    template: `<div class="code-block">
    <span class="code-label">{{ label }}</span>
    <pre ngNonBindable><code>{{ text }}</code></pre>
</div>`,
})
export class FlowExampleComponent {
    @Input({ required: true }) file = '';
    @Input() step?: string;
    @Input() part?: 'trigger';

    get label(): string {
        const name = this.step ? `${this.file} (step ${this.step})` : this.part ? `${this.file} (trigger)` : this.file;
        return `yaml ${name}`;
    }

    get text(): string {
        const whole = FLOWS_EXAMPLES[this.file];
        if (whole === undefined) throw new Error(`no flows example ${this.file}`);
        const lines = whole.replace(/\n$/, '').split('\n');
        if (this.part === 'trigger') {
            const end = lines.findIndex((l) => /^steps:/.test(l));
            return lines.slice(0, end < 0 ? lines.length : end).join('\n');
        }
        if (this.step) {
            const from = lines.findIndex((l) => new RegExp(`^  - id: ${this.step}\\s*$`).test(l));
            if (from < 0) throw new Error(`no step ${this.step} in ${this.file}`);
            let to = from + 1;
            while (to < lines.length && !/^ {2}- /.test(lines[to]) && !/^\S/.test(lines[to])) to++;
            return lines.slice(from, to).join('\n').replace(/\s+$/, '');
        }
        return lines.join('\n');
    }
}
