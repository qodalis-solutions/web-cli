import type {
    CliCommandDescription,
    ICliCommandProcessorRegistry,
    ICliTranslationService,
} from '@qodalis/cli-core';
import type { OverlayItem } from './list-overlay';

/** Newest first, no duplicates, empty entries dropped. */
export function historyItems(history: string[]): OverlayItem[] {
    const seen = new Set<string>();
    const items: OverlayItem[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
        const entry = history[i];
        if (entry.trim() && !seen.has(entry)) {
            seen.add(entry);
            items.push({ id: entry, label: entry });
        }
    }
    return items;
}

/**
 * Every command and sub-command that is not hidden, as `name` / `parent child`, with its translated description;
 * each command is followed by its sub-commands. The registry describes lazy stubs from their manifests: nothing is loaded.
 */
export function commandItems(
    registry: ICliCommandProcessorRegistry,
    translator: ICliTranslationService,
    hidden: { server: string; command: string }[] = [],
): OverlayItem[] {
    const items: OverlayItem[] = [];
    const add = (list: CliCommandDescription[]) => {
        for (const c of list) {
            const label = c.path.join(' ');
            items.push({ id: label, label, description: c.description });
            add(c.commands);
        }
    };
    add(registry.describe?.({ translator }) ?? []);
    // A server command whose name a local command has: it runs as `server:command`
    for (const h of hidden) {
        const label = `${h.server}:${h.command}`;
        items.push({ id: label, label, description: h.server });
    }
    return items;
}
