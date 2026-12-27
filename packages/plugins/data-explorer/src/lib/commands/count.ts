import { countObject } from '../api';
import { ConsoleHost, countNoun, formatCount, nameOf, reportFailure, requireCapability, termsOf } from './support';

/** `\count <object>`: "1,204 rows" (the kind's noun), "about" when the server estimated. */
export async function countCommand(host: ConsoleHost, arg: string, command = '\\count'): Promise<void> {
    if (!requireCapability(host, 'count', command)) return;
    const terms = termsOf(host.source);
    const writer = host.context.writer;
    const name = nameOf(arg);
    if (!name) {
        writer.writeError(`Usage: ${command} <${terms.object}>`);
        return;
    }
    const result = await host.call(`Counting ${name}...`, ({ signal }) =>
        countObject(host.env(), host.source.name, name, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    const { count, estimated } = result.data;
    const noun = count === 1 ? countNoun(terms).replace(/s$/, '') : countNoun(terms);
    writer.writeln(`${estimated ? 'about ' : ''}${formatCount(count)} ${noun}`);
}
