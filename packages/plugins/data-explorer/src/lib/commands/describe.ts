import { CliForegroundColor } from '@qodalis/cli-core';
import { describeObject } from '../api';
import { ConsoleHost, nameOf, reportFailure, requireCapability, termsOf } from './support';
import { sanitizeLine } from '../sanitize';

/** `\describe <object>`: fields, then indexes, references and properties, each only when not empty. */
export async function describeCommand(host: ConsoleHost, arg: string, command = '\\describe'): Promise<void> {
    if (!requireCapability(host, 'describe', command)) return;
    const name = nameOf(arg);
    const terms = termsOf(host.source);
    const writer = host.context.writer;
    if (!name) {
        writer.writeError(`Usage: ${command} <${terms.object}>`);
        return;
    }

    const result = await host.call(`Describing ${name}...`, ({ signal }) =>
        describeObject(host.env(), host.source.name, name, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    const d = result.data;
    const title = d.object
        ? `${sanitizeLine(d.object.name)} (${sanitizeLine(d.object.subtype ?? d.object.type)})`
        : sanitizeLine(name);
    const heading = (text: string): void => {
        writer.writeln('');
        writer.writeln(writer.wrapInColor(text, CliForegroundColor.Cyan));
    };

    heading(`${title}:`);
    const fields = d.fields ?? [];
    if (fields.length > 0) {
        writer.writeln('');
        writer.writeTable(
            [terms.field, 'type', 'key', 'nullable', 'default', 'masked'],
            fields.map((f) => [
                sanitizeLine(f.name),
                sanitizeLine(f.type),
                f.key
                    ? sanitizeLine(f.references ? `${f.key} -> ${f.references.object}.${f.references.field}` : f.key)
                    : '',
                f.nullable === undefined ? '' : f.nullable ? 'yes' : 'no',
                f.default !== undefined && f.default !== null ? sanitizeLine(f.default) : '',
                f.masked ? 'masked' : '',
            ]),
        );
    }
    const indexes = d.indexes ?? [];
    if (indexes.length > 0) {
        heading('Indexes:');
        writer.writeTable(
            ['name', terms.fields, 'unique', 'primary', 'type'],
            indexes.map((i) => [
                sanitizeLine(i.name),
                sanitizeLine((i.fields ?? []).join(', ')),
                i.unique ? 'yes' : '',
                i.primary ? 'yes' : '',
                sanitizeLine(i.type ?? ''),
            ]),
        );
    }
    const references = d.references ?? [];
    if (references.length > 0) {
        heading('References:');
        writer.writeTable(
            ['name', terms.fields, 'refers to'],
            references.map((r) => [
                sanitizeLine(r.name ?? ''),
                sanitizeLine((r.fields ?? []).join(', ')),
                sanitizeLine(`${r.object} (${(r.referencedFields ?? []).join(', ')})`),
            ]),
        );
    }
    const properties = d.properties ?? [];
    if (properties.length > 0) {
        heading('Properties:');
        for (const p of properties) {
            writer.writeln(`  ${writer.wrapInColor(sanitizeLine(p.name), CliForegroundColor.Yellow)}: ${sanitizeLine(p.value)}`);
        }
    }
    if (fields.length === 0 && indexes.length === 0 && references.length === 0 && properties.length === 0) {
        writer.writeInfo('The server sent no details for this object.');
    }
}
