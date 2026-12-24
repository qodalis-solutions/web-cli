import * as fs from 'fs';
import * as path from 'path';
import { QdError } from '../../errors';
import type { ScaffoldResult } from '../index';
import type { ServerAnswers } from '../names';
import { agentsMd, dotnetReadme, pythonReadme, rootReadme } from './docs';
import { dotnetFiles } from './dotnet';
import { nodeFiles } from './node';
import { pythonFiles } from './python';
import { serverVars } from './vars';

/** The program name used in the generated READMEs (`qd publish`). */
const PROG = 'qd';

/**
 * Writes a server plugin in `<cwd>/qodalis-server-plugin-<name>`: the Node.js package at the project root (it is what
 * `qd publish` publishes and the Plugin store lists), the Python and .NET packages in `python/` and `dotnet/` when selected.
 */
export function scaffoldServerPlugin(answers: ServerAnswers, cwd: string): ScaffoldResult {
    const v = serverVars(answers);
    const dir = path.join(cwd, `qodalis-server-plugin-${v.name}`);
    if (fs.existsSync(dir)) {
        throw new QdError('EEXIST', `directory already exists: ${dir}`, { hint: 'Pick another name, or remove the folder' });
    }

    const files: string[] = [];
    const write = (relative: string, content: string) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, 'utf-8');
        files.push(relative.split(path.sep).join('/'));
    };

    for (const [relative, content] of Object.entries({ ...nodeFiles(v), 'README.md': rootReadme(v, PROG), 'AGENTS.md': agentsMd(v, PROG) })) write(relative, content);
    if (v.hasPython) {
        for (const [relative, content] of Object.entries({ ...pythonFiles(v), 'README.md': pythonReadme(v, PROG) })) write(`python/${relative}`, content);
    }
    if (v.hasDotnet) {
        for (const [relative, content] of Object.entries({ ...dotnetFiles(v), 'README.md': dotnetReadme(v, PROG) })) write(`dotnet/${relative}`, content);
    }
    return { dir, files, updated: [] };
}
