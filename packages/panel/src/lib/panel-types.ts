import type { ITheme } from '@xterm/xterm';
import type { CliModifierState } from '@qodalis/cli';
import {
    CliEngineSnapshot,
    CliLook,
    CliNotification,
    CliPanelConfig,
    CliPanelCustomColors,
    CliPanelHideAlignment,
    CliPanelPaneDirection,
    CliPanelPosition,
    CliPanelRect,
    CliPanelThemeChange,
    ICliCommandKey,
} from '@qodalis/cli-core';

/** One terminal inside a tab. */
export interface CliPanelPane {
    id: number;
    widthPercent: number;
    /** Share of the height in a stacked tab; absent (older callers) reads as 100. */
    heightPercent?: number;
    /** Snapshot to restore when the pane's engine starts (used by "Duplicate"). */
    snapshot?: CliEngineSnapshot;
}

/** One tab of the panel: a title and one or more panes, side by side or stacked. */
export interface CliPanelTab {
    id: number;
    title: string;
    isEditing: boolean;
    panes: CliPanelPane[];
    /** Side by side (`row`) or stacked (`column`). */
    direction: CliPanelPaneDirection;
}

export interface CliPanelTabDrag {
    tabId: number;
    /** The pointer moved past the 4 px threshold: this is a drag, not a click. */
    dragging: boolean;
    /** Index the tab takes in the new order. */
    dropIndex: number;
}

export interface CliPanelContextMenu {
    visible: boolean;
    x: number;
    y: number;
    tabId: number;
}

export interface CliPanelServiceDetail {
    /** Process id in the engine's process registry (`ps`), the handle of the stop button. */
    pid?: number;
    name: string;
    status: string;
    description?: string;
}

export interface CliPanelServerDetail {
    name: string;
    url: string;
    connected: boolean;
    apiVersion?: string;
    commandCount?: number;
}

export type CliPanelExecutionState = 'idle' | 'running';
export type CliPanelServerState = 'connected' | 'disconnected' | 'none';

/** Status derived from the engines of a single tab. */
export interface CliPanelTabStatus {
    executionState: CliPanelExecutionState;
    lastCommand: { name: string; success: boolean } | null;
    notification: CliNotification | null;
    /** A pane's last command failed and the user has not looked at the tab since. */
    failed: boolean;
}

/** Status derived from the first engine of the active tab. */
export interface CliPanelGlobalStatus {
    serviceCount: { running: number; total: number };
    serviceDetails: CliPanelServiceDetail[];
    serverState: CliPanelServerState;
    serverDetails: CliPanelServerDetail[];
    /** Milliseconds since the engine started, 0 when unknown. */
    uptime: number;
}

export const DEFAULT_TAB_STATUS: CliPanelTabStatus = Object.freeze({
    executionState: 'idle',
    lastCommand: null,
    notification: null,
    failed: false,
}) as CliPanelTabStatus;

export const DEFAULT_GLOBAL_STATUS: CliPanelGlobalStatus = Object.freeze({
    serviceCount: { running: 0, total: 0 },
    serviceDetails: [],
    serverState: 'none',
    serverDetails: [],
    uptime: 0,
}) as CliPanelGlobalStatus;

/**
 * Values a host may control from the outside. A defined value wins over the
 * panel's own state; `undefined` leaves the panel uncontrolled for that field.
 */
export interface CliPanelControlledState {
    collapsed?: boolean;
    hidden?: boolean;
    maximized?: boolean;
    activeTabId?: number;
    position?: CliPanelPosition;
    height?: number;
    width?: number;
}

/** Change notifications and structural events, mapped by each framework wrapper. */
export interface CliPanelCallbacks {
    onCollapsedChange?: (collapsed: boolean) => void;
    onHiddenChange?: (hidden: boolean) => void;
    onMaximizedChange?: (maximized: boolean) => void;
    onActiveTabIdChange?: (tabId: number) => void;
    onPositionChange?: (position: CliPanelPosition) => void;
    /** The user picked a theme in the panel's theme picker (not fired for the host's own `setTheme`). */
    onThemeChange?: (change: CliPanelThemeChange) => void;
    onHeightChange?: (height: number) => void;
    onWidthChange?: (width: number) => void;
    onClose?: () => void;
    onTabAdded?: (event: { tabId: number }) => void;
    onTabClosed?: (event: { tabId: number }) => void;
    onPaneSplit?: (event: { paneId: number; tabId: number }) => void;
    onPaneClosed?: (event: { paneId: number }) => void;
}

export interface CliPanelViewport {
    width: number;
    height: number;
}

export interface CliPanelControllerOptions {
    /** Panel configuration (initial state, chrome buttons, theme sync). */
    config?: CliPanelConfig;
    callbacks?: CliPanelCallbacks;
    controlled?: CliPanelControlledState;
    /** Viewport size used for maximize and resize clamping. Defaults to `window`. */
    viewport?: () => CliPanelViewport;
    /**
     * Restore and persist the position through localStorage.
     * @default true
     */
    persistPosition?: boolean;
    /**
     * Restore and persist the theme picked in the theme picker through localStorage.
     * @default true
     */
    persistTheme?: boolean;
    /**
     * Restore the tabs (renamed titles, order, the active tab, pane layout) after a reload, and keep them in
     * localStorage under `qodalis-cli-panel:tabs:<panelId>`. Running commands and the scrollback are not kept.
     * Two browser tabs of one app share that record: the last write wins. The option is read once, at mount.
     * @default false
     */
    persistTabs?: boolean;
    /**
     * Names the panel in storage keys, so several panels on one page keep their own tabs. Without it the first live
     * panel uses `default` and panels created while it is alive use `default-2`, `default-3`, … (in creation order, so
     * give a panel an id when the order can change between visits). Read once, at mount.
     */
    panelId?: string;
    /**
     * Keyboard shortcuts while focus is inside the panel: Alt+1…8 and Alt+9 (last) activate a tab, Alt+T new tab,
     * Alt+W close the active tab, Alt+Shift+T reopen the last closed one, Alt+Shift+←/→ move the active tab.
     * @default true
     */
    tabShortcuts?: boolean;
}

