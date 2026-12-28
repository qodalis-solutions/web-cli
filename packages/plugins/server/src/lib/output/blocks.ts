import {
    CliForegroundColor,
    CliIcon,
    CliServerOutput,
    CliServerTone,
    CliServerTreeNode,
    ICliTranslationService,
    formatJson,
} from '@qodalis/cli-core';
import { CellOptions, renderCell } from './cells';
import { formatCellPlain } from './format';
import { numberLabel, renderTable } from './table';
import {
    bold,
    codeText,
    dim,
    displayWidth,
    escapeControl,
    hyperlink,
    iconGlyph,
    pad,
    renderRich,
    toneText,
} from './text';

/** Everything a block needs to render. */
export interface BlockRenderEnv {
    cell: CellOptions;
    /** Terminal width */
    cols: number;
    t: ICliTranslationService;
    /** The command line that produced the output (next-page hints) */
    rawCommand?: string;
    /**
     * Commands offered by number in this response (actions, row commands);
     * renderers append. Undefined when nobody can type a number (not
     * interactive): actions then show their commands.
     */
    numbered?: string[];
    /** Syntax highlighting of code blocks by language, when available */
    highlight?: (lines: string[], language: string) => string[] | null;
    /** Spinner frame of running progress blocks */
    frame?: number;
}

type Block<T extends CliServerOutput['type']> = Extract<CliServerOutput, { type: T }>;

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPINNER_ASCII = ['|', '/', '-', '\\'];

/** Split rendered text into lines. */
function lines(text: string): string[] {
    return text.split('\n');
}

/** The writer's icons for v1 text styles (`writeSuccess` ...), with the ASCII fallback. */
const TEXT_STYLES: Record<string, [string, string, CliServerTone]> = {
    success: [CliIcon.CheckIcon, 'check', 'success'],
    error: [CliIcon.CrossIcon, 'cross', 'error'],
    info: [CliIcon.InfoIcon, 'info', 'info'],
    warning: [CliIcon.WarningIcon, 'warn', 'warning'],
};

function textBlock(block: Block<'text'>, env: BlockRenderEnv): string[] {
    const body = renderRich(block.spans, block.value, env.cell);
    const styled = block.style ? TEXT_STYLES[block.style] : undefined;
    if (!styled) return lines(body);
    const [glyph, name, tone] = styled;
    const icon = env.cell.ascii ? iconGlyph(name, env.cell) : glyph;
    // Spans keep their own colors; plain text takes the style's
    return lines(block.spans?.length ? `${toneText(icon, tone)} ${body}` : toneText(`${icon} ${body}`, tone));
}

function keyValueBlock(block: Block<'key-value'>, env: BlockRenderEnv): string[] {
    const entries = Array.isArray(block.entries) ? block.entries : [];
    const keys = entries.map((e) => escapeControl(e?.key));
    const width = Math.max(0, ...keys.map((k) => displayWidth(k)));
    return entries.map((entry, i) => {
        const value = entry?.type
            ? renderCell(entry.type, entry.value, env.cell, entry.tones)
            : escapeControl(typeof entry?.value === 'string' ? entry.value : formatCellPlain('text', entry?.value));
        return `  ${CliForegroundColor.Yellow}${pad(keys[i], width)}${CliForegroundColor.Reset} : ${value}`;
    });
}

function headingBlock(block: Block<'heading'>, env: BlockRenderEnv): string[] {
    const icon = iconGlyph(block.icon, env.cell);
    const text = `${icon ? `${icon} ` : ''}${escapeControl(block.text)}`;
    return block.level === 2 ? [bold(text)] : [bold(toneText(text, 'accent'))];
}

function panelBlock(block: Block<'panel'>, env: BlockRenderEnv): string[] {
    const bar = (s: string) => toneText(s, block.tone ?? 'muted');
    const inner = { ...env, cols: Math.max(20, env.cols - 2) };
    const body = (Array.isArray(block.blocks) ? block.blocks : []).flatMap((b) =>
        // A panel inside a panel is not allowed: its blocks are shown instead
        b?.type === 'panel' ? (b.blocks ?? []).flatMap((x) => renderBlock(x, inner)) : renderBlock(b, inner),
    );
    const title = block.title ? ` ${bold(escapeControl(block.title))}` : '';
    return [bar('┌─') + title, ...body.map((l) => `${bar('│')} ${l}`), bar('└─')];
}

function badgesBlock(block: Block<'badges'>, env: BlockRenderEnv): string[] {
    const items = Array.isArray(block.items) ? block.items : [];
    return [
        items
            .map((item) => {
                const icon = iconGlyph(item?.icon, env.cell);
                return toneText(`[${icon ? `${icon} ` : ''}${escapeControl(item?.label)}]`, item?.tone ?? 'accent');
            })
            .join(' '),
    ];
}

