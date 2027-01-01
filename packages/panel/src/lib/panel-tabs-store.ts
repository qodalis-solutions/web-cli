import type { CliPanelPaneDirection } from '@qodalis/cli-core';

/** What is kept of one tab: its own title (only a renamed one), its pane layout and direction. */
export interface StoredPanelTab {
    title?: string;
    direction: CliPanelPaneDirection;
    panes: { w: number; h: number }[];
}

/** The tabs of a panel as written to `localStorage` when the panel's `persistTabs` is on. */
export interface StoredPanelTabs {
    version: 1;
    /** Index of the active tab. */
    active: number;
    tabs: StoredPanelTab[];
}

export const PANEL_TABS_STORAGE_VERSION = 1;
export const MAX_STORED_TABS = 20;
export const MAX_STORED_TITLE = 80;
export const MAX_STORED_PANES = 8;
/** Stored text beyond this is not read at all. */
const MAX_STORED_LENGTH = 32768;

export function panelTabsStorageKey(panelId?: string): string {
    return `qodalis-cli-panel:tabs:${panelId || 'default'}`;
}

function isSize(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100;
}

/** The stored tabs when `value` is a valid current-version record; null otherwise. */
export function validateStoredTabs(value: unknown): StoredPanelTabs | null {
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    if (record['version'] !== PANEL_TABS_STORAGE_VERSION) return null;
    const tabs = record['tabs'];
    if (!Array.isArray(tabs) || tabs.length === 0 || tabs.length > MAX_STORED_TABS) return null;
    // An active index that points nowhere is recoverable: the first tab is active
    const stored = record['active'];
    const active = typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 && stored < tabs.length ? stored : 0;
    const result: StoredPanelTab[] = [];
    for (const item of tabs) {
        if (!item || typeof item !== 'object') return null;
        const tab = item as Record<string, unknown>;
        const title = tab['title'];
        if (title !== undefined && (typeof title !== 'string' || title.length === 0 || title.length > MAX_STORED_TITLE)) return null;
        const direction = tab['direction'];
        if (direction !== 'row' && direction !== 'column') return null;
        const panes = tab['panes'];
        if (!Array.isArray(panes) || panes.length === 0 || panes.length > MAX_STORED_PANES) return null;
        const sizes: { w: number; h: number }[] = [];
        for (const pane of panes) {
            const p = pane as Record<string, unknown> | null;
            if (!p || typeof p !== 'object' || !isSize(p['w']) || !isSize(p['h'])) return null;
            sizes.push({ w: p['w'], h: p['h'] });
        }
        result.push({ ...(title === undefined ? {} : { title }), direction, panes: sizes });
    }
    return { version: PANEL_TABS_STORAGE_VERSION, active, tabs: result };
}

/**
 * Read the stored tabs. Anything that does not validate (corrupt text, another version, too many or too large
 * entries) is removed and ignored; storage that throws is ignored.
 */
export function loadStoredTabs(key: string): StoredPanelTabs | null {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null) return null;
        let parsed: StoredPanelTabs | null = null;
        if (raw.length <= MAX_STORED_LENGTH) {
            try {
                parsed = validateStoredTabs(JSON.parse(raw));
            } catch {
                parsed = null;
            }
        }
        if (!parsed) removeStoredTabs(key);
        return parsed;
    } catch {
        return null;
    }
}

export function saveStoredTabs(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // private mode or quota
    }
}

export function removeStoredTabs(key: string): void {
    try {
        localStorage.removeItem(key);
    } catch {
        // storage unavailable
    }
}
