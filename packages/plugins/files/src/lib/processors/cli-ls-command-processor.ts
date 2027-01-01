import {
    CliForegroundColor,
    CliProcessCommand,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    CliViewCell,
    ICliExecutionContext,
} from '@qodalis/cli-core';
import {
    IFileSystemService,
    IFileSystemService_TOKEN,
    IFileNode,
} from '../interfaces';
import { LIBRARY_VERSION } from '../version';
import { splitArgs } from '../utils/split-args';

export class CliLsCommandProcessor implements ICliCommandProcessor {
    command = 'ls';
    description = 'List directory contents';
    author = DefaultLibraryAuthor;
    version = LIBRARY_VERSION;
    acceptsRawInput = true;
    metadata = { icon: '📋', module: 'files' };

    parameters = [
        {
            name: 'all',
            aliases: ['a'],
            description: 'Show hidden files (starting with .)',
            required: false,
            type: 'boolean' as const,
        },
        {
            name: 'long',
            aliases: ['l'],
            description: 'Use long listing format',
            required: false,
            type: 'boolean' as const,
        },
        {
            name: 'human-readable',
            aliases: ['h'],
            description: 'With -l, print sizes like 1.5K and 2M',
            required: false,
            type: 'boolean' as const,
        },
    ];

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const fs = context.services.getRequired<IFileSystemService>(
            IFileSystemService_TOKEN,
        );
        const paths = splitArgs(command.value || '');
        const showAll = command.args['all'] || command.args['a'];
        const longFormat = command.args['long'] || command.args['l'];
        this.humanReadable = !!(command.args['human-readable'] || command.args['h']);
        const targets = paths.length > 0 ? paths : [fs.getCurrentDirectory()];
        // Down a pipe or into `$(...)`: one name per line, as a shell's ls (`-l`: one line per entry, for scripts)
        const piped: string[] = [];

        for (const [index, targetPath] of targets.entries()) {
            try {
                const node = fs.getNode(targetPath);
                const entries =
                    node && node.type !== 'directory'
                        ? [{ ...node, name: targetPath }]
                        : fs.listDirectory(targetPath);
                const filtered = showAll
                    ? entries
                    : entries.filter((e) => !e.name.startsWith('.'));

                if (targets.length > 1) {
                    if (index > 0) context.writer.writeln();
                    context.writer.writeln(`${targetPath}:`);
                    // The long listing went down a pipe as the lines written, headers and blank lines between listings included
                    if (longFormat) {
                        if (index > 0) piped.push('');
                        piped.push(`${targetPath}:`);
                    }
                }

                if (filtered.length === 0) {
                    continue;
                }

                filtered.sort((a, b) => {
                    if (a.type !== b.type) {
                        return a.type === 'directory' ? -1 : 1;
                    }
                    return a.name.localeCompare(b.name);
                });

                if (longFormat) {
                    await this.writeLongFormat(filtered, context);
                    piped.push(...filtered.map((e) => this.longLine(e)));
                } else {
                    this.writeShortFormat(filtered, context);
                    piped.push(...filtered.map((e) => e.name));
                }
            } catch (e: any) {
                context.writer.writeError(e.message);
            }
        }

        if (piped.length > 0) {
            context.process.output(piped.join('\n'));
        }
    }

    writeDescription(context: ICliExecutionContext): void {
        context.writer.writeln(this.description!);
        context.writer.writeln();
        context.writer.writeln('Usage: ls [path...] [-a|--all] [-l|--long] [-h|--human-readable]');
    }

    /** The line of an entry in the long listing as a pipe gets it (one line per entry, no header). */
    private longLine(entry: IFileNode): string {
        const typeChar = entry.type === 'directory' ? 'd' : '-';
        const perms =
            entry.permissions ||
            (entry.type === 'directory' ? 'rwxr-xr-x' : 'rw-r--r--');
        const owner = entry.ownership?.uid || '-';
        const group = entry.ownership?.gid || '-';
        const size =
            entry.type !== 'file'
                ? '-'
                : this.humanReadable
                  ? this.formatSize(entry.size)
                  : entry.size.toString();
        const dateStr = new Date(entry.modifiedAt).toLocaleDateString('en-US', {
            month: 'short',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
        return `${typeChar}${perms}  ${owner.padEnd(8)} ${group.padEnd(8)} ${size.padStart(6)}  ${dateStr}  ${entry.name}`;
    }

    private async writeLongFormat(
        entries: IFileNode[],
        context: ICliExecutionContext,
    ): Promise<void> {
        await context.view.table(
            [
                'Mode',
                { header: 'Owner', optional: true },
                { header: 'Group', optional: true },
                { header: 'Size', align: 'right' },
                { header: 'Modified', optional: true },
                'Name',
            ],
            entries.map((entry): CliViewCell[] => {
                const typeChar = entry.type === 'directory' ? 'd' : '-';
                const perms =
                    entry.permissions ||
                    (entry.type === 'directory' ? 'rwxr-xr-x' : 'rw-r--r--');
                const size =
                    entry.type !== 'file'
                        ? '-'
                        : this.humanReadable
                          ? this.formatSize(entry.size)
                          : entry.size.toString();
                const dateStr = new Date(entry.modifiedAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                });
                return [
                    `${typeChar}${perms}`,
                    entry.ownership?.uid || '-',
                    entry.ownership?.gid || '-',
                    size,
                    dateStr,
                    entry.type === 'directory' ? { text: entry.name, style: 'accent' } : entry.name,
                ];
            }),
        );
    }

    private humanReadable = false;

    private formatSize(bytes: number): string {
        const units = ['K', 'M', 'G', 'T'];
        let size = bytes;
        let unit = '';
        for (const next of units) {
            if (size < 1024) break;
            size /= 1024;
            unit = next;
        }
        return unit ? `${size < 10 ? size.toFixed(1) : Math.round(size)}${unit}` : String(bytes);
    }

    private writeShortFormat(
        entries: IFileNode[],
        context: ICliExecutionContext,
    ): void {
        const { writer } = context;
        const names = entries.map((e) =>
            e.type === 'directory'
                ? writer.wrapInColor(e.name, CliForegroundColor.Cyan)
                : e.name,
        );
        writer.writeln(names.join('  '));
    }
}
