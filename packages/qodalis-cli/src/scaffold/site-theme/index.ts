import * as fs from 'fs';
import * as path from 'path';
import { QdError } from '../../errors';
import type { ScaffoldResult } from '../index';
import type { SiteThemeAnswers } from '../names';
import { placeholderCover } from './cover';
import { siteThemeFiles } from './templates';

/** Writes a site theme into `<cwd>/qodalis-site-theme-<name>`: a theme folder that passes `site-engine theme check` with no errors and no warnings. */
export function scaffoldSiteTheme(answers: SiteThemeAnswers, cwd: string): ScaffoldResult {
    const dir = path.join(cwd, `qodalis-site-theme-${answers.name}`);
    if (fs.existsSync(dir)) {
        throw new QdError('EEXIST', `directory already exists: ${dir}`, { hint: 'Pick another name, or remove the folder' });
    }
    const files: string[] = [];
    const write = (relative: string, content: string | Buffer) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        files.push(relative);
    };
    for (const [relative, content] of Object.entries(siteThemeFiles(answers))) write(relative, content);
    write('screenshots/cover.png', placeholderCover('#ffffff', '#1f6f4a'));
    return { dir, files, updated: [] };
}
