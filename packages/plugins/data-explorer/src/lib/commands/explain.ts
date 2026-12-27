import { explainQuery } from '../api';
import { formatPlan } from '../formatters/plan-formatter';
import { ConsoleHost, reportFailure, requireCapability } from './support';

/** `\explain [query]`: the plan of the text after it, or of the last query run in this session. */
export async function explainCommand(host: ConsoleHost, arg: string, command = '\\explain'): Promise<void> {
    if (!requireCapability(host, 'explain', command)) return;
    const writer = host.context.writer;
    const query = arg.trim() || host.lastQuery;
    if (!query) {
        writer.writeInfo(`No query to explain: run one first, or give it after ${command}.`);
        return;
    }
    const result = await host.call('Explaining...', ({ signal, requestId }) =>
        explainQuery(host.env(), { source: host.source.name, query, requestId }, signal),
    );
    if (!result) return;
    if (result.kind !== 'ok') {
        reportFailure(host, result, command);
        return;
    }
    writer.writeln('');
    for (const line of formatPlan(result.data)) writer.writeln(line);
}
