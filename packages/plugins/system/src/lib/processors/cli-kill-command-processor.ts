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
            await context.view.error('kill: missing PID', {
                hint: 'ps shows the PIDs',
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
                `${matches.length} running processes are named "${target}": PIDs ${matches.map((p) => p.pid).join(', ')}`,
                { hint: 'kill <pid> stops one of them' },
            );
            context.process.exit(-1);
            return;
        }

        const found = matches[0];
        if (!found || !registry.kill(found.pid)) {
            await context.view.error(
                byPid
                    ? `No running process with PID ${target}`
                    : `No running process named "${target}"`,
                { hint: 'ps shows what is running' },
            );
            context.process.exit(-1);
            return;
        }
        context.writer.writeSuccess(`Killed ${found.pid} (${found.name})`);
    }

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.kill.help.stop_running_process_pid', 'Stop a running process by its PID, as shown by ps, or by its name when only one running process has it. A command is cancelled, a background service is stopped. Only running processes can be killed; they show as killed with exit code -9 afterwards.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['kill <pid>', t.t('cli.kill.help.stop_process_pid', 'Stop the process with that PID')],
            ['kill <name>', 'Stop the only running process with that name'],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['ps', t.t('cli.kill.help.find_pid', 'Find the PID')],
            ['kill 3', t.t('cli.kill.help.stop_process_3', 'Stop process 3')],
            ['kill ticker', 'Stop the service ticker'],
        ]);
    }
}
