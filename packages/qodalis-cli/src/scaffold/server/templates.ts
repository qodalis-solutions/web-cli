import type { ServerTemplate } from '../names';
import { cacheStoreDotnetFiles } from './cache-store/dotnet';
import { cacheStoreNodeFiles } from './cache-store/node';
import { cacheStorePythonFiles } from './cache-store/python';
import { dotnetFiles } from './dotnet';
import { agentsMd, dotnetReadme, pythonReadme, rootReadme } from './docs';
import { nodeFiles } from './node';
import { pythonFiles } from './python';
import type { ServerVars } from './vars';

/**
 * What a server plugin template generates: the files of each platform, README and AGENTS.md included (paths relative to the project root for
 * `node`, to `python/` and `dotnet/` for the others). A new template (a config store, an event transport) is one more entry here and one more
 * value of `ServerTemplate` in `../names.ts`: `--template` takes it with no new option.
 */
export interface ServerTemplateDef {
    id: ServerTemplate;
    /** The interactive menu. */
    label: string;
    description: string;
    /** The icon a new plugin of this template gets when none is given. */
    icon: string;
    /** The description a new plugin of this template gets when none is given. */
    defaultDescription(name: string): string;
    node(v: ServerVars, prog: string): Record<string, string>;
    python(v: ServerVars, prog: string): Record<string, string>;
    dotnet(v: ServerVars, prog: string): Record<string, string>;
}

export const SERVER_TEMPLATE_DEFS: Record<ServerTemplate, ServerTemplateDef> = {
    command: {
        id: 'command',
        label: 'Command',
        description: 'A command (with a sub-command and typed output) that runs on the server and in the web terminal',
        icon: '🧩',
        defaultDescription: (name) => `Server plugin for ${name}`,
        node: (v, prog) => ({ ...nodeFiles(v), 'README.md': rootReadme(v, prog), 'AGENTS.md': agentsMd(v, prog) }),
        python: (v, prog) => ({ ...pythonFiles(v), 'README.md': pythonReadme(v, prog) }),
        dotnet: (v, prog) => ({ ...dotnetFiles(v), 'README.md': dotnetReadme(v, prog) }),
    },
    'cache-store': {
        id: 'cache-store',
        label: 'Cache store',
        description: "The server's cache store: an in-memory store behind the real contract, with the places to talk to your backend marked",
        icon: '🗄️',
        defaultDescription: (name) => `Cache store for ${name}`,
        node: cacheStoreNodeFiles,
        python: cacheStorePythonFiles,
        dotnet: cacheStoreDotnetFiles,
    },
};
