/** Entry of the lazy view chunk: pure functions, data in, lines out. Reached only through `import()`. */
import type { ViewEnv } from './view-style';
import { renderTable } from './view-table';
import { renderError, renderHint, renderKeyValue, renderList, renderSection, renderTree } from './view-blocks';

export { renderBadge, cellText, strong, muted, accent } from './view-style';
export type { ViewEnv } from './view-style';
export { taskList } from './view-tasks';
export { renderTable } from './view-table';
export { renderKeyValue, renderTree, renderList, renderSection, renderError, renderHint } from './view-blocks';

/** The one entry of the eager stub: `args` are the arguments of the `context.view` method called. */
export function render(kind: string, a: any[], env: ViewEnv): string[] {
    switch (kind) {
        case 'table':
            return renderTable(a[0], a[1], a[2], env);
        case 'keyValue':
            return renderKeyValue(a[0], a[1], env);
        case 'tree':
            return renderTree(a[0], a[1], env);
        case 'list':
            return renderList(a[0], a[1], env);
        case 'section':
            return renderSection(a[0], env);
        case 'error':
            return renderError(a[0], a[1], env);
        default:
            return renderHint(a[0], env);
    }
}
