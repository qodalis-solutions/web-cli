import { CliServerColumn, CliServerColumnType, CliServerTone } from '@qodalis/cli-core';
import { formatAbsoluteTime, formatCellPlain, formatNumber, formatRelativeTime } from './format';
import { OutputStyle, codeText, escapeControl, hyperlink, iconGlyph, toneText } from './text';

/** What a typed cell needs besides its value. */
export interface CellOptions extends OutputStyle {
    /** The CLI's language (numbers, relative times) */
    locale: string;
    /** Datetimes as dates, not relative (`--absolute`) */
    absolute?: boolean;
    /** For relative times; default `Date.now()` */
    now?: number;
}

/** Right for number, bytes and duration unless the column says otherwise. */
export function columnAlign(column: Pick<CliServerColumn, 'type' | 'align'>): 'left' | 'right' {
    if (column.align === 'left' || column.align === 'right') return column.align;
    return column.type === 'number' || column.type === 'bytes' || column.type === 'duration' ? 'right' : 'left';
}

/**
 * A raw cell value as terminal text (escaped, colored by tone). A value of the
 * wrong JSON type is shown as text.
 */
export function renderCell(
    type: CliServerColumnType | string | undefined,
    value: unknown,
    options: CellOptions,
    tones?: Record<string, CliServerTone>,
): string {
    if (value === null || value === undefined) return '';
    switch (type) {
        case 'status': {
            if (typeof value !== 'string') break;
            const tone = tones && Object.prototype.hasOwnProperty.call(tones, value) ? tones[value] : undefined;
            const label = escapeControl(value);
            return tone ? `${toneText(iconGlyph('dot', options), tone)} ${label}` : label;
        }
        case 'number':
            if (typeof value !== 'number') break;
            return formatNumber(value, options.locale);
        case 'bytes':
        case 'duration':
            if (typeof value !== 'number') break;
            return formatCellPlain(type, value);
        case 'datetime':
            if (typeof value !== 'string') break;
            return escapeControl(
                options.absolute
                    ? formatAbsoluteTime(value, options.locale)
                    : formatRelativeTime(value, options.locale, options.now),
            );
        case 'bool':
            if (typeof value !== 'boolean') break;
            return value
                ? toneText(iconGlyph('check', options), 'success')
                : toneText(iconGlyph('cross', options), 'error');
        case 'link': {
            if (typeof value === 'string') return hyperlink(escapeControl(value), value);
            const link = value as { text?: unknown; url?: unknown };
            if (link && typeof link === 'object' && typeof link.url === 'string') {
                return hyperlink(escapeControl(link.text ?? link.url), link.url);
            }
            break;
        }
        case 'code':
            if (typeof value !== 'string') break;
            return codeText(escapeControl(value));
        case 'tags':
            if (!Array.isArray(value)) break;
            return value.map((tag) => toneText(`[${escapeControl(tag)}]`, 'accent')).join(' ');
        default:
            break;
    }
    return escapeControl(typeof value === 'string' ? value : String(value));
}