function treeBlock(block: Block<'tree'>, env: BlockRenderEnv): string[] {
    const ascii = env.cell.ascii;
    const [branch, last, pipe, space] = ascii ? ['|-- ', '`-- ', '|   ', '    '] : ['├── ', '└── ', '│   ', '    '];
    const out: string[] = [];
    const walk = (nodes: CliServerTreeNode[], prefix: string, root: boolean) => {
        nodes.forEach((node, i) => {
            const isLast = i === nodes.length - 1;
            const icon = iconGlyph(node?.icon, env.cell);
            const label = `${icon ? `${icon} ` : ''}${renderRich(node?.spans, node?.label, env.cell)}`;
            out.push(root ? label : `${prefix}${dim(isLast ? last : branch)}${label}`);
            const children = Array.isArray(node?.children) ? node.children : [];
            if (children.length) walk(children, root ? '' : prefix + dim(isLast ? space : pipe), false);
        });
    };
    walk(Array.isArray(block.nodes) ? block.nodes : [], '', true);
    return out;
}

/** A progress block: a bar, a spinner, or its final line once `done`. */
export function progressLines(block: Block<'progress'>, env: BlockRenderEnv): string[] {
    const label = escapeControl(block.label ?? '');
    if (block.done) {
        if (!label) return [];
        return block.tone === 'error'
            ? [toneText(`${iconGlyph('cross', env.cell)} ${label}`, 'error')]
            : [toneText(`${iconGlyph('check', env.cell)} ${label}`, block.tone ?? 'success')];
    }
    if (typeof block.value === 'number' && typeof block.total === 'number' && block.total > 0) {
        const ratio = Math.max(0, Math.min(1, block.value / block.total));
        const width = Math.max(10, Math.min(30, env.cols - displayWidth(label) - 20));
        const filled = Math.round(ratio * width);
        const [full, empty] = env.cell.ascii ? ['#', '.'] : ['█', '░'];
        const bar = toneText(full.repeat(filled), block.tone ?? 'info') + dim(empty.repeat(width - filled));
        return [`${label ? `${label} ` : ''}${bar} ${Math.floor(ratio * 100)}% ${dim(`(${block.value}/${block.total})`)}`];
    }
    const frames = env.cell.ascii ? SPINNER_ASCII : SPINNER;
    const frame = frames[(env.frame ?? 0) % frames.length];
    const count = typeof block.value === 'number' ? ` ${dim(String(block.value))}` : '';
    return [`${toneText(frame, block.tone ?? 'info')} ${label}${count}`];
}

function codeBlock(block: Block<'code'>, env: BlockRenderEnv): string[] {
    const source = lines(escapeControl(block.value)).map((l) => l.replace(/\t/g, '    '));
    const highlighted = block.language && env.highlight ? env.highlight(source, String(block.language)) : null;
    const body = (highlighted ?? source).map((l) => `${dim('│')} ${l}`);
    return block.title ? [bold(escapeControl(block.title)), ...body] : body;
}

function diffBlock(block: Block<'diff'>, _env: BlockRenderEnv): string[] {
    const body = lines(escapeControl(block.value)).map((line) => {
        if (line.startsWith('+++') || line.startsWith('---')) return bold(line);
        if (line.startsWith('+')) return toneText(line, 'success');
        if (line.startsWith('-')) return toneText(line, 'error');
        if (line.startsWith('@@')) return toneText(line, 'info');
        return line;
    });
    return block.title ? [bold(escapeControl(block.title)), ...body] : body;
}

function chartBlock(block: Block<'chart'>, env: BlockRenderEnv): string[] {
    const unit = escapeControl(block.unit ?? '');
    const title = block.title ? escapeControl(block.title) : '';
    const fmt = (n: number) => `${String(n)}${unit}`;
    if (block.kind === 'bar') {
        const items = (Array.isArray(block.items) ? block.items : []).filter((i) => i && typeof i.value === 'number');
        const labels = items.map((i) => escapeControl(i.label));
        const labelWidth = Math.max(0, ...labels.map((l) => displayWidth(l)));
        const valueWidth = Math.max(0, ...items.map((i) => fmt(i.value).length));
        const max = Math.max(0, ...items.map((i) => i.value));
        const width = Math.max(5, Math.min(40, env.cols - labelWidth - valueWidth - 6));
        const full = env.cell.ascii ? '#' : '█';
        const out = title ? [bold(title)] : [];
        items.forEach((item, i) => {
            const len = max > 0 ? Math.max(item.value > 0 ? 1 : 0, Math.round((item.value / max) * width)) : 0;
            out.push(`${pad(labels[i], labelWidth)}  ${toneText(full.repeat(len), item.tone ?? 'info')}${' '.repeat(width - len)}  ${pad(fmt(item.value), valueWidth, 'right')}`);
        });
        return out;
    }
    const values = (Array.isArray(block.values) ? block.values : []).filter((v) => typeof v === 'number');
    if (!values.length) return title ? [bold(title)] : [];
    const ticks = env.cell.ascii ? ['_', '.', '-', '~', '=', '^', '*', '#'] : ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const line = values
        .map((v) => ticks[max === min ? Math.floor(ticks.length / 2) : Math.round(((v - min) / (max - min)) * (ticks.length - 1))])
        .join('');
    const range = dim(`${fmt(min)} – ${fmt(max)} · ${env.t.t('cli.server.output.last', 'last')} ${fmt(values[values.length - 1])}`);
    return [`${title ? `${bold(title)} ` : ''}${toneText(line, 'info')} ${range}`];
}

