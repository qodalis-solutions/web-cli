import { CliPanelPosition, CliPanelRect } from '../models';

const STORAGE_KEY = 'cli-panel-position';
const FLOATING_RECT_KEY = 'cli-panel-floating-rect';
const POSITION_CYCLE: CliPanelPosition[] = ['bottom', 'right', 'top', 'left', 'floating'];

/**
 * Load the user's saved panel position from localStorage.
 * Returns null if no preference is saved or localStorage is unavailable.
 */
export function loadPanelPosition(): CliPanelPosition | null {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored && POSITION_CYCLE.includes(stored as CliPanelPosition)) {
            return stored as CliPanelPosition;
        }
    } catch {
        // localStorage unavailable (SSR, security restrictions)
    }
    return null;
}

/**
 * Save the user's panel position preference to localStorage.
 */
export function savePanelPosition(position: CliPanelPosition): void {
    try {
        localStorage.setItem(STORAGE_KEY, position);
    } catch {
        // localStorage unavailable
    }
}

/**
 * Get the next position in the cycle: bottom -> right -> top -> left -> floating -> bottom
 */
export function nextPanelPosition(current: CliPanelPosition): CliPanelPosition {
    const index = POSITION_CYCLE.indexOf(current);
    if (index === -1) {
        return POSITION_CYCLE[0];
    }
    return POSITION_CYCLE[(index + 1) % POSITION_CYCLE.length];
}

/**
 * Load the floating panel's saved rectangle. Returns null when nothing is
 * saved, the data is corrupt (not JSON, not four finite numbers) or
 * localStorage is unavailable. The caller clamps it to the viewport.
 */
export function loadPanelFloatingRect(): CliPanelRect | null {
    try {
        const raw = localStorage.getItem(FLOATING_RECT_KEY);
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<Record<keyof CliPanelRect, unknown>> | null;
        if (!value || typeof value !== 'object') return null;
        const { left, top, width, height } = value;
        if (![left, top, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
        return { left: left as number, top: top as number, width: width as number, height: height as number };
    } catch {
        return null;
    }
}

/** Save the floating panel's rectangle to localStorage. */
export function savePanelFloatingRect(rect: CliPanelRect): void {
    try {
        localStorage.setItem(
            FLOATING_RECT_KEY,
            JSON.stringify({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }),
        );
    } catch {
        // localStorage unavailable
    }
}
