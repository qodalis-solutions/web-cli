import {
    CliProcessCommand,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliProcessRegistry,
    writeExamples,
    writeUsage,
    writeWrapped,
    ICliProcessRegistry_TOKEN,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import { tr } from './process-format';

export class CliKillCommandProcessor implements ICliCommandProcessor {
    command = 'kill';

    version = LIBRARY_VERSION;
    description = 'Terminate a running process by PID or name';
    author = DefaultLibraryAuthor;
    valueRequired = true;
    metadata = { module: 'system', icon: '💀', sealed: true };

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        let registry: ICliProcessRegistry;
        try {
            registry = context.services.getRequired<ICliProcessRegistry>(
                ICliProcessRegistry_TOKEN,
            );
        } catch {
            await context.view.error('Process registry not available');
            return;
        }
        const target = command.positionals?.join(' ').trim();
        if (!target) {
            await context.view.error(tr(context, 'cli.kill.missing', 'kill: missing PID'), {
                hint: tr(context, 'cli.kill.pids_hint', 'ps shows the PIDs'),
            });
            context.process.exit(-1);
            return;
        }

        const processes = registry.list().filter((p) => p.status === 'running');
        let byPid = /^\d+$/.test(target);
        let matches = processes.filter((p) =>
            byPid ? p.pid === parseInt(target, 10) : p.name === target,
        );
        // A name made of digits: no process has that PID, so try it as a name
        if (byPid && matches.length === 0) {
            matches = processes.filter((p) => p.name === target);
            if (matches.length > 0) byPid = false;
        }

        if (matches.length > 1) {
            await context.view.error(
                tr(context, 'cli.kill.several', '{count} running processes are named "{name}": PIDs {pids}', {
                    count: matches.length,
                    name: target,
                    pids: matches.map((p) => p.pid).join(', '),
                }),
                { hint: tr(context, 'cli.kill.several_hint', 'kill <pid> stops one of them') },
            );
            context.process.exit(-1);
            return;
        }

        const found = matches[0];
        if (!found || !registry.kill(found.pid)) {
            await context.view.error(
                byPid
                    ? tr(context, 'cli.kill.no_pid', 'No running process with PID {pid}', { pid: target })
                    : tr(context, 'cli.kill.no_name', 'No running process named "{name}"', { name: target }),
                { hint: tr(context, 'cli.kill.ps_hint', 'ps shows what is running') },
            );
            context.process.exit(-1);
            return;
        }
        context.writer.writeSuccess(tr(context, 'cli.kill.killed', 'Killed {pid} ({name})', { pid: found.pid, name: found.name }));
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.kill.help.long_description', 'Stop a running process by its PID, as shown by ps, or by its name when only one running process has it. A command is cancelled, a background service is stopped. Only running processes can be killed; they show as killed with exit code -9 afterwards.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['kill <pid>', t.t('cli.kill.help.stop_process_pid', 'Stop the process with that PID')],
            ['kill <name>', t.t('cli.kill.help.usage_name', 'Stop the only running process with that name')],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['ps', t.t('cli.kill.help.find_pid', 'Find the PID')],
            ['kill 3', t.t('cli.kill.help.stop_process_3', 'Stop process 3')],
            ['kill ticker', t.t('cli.kill.help.example_name', 'Stop the service ticker')],
        ]);
    }
}