function calloutBlock(block: Block<'callout'>, env: BlockRenderEnv): string[] {
    const tones: Record<string, [CliServerTone, string]> = {
        tip: ['info', 'star'],
        info: ['info', 'info'],
        warning: ['warning', 'warn'],
        danger: ['error', 'cross'],
        success: ['success', 'check'],
    };
    const [tone, icon] = tones[block.tone] ?? ['info', 'info'];
    const bar = toneText('▌', tone);
    const body = lines(renderRich(block.spans, block.value, env.cell));
    const head = block.title ? [`${bar} ${toneText(`${iconGlyph(icon, env.cell)} ${bold(escapeControl(block.title))}`, tone)}`] : [];
    const first = block.title ? '' : `${toneText(iconGlyph(icon, env.cell), tone)} `;
    return [...head, ...body.map((l, i) => `${bar} ${i === 0 ? first : ''}${l}`)];
}

function linkBlock(block: Block<'link'>, _env: BlockRenderEnv): string[] {
    const url = String(block.url ?? '');
    if (!block.text) return [hyperlink(`\x1b[4m${escapeControl(url)}\x1b[24m`, url)];
    return [`${hyperlink(`\x1b[4m${escapeControl(block.text)}\x1b[24m`, url)} ${dim(escapeControl(url))}`];
}

/** `1 Restart · 2 Logs`: the numbers run the commands right after the command ends. */
function actionsBlock(block: Block<'actions'>, env: BlockRenderEnv): string[] {
    const items = (Array.isArray(block.items) ? block.items : []).filter((i) => i && typeof i.command === 'string' && i.command);
    if (!items.length) return [];
    const numbered = env.numbered;
    if (!numbered) {
        return items.map((item) => `  • ${toneText(escapeControl(item.label || item.command), item.tone)}: ${codeText(escapeControl(item.command))}`);
    }
    const parts = items.map((item) => {
        numbered.push(item.command);
        const label = toneText(escapeControl(item.label || item.command), item.tone);
        return `${numberLabel(String(numbered.length))} ${label}`;
    });
    return [parts.join(dim(' · '))];
}

/** Any block as terminal lines (escaped, themed). Unknown types show their `value` when it is text. */
export function renderBlock(block: CliServerOutput, env: BlockRenderEnv): string[] {
    if (!block || typeof block !== 'object') return [];
    switch (block.type) {
        case 'text':
            return textBlock(block, env);
        case 'table':
            return renderTable(block, { cell: env.cell, cols: env.cols, t: env.t, rawCommand: env.rawCommand, numbered: env.numbered });
        case 'list': {
            const items = Array.isArray(block.items) ? block.items : [];
            return items.map((item, i) => `  ${block.ordered ? `${i + 1}.` : '•'} ${escapeControl(item)}`);
        }
        case 'json':
            // JSON.stringify writes control characters as \u escapes: nothing to escape
            return formatJson(block.value).split(/\r?\n/);
        case 'key-value':
            return keyValueBlock(block, env);
        case 'heading':
            return headingBlock(block, env);
        case 'panel':
            return panelBlock(block, env);
        case 'badges':
            return badgesBlock(block, env);
        case 'tree':
            return treeBlock(block, env);
        case 'progress':
            return progressLines(block, env);
        case 'code':
            return codeBlock(block, env);
        case 'diff':
            return diffBlock(block, env);
        case 'chart':
            return chartBlock(block, env);
        case 'callout':
            return calloutBlock(block, env);
        case 'link':
            return linkBlock(block, env);
        case 'actions':
            return actionsBlock(block, env);
        default: {
            const value = (block as { value?: unknown }).value;
            return typeof value === 'string' ? lines(escapeControl(value)) : [];
        }
    }
}
