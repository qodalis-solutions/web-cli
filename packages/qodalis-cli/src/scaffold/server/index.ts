import * as fs from 'fs';
import * as path from 'path';
import { QdError } from '../../errors';
import type { ScaffoldResult } from '../index';
import type { ServerAnswers } from '../names';
import { SERVER_TEMPLATE_DEFS } from './templates';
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

    const template = SERVER_TEMPLATE_DEFS[v.template];
    for (const [relative, content] of Object.entries(template.node(v, PROG))) write(relative, content);
    if (v.hasPython) {
        for (const [relative, content] of Object.entries(template.python(v, PROG))) write(`python/${relative}`, content);
    }
    if (v.hasDotnet) {
        for (const [relative, content] of Object.entries(template.dotnet(v, PROG))) write(`dotnet/${relative}`, content);
    }
    return { dir, files, updated: [] };
}
