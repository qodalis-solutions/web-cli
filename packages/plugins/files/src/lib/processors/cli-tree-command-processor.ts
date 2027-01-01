import { readableChildren } from '../utils/readable-children';
import {
    CliForegroundColor,
    CliProcessCommand,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    CliViewTreeNode,
    ICliExecutionContext,
    writeExamples,
    writeUsage,
    writeWrapped,
} from '@qodalis/cli-core';
import {
    IFileSystemService,
    IFileSystemService_TOKEN,
    IFileNode,
} from '../interfaces';
import { LIBRARY_VERSION } from '../version';
import { splitArgs } from '../utils/split-args';

export class CliTreeCommandProcessor implements ICliCommandProcessor {
    command = 'tree';
    description = 'Display directory tree structure';
    author = DefaultLibraryAuthor;
    version = LIBRARY_VERSION;
    acceptsRawInput = true;
    metadata = { icon: '🌳', module: 'files' };

    parameters = [
        {
            name: 'depth',
            aliases: ['L'],
            description: 'Max display depth of the directory tree',
            required: false,
            type: 'number' as const,
        },
    ];

    writeDescription(context: ICliExecutionContext): void {
        const t = context.translator;
        writeWrapped(
            context,
            t.t('cli.tree.help.draw_directory_everything_below', 'Draw a directory and everything below it as a tree, directories first, followed by a count of directories and files. Defaults to the current directory.'),
        );
        context.writer.writeln();
        writeUsage(context, [
            ['tree [dir]', t.t('cli.tree.help.show_whole_tree', 'Show the whole tree')],
            ['tree -L <n> [dir]', t.t('cli.tree.help.only_levels_deep', 'Only <n> levels deep')],
        ]);
        context.writer.writeln();
        writeExamples(context, [
            ['tree', t.t('cli.tree.help.tree_current_directory', 'Tree of the current directory')],
            ['tree ~/docs', t.t('cli.tree.help.tree_docs', 'Tree of ~/docs')],
            ['tree -L 2', t.t('cli.tree.help.top_two_levels_only', 'Top two levels only')],
        ]);
    }

    async processCommand(
        command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        const fs = context.services.getRequired<IFileSystemService>(
            IFileSystemService_TOKEN,
        );
        const targetPath =
            splitArgs(command.value || '').join(' ') || fs.getCurrentDirectory();
        const maxDepth = command.args['depth']
            ? parseInt(command.args['depth'])
            : command.args['L']
              ? parseInt(command.args['L'])
              : Infinity;

        try {
            const node = fs.getNode(targetPath);
            if (!node) {
                context.writer.writeError(
                    `tree: ${targetPath}: No such file or directory`,
                );
                return;
            }
            if (node.type !== 'directory') {
                context.writer.writeError(
                    `tree: ${targetPath}: Not a directory`,
                );
                return;
            }

            const resolvedPath = fs.resolvePath(targetPath);
            const counts = { dirs: 0, files: 0 };
            this.fs = fs;
            const children = this.buildTree(node, 0, maxDepth, counts, resolvedPath);
            await context.view.tree([{ label: { text: resolvedPath, style: 'accent' }, children }]);

            context.writer.writeln();
            context.writer.writeln(
                `${counts.dirs} directories, ${counts.files} files`,
            );
        } catch (e: any) {
            context.writer.writeError(e.message);
        }
    }

    /** File system of the running command (listing goes through access checks) */
    private fs?: IFileSystemService;

    private buildTree(
        node: IFileNode,
        depth: number,
        maxDepth: number,
        counts: { dirs: number; files: number },
        path = '/',
    ): CliViewTreeNode[] {
        if (depth >= maxDepth) {
            return [];
        }
        const visible = this.fs ? readableChildren(this.fs, path) : node.children;
        if (!visible) {
            return [];
        }

        const children = [...visible].sort((a, b) => {
            if (a.type !== b.type) {
                return a.type === 'directory' ? -1 : 1;
            }
            return a.name.localeCompare(b.name);
        });

        return children.map((child): CliViewTreeNode => {
            if (child.type !== 'directory') {
                counts.files++;
                return { label: child.name };
            }
            counts.dirs++;
            return {
                label: { text: child.name, style: 'accent' },
                children: this.buildTree(
                    child,
                    depth + 1,
                    maxDepth,
                    counts,
                    path === '/' ? `/${child.name}` : `${path}/${child.name}`,
                ),
            };
        });
    }
}