/**
 * Immutable view of the whole panel. A new object is produced on every
 * change, so views can compare by reference.
 */
export interface CliPanelSnapshot {
    // ── Chrome ──
    visible: boolean;
    /** True once the first tab has been created (content rendered). */
    initialized: boolean;
    collapsed: boolean;
    hidden: boolean;
    maximized: boolean;
    /** The position the panel was given (or the user picked); `'floating'` stays as is on a narrow viewport. */
    position: CliPanelPosition;
    /** Where the panel is laid out: `position`, but `'bottom'` for a floating panel on a viewport too narrow for it. */
    effectivePosition: CliPanelPosition;
    /** Place and size of the floating panel, inside the viewport (the viewport itself while maximized); set only while effectively floating. */
    floatingRect?: CliPanelRect;
    /** The floating panel is being dragged or resized. */
    floatingDragging: boolean;
    height: number;
    width: number;
    isHorizontal: boolean;
    /** Status text is shown in the header for top/bottom, compact dots otherwise. */
    showStatusIndicators: boolean;
    panelResizing: boolean;
    /** CSS custom properties of the theme, for the wrapper and the hide tab. */
    themeStyles: Record<string, string>;
    /** Whether the panel is light or dark. */
    scheme: 'light' | 'dark';
    /** Theme the host set for the terminals; undefined leaves them alone. */
    terminalTheme?: ITheme;
    /**
     * The theme picker's checked choice: `'auto'`, `'light'`, `'dark'`, `'custom'`
     * (the user's own colors) or a terminal theme's name (also one the user applied
     * with the `theme` command); empty for a host theme the picker does not list.
     */
    themeChoice: string;
    /** The colors of the Custom choice, shown in its color pickers. */
    customColors: CliPanelCustomColors;
    /**
     * Height of the on-screen keyboard over the page (0 when closed), from the
     * visual viewport: the panel moves above it.
     */
    keyboardInset: number;
    /** Height of the visible area (visual viewport), 0 when unknown; caps the panel's height. */
    visibleHeight: number;
    /**
     * The panel is narrower than `COMPACT_HEADER_BREAKPOINT` (measured on the
     * panel element, see `observePanelWidth`): the header shows collapse/expand
     * and a ⋮ menu with the other actions instead of the button row.
     */
    compactHeader: boolean;

    // ── Config ──
    closable: boolean;
    resizable: boolean;
    hideable: boolean;
    hideAlignment: CliPanelHideAlignment;
    syncTheme: boolean;
    themePicker: boolean;
    sendKeys: boolean;

    // ── Send key (phones) ──
    /** "Ctrl + key" of the Send key menu: the next letter typed gets Ctrl. */
    ctrlModifier: CliModifierState;
    /** The Send key menu is open. */
    sendKeyMenuOpen: boolean;
    /** Fixed position of the Send key menu, next to the button that opened it. */
    sendKeyMenuStyle: Record<string, string>;
    /** Keys of the full-screen command running in the active pane when the menu opened (an editor's Save, Exit). */
    commandKeys: readonly ICliCommandKey[];
    /** Name of that command, the heading of its keys. */
    commandName: string;

    // ── Tabs & panes ──
    tabs: readonly CliPanelTab[];
    activeTabId: number;
    activePaneId: number;
    paneResizing: boolean;
    /** Closed tabs that can be reopened (at most 10). */
    closedTabCount: number;
    /** The tab strip holds more tabs than it shows (set by the view, which measures it). */
    tabsOverflow: boolean;
    /** A tab is being dragged: `dragging` is set once the pointer moved past the threshold; `dropIndex` is where it lands. */
    tabDrag: CliPanelTabDrag | null;

    // ── Menus ──
    contextMenu: CliPanelContextMenu;
    positionDropdownOpen: boolean;
    /** Side and height of the position list, from the button that opened it. */
    positionDropdownStyle: Record<string, string>;
    /** The look the panel's themes follow (`'modern'` when not set). */
    look?: CliLook;
    /** The header's theme picker is open. */
    themeDropdownOpen: boolean;
    /** Side and `max-height` of the theme picker, from the room around its button. */
    themeDropdownStyle: Record<string, string>;
    /** The picker (header dropdown and ⋮ menu) lists the terminal themes under "More themes". */
    themeListOpen: boolean;
    servicesDropdownOpen: boolean;
    servicesDropdownStyle: Record<string, string>;
    serversDropdownOpen: boolean;
    serversDropdownStyle: Record<string, string>;
    /** The header's ⋮ menu (compact header) is open. */
    headerMenuOpen: boolean;
    /** Fixed position of the ⋮ menu, next to its button. */
    headerMenuStyle: Record<string, string>;
    /** The list of all tabs (the strip's `⌄` button) is open. */
    tabListOpen: boolean;
    /** Fixed position of the tab list, next to its button. */
    tabListStyle: Record<string, string>;

    // ── Status ──
    /** Status of the active tab. */
    status: CliPanelTabStatus;
    tabStatuses: Readonly<Record<number, CliPanelTabStatus>>;
    global: CliPanelGlobalStatus;
    formattedUptime: string;
}
