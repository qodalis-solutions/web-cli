import {
    CliLook,
    CliPanelConfig,
    CliPanelCustomColors,
    CliPanelPaneDirection,
    CliPanelPosition,
    CliPanelState,
    CliPanelThemeInput,
    CliResolvedPanelTheme,
    BuiltInThemeNames,
    readLookCache,
    readThemeCache,
    resolveLook,
    themeForName,
    colorSchemeOf,
    writeThemeCache,
    getBuiltInThemes,
    ICliPanelRef,
    PANEL_CUSTOM_THEME,
    PANEL_THEME_MODES,
    customPanelTheme,
    derivePanelThemeStyles,
    isPanelThemeChoice,
    normalizeHexColor,
    normalizePanelCustomColors,
    prefersDarkScheme,
    resolvePanelTheme,
    loadPanelCustomColors,
    loadPanelFloatingRect,
    loadPanelPosition,
    loadPanelTheme,
    savePanelCustomColors,
    savePanelFloatingRect,
    savePanelPosition,
    savePanelTheme,
} from '@qodalis/cli-core';
import type { ITheme } from '@xterm/xterm';
import { panelThemeSource } from './panel-theme-source';
import {
    CLI_TERMINAL_READY_EVENT,
    CLI_TERMINAL_THEME_EVENT,
    CLI_TERMINAL_THEME_RESET_EVENT,
    CliEngine,
    CliSendKey,
    CliStickyModifier,
    applyStickyCtrlToKeyboard,
    sendTerminalKey,
} from '@qodalis/cli';
import {
    DEFAULT_PANEL_HEIGHT,
    DEFAULT_PANEL_WIDTH,
    distributePaneSizes,
    paneSize,
    paneSizeKey,
    rotatePaneSizes,
    dropdownAnchorStyle,
    formatUptime,
    headerMenuAnchorStyle,
    isCompactHeaderWidth,
    isHorizontalPosition,
    clampFloatingRect,
    defaultFloatingRect,
    isFloatingAllowed,
    movedFloatingRect,
    resizedFloatingRect,
    PanelRect,
    normalizePaneSizes,
    resizePaneWidths,
    resizedPanelSize,
    themeDropdownAnchorStyle,
} from './panel-geometry';
import { CliPanelStatusTracker, interruptCommand, killProcess } from './panel-status';
import {
    MAX_STORED_PANES,
    StoredPanelTab,
    StoredPanelTabs,
    loadStoredTabs,
    panelTabsStorageKey,
    removeStoredTabs,
    saveStoredTabs,
} from './panel-tabs-store';
import {
    CliPanelCallbacks,
    CliPanelControlledState,
    CliPanelControllerOptions,
    CliPanelGlobalStatus,
    CliPanelPane,
    CliPanelSnapshot,
    CliPanelTab,
    CliPanelTabDrag,
    CliPanelTabStatus,
    CliPanelViewport,
    DEFAULT_GLOBAL_STATUS,
    DEFAULT_TAB_STATUS,
} from './panel-types';

interface InternalState {
    collapsed: boolean;
    hidden: boolean;
    maximized: boolean;
    activeTabId: number;
    position: CliPanelPosition;
    height: number;
    width: number;
    /** The rectangle the user gave the floating panel (dragged, resized or saved); unset: the default one. */
    floatingRect?: PanelRect;
}

interface FloatingDrag {
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    startRect: PanelRect;
}

interface PanelResizeDrag {
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
}

interface TabDrag {
    tabId: number;
    startIndex: number;
    startX: number;
    startY: number;
    rects: () => ReadonlyArray<{ left: number; right: number }>;
    dragging: boolean;
}

/** What is needed to bring a closed tab back. */
interface ClosedTab {
    title: string;
    direction: CliPanelPaneDirection;
    panes: { widthPercent: number; heightPercent: number }[];
    index: number;
    /** The title was the generated `Terminal <id>`: a reopened tab gets one for its new id. */
    defaultTitle: boolean;
}

interface PaneResizeDrag {
    tabId: number;
    dividerIndex: number;
    direction: CliPanelPaneDirection;
    startX: number;
    startY: number;
    startSizes: number[];
    containerWidth: number;
    containerHeight: number;
    /** A `clientY` was given: without it a column drag has no delta. */
    hasY: boolean;
}

const PANE_RESIZING_BODY_CLASS = 'cli-pane-resizing';
const PANE_RESIZING_COLUMN_BODY_CLASS = 'cli-pane-resizing-column';
const FLOATING_DRAGGING_BODY_CLASS = 'cli-panel-floating-dragging';

const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

const HEADER_MENU_SELECTOR = '.cli-panel-header-menu';
const THEME_DROPDOWN_SELECTOR = '.cli-panel-theme-dropdown';
const SEND_KEY_MENU_SELECTOR = '.cli-panel-send-key-menu';
const TAB_LIST_SELECTOR = '.cli-panel-tabs-menu';
const TAB_DRAG_THRESHOLD = 4;
const MAX_CLOSED_TABS = 10;
const TABS_PERSIST_DELAY = 300;
const HEADER_MENU_ITEM_SELECTOR = '[role^="menuitem"]:not(:disabled), input[type="color"]';

/** The root element as an event target (view roots are elements; test doubles may not be). */
function asEventTarget(node: ParentNode | null): EventTarget | null {
    return node && typeof (node as Partial<EventTarget>).addEventListener === 'function' ? (node as unknown as EventTarget) : null;
}

/**
 * Whether an element between `target` and `root` can still scroll in the
 * wheel's direction (the tab strip, menus); the page must not take that wheel.
 */
function canScrollWithin(target: EventTarget | null, root: Node, dx: number, dy: number): boolean {
    for (let el = target as HTMLElement | null; el && el !== root; el = el.parentElement) {
        if (!(el instanceof HTMLElement)) continue;
        const style = getComputedStyle(el);
        const scrollsY = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
        const scrollsX = /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
        if (dy !== 0 && scrollsY) {
            if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight) return true;
        }
        if (dx !== 0 && scrollsX) {
            if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth) return true;
        }
    }
    return false;
}

/** Whether a theme input follows the system's color scheme. */
function followsSystem(input: CliPanelThemeInput | undefined): boolean {
    return input === 'auto' || (typeof input === 'object' && input !== null && input.base === 'auto');
}

function themeKey(input: CliPanelThemeInput | undefined): string {
    return input === undefined ? '' : JSON.stringify(input);
}

function sameTerminalTheme(a: ITheme | undefined, b: ITheme | undefined): boolean {
    return !!a && !!b && a.background === b.background && a.foreground === b.foreground && a.cursor === b.cursor;
}

/**
 * Whether the colors of the built-in terminal theme `name` are not loaded yet (`default` and `light` always are, but
 * not under the legacy look: its palettes are in the chunk, so every input but a custom object that brings its own
 * `terminal` colors waits for it).
 */
function needsBuiltInThemes(name: unknown, look: CliLook): boolean {
    if (panelThemeSource.isLoaded()) return false;
    if (look === 'legacy' && (name === undefined || typeof name === 'string')) return true;
    return typeof name === 'string' && name !== 'default' && name !== 'light' && BuiltInThemeNames.includes(name);
}

/** The theme picker's choice for a theme input; empty for a custom theme it does not list. */
function themeChoiceOf(input: CliPanelThemeInput | undefined): string {
    if (input === undefined) return 'dark';
    return typeof input === 'string' ? input : '';
}

/** The theme picker's choice for a terminal theme: a built-in one's name, or Custom for the user's own colors. */
function terminalThemeChoice(theme: ITheme, look: CliLook): string {
    const themes: Record<string, ITheme> = getBuiltInThemes();
    // Under the legacy look `default` and `light` are the 3.6 palettes, which are not offered under their own names there
    const name = Object.keys(themes)
        .filter((key) => look !== 'legacy' || (key !== 'legacy' && key !== 'legacyLight'))
        .find((key) => sameTerminalTheme(themeForName(key, look, themes), theme));
    return name === 'default' ? 'dark' : (name ?? PANEL_CUSTOM_THEME);
}

/** Smaller gaps are browser toolbars sliding, not a keyboard. */
const MIN_KEYBOARD_INSET = 80;

/** Keyboard inset and visible height from the visual viewport. */
function visualViewportFields(): { keyboardInset: number; visibleHeight: number } {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return { keyboardInset: 0, visibleHeight: 0 };
    const inset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    return { keyboardInset: inset >= MIN_KEYBOARD_INSET ? inset : 0, visibleHeight: Math.round(vv.height) };
}

function defaultViewport(): CliPanelViewport {
    if (typeof window === 'undefined') return { width: 0, height: 0 };
    return { width: window.innerWidth, height: window.innerHeight };
}

/**
 * Framework-agnostic state and behaviour of the collapsible CLI panel:
 * tabs and panes, chrome (collapse, hide, maximize, position, size),
 * menus, drag resizing, theme sync and the status bar.
 *
 * Views subscribe with {@link subscribe} and render {@link getSnapshot};
 * every change produces a new immutable snapshot. Hosts may control any of
 * the bindable values through {@link setControlled}; the matching
 * `onXChange` callback is invoked whenever the panel wants to change it.
 */
export class CliPanelController implements ICliPanelRef<CliEngine> {
    callbacks: CliPanelCallbacks;

    private snapshot: CliPanelSnapshot;
    private internal: InternalState;
    private controlled: CliPanelControlledState;
    private readonly listeners = new Set<() => void>();
    private readonly engines = new Map<number, CliEngine>();
    private readonly tracker: CliPanelStatusTracker;
    private readonly viewport: () => CliPanelViewport;
    private readonly persistPosition: boolean;
    private readonly persistTheme: boolean;
    private readonly persistTabs: boolean;
    private readonly tabShortcuts: boolean;
    private readonly panelId?: string;
    /** The storage key; settled (and the stored tabs read) the first time the panel is mounted, opened or given a tab. */
    private tabsKey: string;
    private storageResolved = false;
    private slot?: string;
    private slotClaimed = false;
    private destroyed = false;
    /** The only tab, when the panel made it on opening and nothing has touched it since. */
    private freshTabId?: number;
    /** Tabs that have run a command since the panel mounted. */
    private readonly ranCommand = new Set<number>();
    /** Tabs read from storage, waiting for the panel to open (which creates them). */
    private restorable: StoredPanelTabs | null = null;
    private tabsTimer?: ReturnType<typeof setTimeout>;
    private lastWrittenTabs?: string;
    private closedTabs: ClosedTab[] = [];
    private tabDrag?: TabDrag;
    private tabListAnchor: HTMLElement | null = null;
    /** The user has chosen custom colors before (now or on an earlier visit). */
    private customColorsSaved = false;
    /** Engines whose terminal exists but that have not finished starting (boot, first-run wizards). */
    private readonly startingEngines = new Set<CliEngine>();

    private nextTabId = 1;
    private nextPaneId = 1;
    private preHideCollapsed = true;
    private previousHeight = DEFAULT_PANEL_HEIGHT;
    private previousWidth = DEFAULT_PANEL_WIDTH;

    private panelDrag?: PanelResizeDrag;
    private floatingDrag?: FloatingDrag;
    private floatingSize?: { width?: number; height?: number };
    private maximizedFloating = false;
    private windowWatched = false;
    private paneDrag?: PaneResizeDrag;
    private documentListenersAttached = false;
    private rootElement: ParentNode | null = null;
    private themeObserver?: MutationObserver;
    /** `config.theme` as the host last gave it. */
    private hostTheme?: CliPanelThemeInput;

    /** The look the panel's engines resolve (the user's stored one wins over `config.look`); `default` and `light` mean the 3.6 palettes under `'legacy'`. */
    private readonly look: CliLook;
    /**
     * The theme in effect: the host's, or the one picked in the theme picker.
     * Undefined leaves the terminals' own theme alone.
     */
    private themeInput?: CliPanelThemeInput;
    /** The theme in effect is the picker's Custom choice (`themeInput` is built from the user's colors). */
    private customPicked = false;
    /** Custom terminal colors the user set with the `theme` command; the Custom choice keeps the ones it has no picker for. */
    private customTerminal?: ITheme;

    /** The look's own terminal theme for the Custom choice's other colors (`default` or `light`, the 3.6 ones under the legacy look). */
    private lookTerminal(colors: CliPanelCustomColors): ITheme {
        return themeForName(colorSchemeOf(colors.background) === 'light' ? 'light' : 'default', this.look, getBuiltInThemes())!;
    }
    /** A pick is being applied to the terminals; their theme is read when it is done. */
    private pickingTheme = false;
    /** "Ctrl + key" of the Send key menu. */
    private readonly ctrl = new CliStickyModifier((state) => this.commit({ ctrlModifier: state }));
    private stopStickyCtrl?: () => void;
    /** The button that opened the Send key menu; focus returns to it on Escape. */
    private sendKeyMenuAnchor: HTMLElement | null = null;
    private resolvedTheme: CliResolvedPanelTheme;
    private schemeQuery?: MediaQueryList;
    private visualViewport?: VisualViewport;
    private widthObserver?: ResizeObserver;
    private observedPanel: Element | null = null;
    /** The ⋮ button that opened the header menu; focus returns to it on Escape. */
    private headerMenuAnchor: HTMLElement | null = null;
    /** The button that opened the theme picker; focus returns to it on Escape and after a pick. */
    private themeDropdownAnchor: HTMLElement | null = null;

    constructor(options: CliPanelControllerOptions = {}) {
        const config = options.config ?? {};
        this.callbacks = options.callbacks ?? {};
        this.controlled = options.controlled ?? {};
        this.viewport = options.viewport ?? defaultViewport;
        this.persistPosition = options.persistPosition ?? true;
        this.persistTheme = options.persistTheme ?? true;
        this.persistTabs = options.persistTabs ?? false;
        this.tabShortcuts = options.tabShortcuts ?? true;
        this.panelId = options.panelId;
        this.tabsKey = panelTabsStorageKey(options.panelId);
        // A named panel owns its key from the start; without a name the key waits for the panel's first use
        if (this.panelId !== undefined) this.ensureStorage();
        this.floatingSize = config.floating;
        this.hostTheme = config.theme;
        this.look = resolveLook(config.look, readLookCache());
        // The theme picked on an earlier visit wins over the host's default
        const picked = this.persistTheme && (config.themePicker ?? true) ? loadPanelTheme() : null;
        this.themeInput = picked ?? config.theme;
        this.resolvedTheme = this.resolveTheme(this.themeInput);
        // The Custom choice starts from the look it replaces
        const savedColors = this.persistTheme ? loadPanelCustomColors() : null;
        this.customColorsSaved = savedColors !== null;
        const customColors = normalizePanelCustomColors(savedColors, this.resolvedColors());
        if (picked === PANEL_CUSTOM_THEME) {
            this.customPicked = true;
            this.themeInput = customPanelTheme(customColors, this.lookTerminal(customColors));
            this.resolvedTheme = this.resolveTheme(this.themeInput);
        }
        this.watchSystemScheme();
        this.watchVisualViewport();
        this.watchWindow();
        // A built-in theme named by the host or picked earlier: the palette stands in until its colors arrive
        const named = typeof this.themeInput === 'string' ? this.themeInput : typeof this.themeInput === 'object' ? this.themeInput.terminal : undefined;
        if (needsBuiltInThemes(named, this.look) || (this.customPicked && this.look === 'legacy' && !panelThemeSource.isLoaded())) {
            const request = this.themeRequest;
            panelThemeSource.load().then(
                () => {
                    if (request !== this.themeRequest) return;
                    // Custom colors started from the modern palette's other colors while the chunk was loading
                    if (this.customPicked && !this.customTerminal && this.look === 'legacy') {
                        this.themeInput = customPanelTheme(customColors, this.lookTerminal(customColors));
                    }
                    this.applyTheme();
                },
                (e) => console.warn(`Could not load the "${named}" theme:`, e),
            );
        }

        this.internal = {
            collapsed: config.isCollapsed ?? true,
            hidden: config.isHidden ?? false,
            maximized: false,
            activeTabId: 0,
            position: (this.persistPosition ? loadPanelPosition() : null) ?? config.position ?? 'bottom',
            height: DEFAULT_PANEL_HEIGHT,
            width: DEFAULT_PANEL_WIDTH,
            floatingRect: (this.persistPosition ? loadPanelFloatingRect() : null) ?? undefined,
        };
        this.preHideCollapsed = this.internal.collapsed;

        this.tracker = new CliPanelStatusTracker({
            onTabStatus: (tabId, status) => this.setTabStatus(tabId, status),
            onGlobalStatus: (status) => this.commit({ global: status }),
        });

        this.snapshot = this.derive({
            visible: true,
            initialized: false,
            collapsed: this.internal.collapsed,
            hidden: this.internal.hidden,
            maximized: false,
            position: this.internal.position,
            effectivePosition: this.internal.position,
            floatingDragging: false,
            height: this.internal.height,
            width: this.internal.width,
            isHorizontal: false,
            showStatusIndicators: true,
            panelResizing: false,
            // Without a theme the stylesheet's colors (and its overrides) apply
            themeStyles: this.themeInput === undefined ? {} : this.resolvedTheme.styles,
            scheme: this.resolvedTheme.scheme,
            terminalTheme: this.themeInput === undefined ? undefined : this.resolvedTheme.terminal,
            themeChoice: this.ownThemeChoice,
            look: this.look,
            customColors,
            ...visualViewportFields(),
            compactHeader: false,
            ...this.configFields(config),
            tabs: [],
            activeTabId: 0,
            activePaneId: 0,
            paneResizing: false,
            closedTabCount: 0,
            tabsOverflow: false,
            tabDrag: null,
            contextMenu: { visible: false, x: 0, y: 0, tabId: 0 },
            positionDropdownOpen: false,
            positionDropdownStyle: {},
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            sendKeyMenuStyle: {},
            ctrlModifier: 'off',
            commandKeys: [],
            commandName: '',
            themeDropdownStyle: {},
            themeListOpen: false,
            servicesDropdownOpen: false,
            servicesDropdownStyle: {},
            serversDropdownOpen: false,
            serversDropdownStyle: {},
            headerMenuOpen: false,
            headerMenuStyle: {},
            tabListOpen: false,
            tabListStyle: {},
            status: DEFAULT_TAB_STATUS,
            tabStatuses: {},
            global: DEFAULT_GLOBAL_STATUS,
            formattedUptime: formatUptime(0),
        });
    }

    /* ─── Subscription ──────────────────────────────────────── */

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        // A view remounted after destroy() reuses the controller: follow the viewport and system scheme again
        this.watchSystemScheme();
        this.watchVisualViewport();
        this.watchWindow();
        this.onVisualViewportChange();
        if (this.rootElement) this.watchStickyCtrl();
        return () => {
            this.listeners.delete(listener);
        };
    };

    readonly getSnapshot = (): CliPanelSnapshot => this.snapshot;

    /** Apply a new panel configuration (chrome buttons, theme, theme sync). */
    setOptions(config: CliPanelConfig | undefined): void {
        if (themeKey(config?.theme) !== themeKey(this.hostTheme)) this.setTheme(config?.theme);
        if (config?.floating?.width !== this.floatingSize?.width || config?.floating?.height !== this.floatingSize?.height) {
            this.floatingSize = config?.floating;
            this.commit({});
        }
        const fields = this.configFields(config ?? {});
        const s = this.snapshot;
        if (
            fields.closable === s.closable &&
            fields.resizable === s.resizable &&
            fields.hideable === s.hideable &&
            fields.hideAlignment === s.hideAlignment &&
            fields.syncTheme === s.syncTheme &&
            fields.themePicker === s.themePicker &&
            fields.sendKeys === s.sendKeys
        ) {
            return;
        }
        this.commit({
            ...fields,
            ...(fields.themePicker ? {} : { themeDropdownOpen: false }),
            ...(fields.sendKeys ? {} : { sendKeyMenuOpen: false }),
        });
        if (this.followsTerminalTheme) this.startThemeSync();
        else this.stopThemeSync();
    }

    /**
     * Restyle the panel and every terminal in it (see `CliPanelConfig.theme`).
     * `undefined` returns to the default palette and leaves the terminals' theme alone.
     * This is the host's theme: it replaces a theme picked in the theme picker, which
     * is forgotten, so the host's own setting and the panel agree on the next visit too.
     */
    setTheme(theme: CliPanelThemeInput | undefined): void {
        this.hostTheme = theme;
        this.themeInput = theme;
        this.customPicked = false;
        if (this.persistTheme) savePanelTheme(null);
        this.watchSystemScheme();
        this.applyTheme();
        this.applyAgainWhenThemesLoad(theme);
        if (this.followsTerminalTheme) this.startThemeSync();
        else this.stopThemeSync();
    }

    /**
     * A theme that needs the built-in themes (under the legacy look every name does) shows the palette that stands in
     * until they are loaded, then the real colors. A newer theme change or pick makes the load give up.
     */
    private applyAgainWhenThemesLoad(input: CliPanelThemeInput | undefined): void {
        const named = typeof input === 'string' ? input : typeof input === 'object' ? input.terminal : undefined;
        if (!needsBuiltInThemes(named, this.look)) return;
        const request = ++this.themeRequest;
        panelThemeSource.load().then(
            () => request === this.themeRequest && this.applyTheme(),
            (e) => console.warn(`Could not load the "${String(named)}" theme:`, e),
        );
    }

    /**
     * The user picks a theme in the theme picker: `'auto'`, `'light'`, `'dark'`,
     * a terminal theme's name, or `'custom'` for their own colors (the saved ones,
     * or the current look to start from; `colors` replaces any of them). The panel
     * and every terminal in it change, a theme applied with the `theme` command
     * gives way to it, the pick is remembered for the next visit and the host is
     * told (`onThemeChange`). The picker stays open on Custom, for its color pickers.
     */
    pickTheme(theme: string, colors?: Partial<CliPanelCustomColors>): void {
        if (!isPanelThemeChoice(theme)) return;
        // A built-in terminal theme's colors load first (one chunk, once); the pick follows when they are there
        // Only the latest pick counts: one that finishes loading after a newer pick (or destroy) is dropped
        const request = ++this.themeRequest;
        if (needsBuiltInThemes(theme, this.look)) {
            panelThemeSource.load().then(
                () => request === this.themeRequest && this.pickTheme(theme, colors),
                (e) => console.warn(`Could not load the "${theme}" theme:`, e),
            );
            return;
        }
        const custom = theme === PANEL_CUSTOM_THEME;
        let customColors = this.snapshot.customColors;
        if (custom) {
            // Picked for the first time, Custom keeps the look it replaces
            const current =
                this.snapshot.themeChoice === PANEL_CUSTOM_THEME || this.customColorsSaved ? customColors : this.resolvedColors();
            customColors = normalizePanelCustomColors({ ...current, ...colors }, current);
            this.customColorsSaved = true;
            if (this.persistTheme) savePanelCustomColors(customColors);
        }
        const anchor = !custom && this.snapshot.themeDropdownOpen ? this.themeDropdownAnchor : null;
        if (!custom) {
            this.themeDropdownAnchor = null;
            if (this.snapshot.themeDropdownOpen) this.commit({ themeDropdownOpen: false });
        }
        this.customPicked = custom;
        this.themeInput = custom ? customPanelTheme(customColors, this.customTerminal ?? this.lookTerminal(customColors)) : theme;
        if (this.persistTheme) savePanelTheme(theme);
        this.watchSystemScheme();
        // The `theme` command's saved state says the same as the picker: Auto, Light
        // and Dark are its default (`theme reset`), a terminal theme is `theme apply
        // <name>` and Custom its custom colors, so `theme current`, the other
        // terminals and other browser tabs agree with the panel
        const engines = this.allEngines();
        const mode = !custom && PANEL_THEME_MODES.includes(theme);
        // The terminals pass through their old theme on the way: follow them once they are done
        this.pickingTheme = true;
        try {
            if (mode) engines.forEach((engine) => engine.clearUserTheme());
            if (custom) this.commit({ customColors });
            this.applyTheme();
            if (!mode) engines.forEach((engine) => void engine.applyUserTheme(custom ? this.resolvedTheme.terminal : theme));
        } finally {
            this.pickingTheme = false;
        }
        // Cached for the next visit: the terminal paints it before the theme chunk loads
        if (!custom && !mode) writeThemeCache(theme, this.resolvedTheme.terminal, this.look);
        else if (mode) writeThemeCache('', undefined, this.look);
        this.startThemeSync();
        anchor?.focus();
        const scheme = this.resolvedTheme.scheme;
        this.callbacks.onThemeChange?.(custom ? { theme, scheme, colors: customColors } : { theme, scheme });
    }

    /** A color picker of the Custom choice changed: `color` is `#rrggbb`. */
    setCustomThemeColor(key: keyof CliPanelCustomColors, color: string): void {
        this.pickTheme(PANEL_CUSTOM_THEME, { [key]: color });
    }

    /** The picker's choice for the theme in effect, when the terminals show it. */
    private get ownThemeChoice(): string {
        if (this.customPicked) return PANEL_CUSTOM_THEME;
        const choice = themeChoiceOf(this.themeInput);
        // Under the legacy look the themes `legacy` and `legacyLight` are the picker's Dark and Light
        return this.look === 'legacy' ? (choice === 'legacy' ? 'dark' : choice === 'legacyLight' ? 'light' : choice) : choice;
    }

    /** Background, text and accent of the theme in effect, as colors a color picker takes. */
    private resolvedColors(): CliPanelCustomColors {
        const { terminal, styles } = this.resolvedTheme;
        return {
            background: normalizeHexColor(terminal.background) ?? '#070b14',
            foreground: normalizeHexColor(terminal.foreground) ?? '#e2e8f0',
            accent: normalizeHexColor(styles['--cli-panel-accent']) ?? '#818cf8',
        };
    }

    /**
     * Whether the panel's colors follow its first terminal: with `syncTheme`, or
     * with a theme so a theme the user applies restyles the panel too.
     */
    private get followsTerminalTheme(): boolean {
        return this.snapshot.syncTheme || this.themeInput !== undefined;
    }

    /** Replace the change callbacks (wrappers call this when their props change). */
    setCallbacks(callbacks: CliPanelCallbacks): void {
        this.callbacks = callbacks;
    }

    /** Update host-controlled values. Unchanged values are ignored. */
    setControlled(values: CliPanelControlledState): void {
        const keys = Object.keys(values) as Array<keyof CliPanelControlledState>;
        const changed = keys.some((k) => values[k] !== this.controlled[k]);
        if (!changed) return;
        this.controlled = { ...this.controlled, ...values };
        this.commit({});
    }

    /** Element containing the terminals, used for theme sync. */
    setRootElement(element: ParentNode | null): void {
        if (element === this.rootElement) return;
        const previous = asEventTarget(this.rootElement);
        previous?.removeEventListener(CLI_TERMINAL_THEME_EVENT, this.onTerminalTheme);
        previous?.removeEventListener(CLI_TERMINAL_READY_EVENT, this.onTerminalReady);
        previous?.removeEventListener(CLI_TERMINAL_THEME_RESET_EVENT, this.onTerminalThemeReset);
        previous?.removeEventListener('wheel', this.onPanelWheel);
        previous?.removeEventListener('keydown', this.onPanelKeydown, true);
        this.rootElement = element;
        const next = asEventTarget(element);
        next?.addEventListener(CLI_TERMINAL_THEME_EVENT, this.onTerminalTheme);
        next?.addEventListener(CLI_TERMINAL_READY_EVENT, this.onTerminalReady);
        next?.addEventListener(CLI_TERMINAL_THEME_RESET_EVENT, this.onTerminalThemeReset);
        next?.addEventListener('wheel', this.onPanelWheel, { passive: false });
        // Capture: a panel shortcut is handled before the terminal under it gets the key
        if (this.tabShortcuts) next?.addEventListener('keydown', this.onPanelKeydown, true);
        if (element) {
            this.ensureStorage();
            this.destroyed = false;
            this.watchPageHide();
            this.watchStickyCtrl();
        } else this.unwatchStickyCtrl();
        if (element && this.followsTerminalTheme) this.startThemeSync();
    }

    /**
     * Stop timers, observers and document listeners. Engines are not
     * destroyed (their views own them). Registering an engine again
     * restarts status tracking, so a remounted view can reuse the controller.
     */
    destroy(): void {
        this.themeRequest++;
        this.tracker.destroy();
        this.startingEngines.clear();
        this.stopThemeSync();
        this.schemeQuery?.removeEventListener('change', this.onSystemSchemeChange);
        this.schemeQuery = undefined;
        this.unwatchVisualViewport();
        this.unwatchWindow();
        this.observePanelWidth(null);
        this.endFloatingDrag();
        this.endPanelResize();
        this.endPaneResize();
        this.endTabDrag(false);
        this.flushTabs();
        this.destroyed = true;
        this.unwatchPageHide();
        this.releaseDefaultKey();
        this.unwatchStickyCtrl();
        this.detachDocumentListeners();
    }

    /* ─── Chrome ────────────────────────────────────────────── */

    /** Header collapse button: expand (creating the first tab) or collapse. */
    toggle(): void {
        if (this.snapshot.collapsed) {
            this.updateCollapsed(false);
            this.ensureInitialized();
        } else {
            this.updateCollapsed(true);
        }
    }

    open(): void {
        if (!this.snapshot.visible) this.commit({ visible: true });
        if (this.snapshot.hidden) this.updateHidden(false);
        if (this.snapshot.collapsed) {
            this.updateCollapsed(false);
            this.ensureInitialized();
        }
    }

    collapse(): void {
        if (!this.snapshot.collapsed) this.updateCollapsed(true);
    }

    toggleCollapse(): void {
        this.toggle();
    }

    hide(): void {
        if (this.snapshot.hidden) return;
        this.preHideCollapsed = this.snapshot.collapsed;
        this.updateHidden(true);
    }

    unhide(): void {
        if (!this.snapshot.hidden) return;
        this.updateHidden(false);
        // A panel that started hidden opens with its terminal: the tab is how
        // one asks for the CLI, and a bare header would need a second click.
        // Hidden after use, it comes back as it was.
        const collapsed = this.snapshot.initialized ? this.preHideCollapsed : false;
        if (this.snapshot.collapsed !== collapsed) this.updateCollapsed(collapsed);
        if (!collapsed) this.ensureInitialized();
    }

    toggleHide(): void {
        if (this.snapshot.hidden) this.unhide();
        else this.hide();
    }

    close(): void {
        this.closeMenus();
        this.commit({ visible: false });
        this.callbacks.onClose?.();
    }

    maximize(): void {
        if (this.snapshot.maximized) return;
        const vp = this.viewport();
        this.maximizedFloating = this.snapshot.effectivePosition === 'floating';
        if (this.maximizedFloating) {
            // A floating panel covers the viewport without losing its rectangle
        } else if (this.snapshot.isHorizontal) {
            this.previousWidth = this.snapshot.width;
            this.updateWidth(vp.width);
        } else {
            this.previousHeight = this.snapshot.height;
            this.updateHeight(vp.height);
        }
        this.updateMaximized(true);
    }

    restore(): void {
        if (!this.snapshot.maximized) return;
        if (this.maximizedFloating) this.maximizedFloating = false;
        else if (this.snapshot.isHorizontal) this.updateWidth(this.previousWidth);
        else this.updateHeight(this.previousHeight);
        this.updateMaximized(false);
    }

    toggleMaximize(): void {
        if (this.snapshot.maximized) this.restore();
        else this.maximize();
    }

    resize(dimensions: { height?: number; width?: number }): void {
        if (dimensions.height !== undefined) {
            this.previousHeight = dimensions.height;
            this.updateHeight(dimensions.height);
        }
        if (dimensions.width !== undefined) {
            this.previousWidth = dimensions.width;
            this.updateWidth(dimensions.width);
        }
    }

    setPosition(position: CliPanelPosition): void {
        // A maximized panel goes back to its size before it changes between a window and a dock
        const floatsNow = this.snapshot.effectivePosition === 'floating';
        const willFloat = position === 'floating' && isFloatingAllowed(this.viewport());
        if (this.snapshot.maximized && floatsNow !== willFloat) this.restore();
        this.commit({ positionDropdownOpen: false, themeDropdownOpen: false, sendKeyMenuOpen: false, headerMenuOpen: false });
        this.internal.position = position;
        if (this.persistPosition) savePanelPosition(position);
        this.commit({});
        this.callbacks.onPositionChange?.(position);
    }

    /* ─── Tabs ──────────────────────────────────────────────── */

    addTab(title?: string): number {
        this.openForTabs();
        return this.createTab(title);
    }

    /**
     * Before a tab is added to a panel that has not opened yet: it counts as opened, and the tabs waiting in storage
     * come back first (the new tab goes after them).
     */
    private openForTabs(): void {
        this.ensureStorage();
        if (this.snapshot.initialized) return;
        this.commit({ initialized: true });
        this.restoreWaiting();
    }

    private restoreWaiting(): void {
        const stored = this.restorable;
        this.restorable = null;
        if (stored) this.restoreTabs(stored);
    }

    private createTab(title?: string): number {
        if (this.freshTabId !== undefined) this.freshTabId = undefined;
        const tabId = this.nextTabId++;
        const pane: CliPanelPane = { id: this.nextPaneId++, widthPercent: 100, heightPercent: 100 };
        const tab: CliPanelTab = { id: tabId, title: title ?? `Terminal ${tabId}`, isEditing: false, panes: [pane], direction: 'row' };
        this.commit({ tabs: [...this.snapshot.tabs, tab], activePaneId: pane.id });
        this.updateActiveTabId(tabId);
        this.callbacks.onTabAdded?.({ tabId });
        return tabId;
    }

    closeTab(tabId: number): void {
        const tabs = this.snapshot.tabs;
        const index = tabs.findIndex((t) => t.id === tabId);
        if (index === -1) return;

        this.rememberClosed(tabs[index], index);
        this.releaseTab(tabs[index]);
        this.freshTabId = undefined;
        const remaining = tabs.filter((t) => t.id !== tabId);
        this.commit({ tabs: remaining, tabStatuses: omit(this.snapshot.tabStatuses, tabId) });
        this.callbacks.onTabClosed?.({ tabId });

        if (remaining.length === 0) {
            this.commit({ initialized: false });
            this.updateCollapsed(true);
            return;
        }
        if (this.snapshot.activeTabId === tabId) {
            this.selectTab(remaining[Math.min(index, remaining.length - 1)].id);
        }
    }

    selectTab(tabId: number): void {
        const tab = this.findTab(tabId);
        if (!tab) return;
        if (tab.panes.length > 0) this.commit({ activePaneId: tab.panes[0].id });
        this.updateActiveTabId(tabId);
        this.focusPane(this.snapshot.activePaneId);
    }

    renameTab(tabId: number, title: string): void {
        if (!this.findTab(tabId)) return;
        this.patchTab(tabId, { title });
    }

    /**
     * Move a tab to `toIndex` of the new order (clamped). Ids, engines and running commands are untouched;
     * nothing is emitted when the tab is already there.
     */
    moveTab(tabId: number, toIndex: number): void {
        const tabs = this.snapshot.tabs;
        const from = tabs.findIndex((t) => t.id === tabId);
        if (from === -1) return;
        const to = Math.max(0, Math.min(Math.trunc(toIndex) || 0, tabs.length - 1));
        if (to === from) return;
        const next = [...tabs];
        const [tab] = next.splice(from, 1);
        next.splice(to, 0, tab);
        this.commit({ tabs: next });
    }

    /** Bring back the last closed tab (title and pane layout, not its content) at its old index, or at the end. */
    reopenClosedTab(): boolean {
        if (this.closedTabs.length === 0) return false;
        const wasInitialized = this.snapshot.initialized;
        this.openForTabs();
        const closed = this.closedTabs.pop()!;
        const only = this.snapshot.tabs.length === 1 ? this.snapshot.tabs[0] : undefined;
        const replaced = only && only.id === this.freshTabId && this.isUnused(only) ? only : undefined;
        this.freshTabId = undefined;
        if (replaced) this.releaseTab(replaced);
        const tabId = this.nextTabId++;
        const panes: CliPanelPane[] = closed.panes.map((p) => ({
            id: this.nextPaneId++,
            widthPercent: p.widthPercent,
            heightPercent: p.heightPercent,
        }));
        const title = closed.defaultTitle ? `Terminal ${tabId}` : closed.title;
        const tab: CliPanelTab = { id: tabId, title, isEditing: false, panes, direction: closed.direction };
        const tabs = this.snapshot.tabs.filter((t) => t !== replaced);
        tabs.splice(Math.min(closed.index, tabs.length), 0, tab);
        this.commit({
            tabs,
            tabStatuses: replaced ? omit(this.snapshot.tabStatuses, replaced.id) : this.snapshot.tabStatuses,
            initialized: true,
            closedTabCount: this.closedTabs.length,
            activePaneId: panes[0].id,
        });
        if (replaced) this.callbacks.onTabClosed?.({ tabId: replaced.id });
        this.updateActiveTabId(tabId);
        if (!wasInitialized && this.snapshot.collapsed) this.updateCollapsed(false);
        this.callbacks.onTabAdded?.({ tabId });
        this.focusPane(panes[0].id);
        return true;
    }

    /** A tab nobody has worked in: default title, one pane, no command running now or ever seen (or finished). */
    private isUnused(tab: CliPanelTab): boolean {
        if (tab.title !== `Terminal ${tab.id}` || tab.panes.length !== 1 || this.ranCommand.has(tab.id)) return false;
        const context = this.engines.get(tab.panes[0].id)?.getContext?.() as { isExecuting?: boolean; lastCommandResult?: unknown } | undefined;
        return !context?.isExecuting && !context?.lastCommandResult;
    }

    private rememberClosed(tab: CliPanelTab, index: number): void {
        this.closedTabs.push({
            title: tab.title,
            direction: tab.direction,
            panes: tab.panes.map((p) => ({ widthPercent: p.widthPercent, heightPercent: p.heightPercent ?? 100 })),
            index,
            defaultTitle: tab.title === `Terminal ${tab.id}`,
        });
        if (this.closedTabs.length > MAX_CLOSED_TABS) this.closedTabs.splice(0, this.closedTabs.length - MAX_CLOSED_TABS);
    }

    /** Switch a tab's title into inline editing. */
    startRename(tabId: number): void {
        if (!this.findTab(tabId)) return;
        this.commit({ tabs: this.snapshot.tabs.map((t) => ({ ...t, isEditing: t.id === tabId })) });
    }

    /** Finish inline editing; an empty value keeps the old title. */
    commitRename(tabId: number, value: string): void {
        const tab = this.findTab(tabId);
        if (!tab) return;
        const trimmed = value.trim();
        this.patchTab(tabId, { title: trimmed || tab.title, isEditing: false });
    }

    cancelRename(): void {
        if (!this.snapshot.tabs.some((t) => t.isEditing)) return;
        this.commit({ tabs: this.snapshot.tabs.map((t) => (t.isEditing ? { ...t, isEditing: false } : t)) });
    }

    /** Open a new tab next to `tabId` with a copy of its first terminal's content. */
    duplicateTab(tabId: number): number {
        const tabs = this.snapshot.tabs;
        const index = tabs.findIndex((t) => t.id === tabId);
        if (index === -1) return -1;
        const source = tabs[index];
        const snapshot = this.engines.get(source.panes[0]?.id)?.snapshot();

        const newTabId = this.nextTabId++;
        const pane: CliPanelPane = { id: this.nextPaneId++, widthPercent: 100, heightPercent: 100, snapshot };
        const tab: CliPanelTab = { id: newTabId, title: `${source.title} (copy)`, isEditing: false, panes: [pane], direction: 'row' };
        const next = [...tabs];
        next.splice(index + 1, 0, tab);
        this.commit({ tabs: next, activePaneId: pane.id });
        this.updateActiveTabId(newTabId);
        this.callbacks.onTabAdded?.({ tabId: newTabId });
        return newTabId;
    }

    closeOtherTabs(tabId: number): void {
        const keep = this.findTab(tabId);
        if (!keep) return;
        this.removeTabs(this.snapshot.tabs.filter((t) => t.id !== tabId));
        this.selectTab(tabId);
    }

    closeTabsToTheRight(tabId: number): void {
        const index = this.snapshot.tabs.findIndex((t) => t.id === tabId);
        if (index === -1) return;
        this.removeTabs(this.snapshot.tabs.slice(index + 1));
        if (!this.findTab(this.snapshot.activeTabId)) this.selectTab(tabId);
    }

    closeAllTabs(): void {
        this.removeTabs(this.snapshot.tabs);
        this.commit({ initialized: false });
        this.updateCollapsed(true);
    }

    /** The view measured the tab strip: the `⌄` list button is shown only while the tabs do not fit. */
    setTabsOverflow(overflow: boolean): void {
        if (overflow === this.snapshot.tabsOverflow) return;
        if (!overflow) this.tabListAnchor = null;
        this.commit(overflow ? { tabsOverflow: true } : { tabsOverflow: false, tabListOpen: false });
    }

    /** The strip's `⌄` button: open or close the list of all tabs, next to `anchor`; focus moves into it. */
    toggleTabList(anchor?: HTMLElement | null): void {
        if (this.snapshot.tabListOpen) {
            this.tabListAnchor = null;
            this.commit({ tabListOpen: false });
            return;
        }
        this.tabListAnchor = anchor ?? null;
        this.headerMenuAnchor = null;
        this.commit({
            tabListOpen: true,
            tabListStyle: anchor ? headerMenuAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport()) : {},
            contextMenu: { ...this.snapshot.contextMenu, visible: false },
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
        });
        // The views render the list on this change; focus the active tab's row after that
        setTimeout(() => {
            if (!this.snapshot.tabListOpen) return;
            const items = this.openMenuElements();
            (items.find((item) => item.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
        }, 0);
    }

    /** A row of the tab list: activate that tab and close the list. */
    selectTabFromList(tabId: number): void {
        this.tabListAnchor = null;
        if (this.snapshot.tabListOpen) this.commit({ tabListOpen: false });
        this.selectTab(tabId);
    }

    /* ─── Tab dragging ──────────────────────────────────────── */

    /**
     * Pointer down on a tab. Past a 4 px threshold it becomes a drag (`tabDrag.dragging`) whose `dropIndex` follows the
     * pointer: `tabRects` returns the tabs' horizontal extents in the current order. Release moves the tab, Escape
     * cancels.
     */
    startTabDrag(tabId: number, clientX: number, clientY: number, tabRects: () => ReadonlyArray<{ left: number; right: number }>): void {
        const startIndex = this.snapshot.tabs.findIndex((t) => t.id === tabId);
        if (startIndex === -1 || typeof document === 'undefined') return;
        this.endTabDrag(false);
        this.tabDrag = { tabId, startIndex, startX: clientX, startY: clientY, rects: tabRects, dragging: false };
        document.addEventListener('pointermove', this.onTabDragMove);
        document.addEventListener('pointerup', this.onTabDragEnd);
        document.addEventListener('pointercancel', this.onTabDragCancel);
        document.addEventListener('keydown', this.onTabDragKey, true);
    }

    /** Stop a drag in progress without moving the tab. */
    cancelTabDrag(): void {
        this.endTabDrag(false);
    }

    private readonly onTabDragMove = (event: PointerEvent | MouseEvent): void => {
        const drag = this.tabDrag;
        if (!drag) return;
        if (!drag.dragging) {
            if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < TAB_DRAG_THRESHOLD) return;
            drag.dragging = true;
        }
        // The slot is the number of other tabs whose middle the pointer has passed
        const rects = drag.rects();
        const current = this.snapshot.tabs.findIndex((t) => t.id === drag.tabId);
        let dropIndex = 0;
        rects.forEach((rect, index) => {
            if (index !== current && event.clientX > (rect.left + rect.right) / 2) dropIndex++;
        });
        const previous = this.snapshot.tabDrag;
        if (previous?.dragging && previous.dropIndex === dropIndex) return;
        this.commit({ tabDrag: { tabId: drag.tabId, dragging: true, dropIndex } });
    };

    private readonly onTabDragEnd = (): void => this.endTabDrag(true);
    private readonly onTabDragCancel = (): void => this.endTabDrag(false);

    private readonly onTabDragKey = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        this.endTabDrag(false);
    };

    private endTabDrag(drop: boolean): void {
        const drag = this.tabDrag;
        if (!drag) return;
        this.tabDrag = undefined;
        document.removeEventListener('pointermove', this.onTabDragMove);
        document.removeEventListener('pointerup', this.onTabDragEnd);
        document.removeEventListener('pointercancel', this.onTabDragCancel);
        document.removeEventListener('keydown', this.onTabDragKey, true);
        const state = this.snapshot.tabDrag;
        // A press that never became a drag changed nothing: no snapshots for a plain click
        if (state) this.commit({ tabDrag: null });
        if (drop && state?.dragging) {
            this.moveTab(drag.tabId, state.dropIndex);
            this.selectTab(drag.tabId);
        }
    }

    /* ─── Tab shortcuts ─────────────────────────────────────── */

    /** Alt+1…9, Alt+T, Alt+W, Alt+Shift+T, Alt+Shift+←/→ while focus is inside the panel. */
    private readonly onPanelKeydown = (e: Event): void => {
        const event = e as KeyboardEvent;
        if (!event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        // AltGr (Option on some layouts) types characters: never a shortcut
        if (event.getModifierState?.('AltGraph')) return;
        if (isTextEntry(event.target)) return;
        const tabs = this.snapshot.tabs;
        const key = shortcutKey(event);
        const digit = /^[1-9]$/.test(key) ? key : undefined;
        let handled = false;
        if (!event.shiftKey && digit) {
            const wanted = digit === '9' ? tabs.length - 1 : Number(digit) - 1;
            if (tabs[wanted]) this.selectTab(tabs[wanted].id);
            handled = !!tabs[wanted];
        } else if (!event.shiftKey && key === 't') {
            this.addTab();
            handled = true;
        } else if (!event.shiftKey && key === 'w') {
            if (tabs.length > 0) this.closeTab(this.snapshot.activeTabId);
            handled = tabs.length > 0;
        } else if (event.shiftKey && key === 't') {
            handled = this.reopenClosedTab();
        } else if (event.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
            const index = tabs.findIndex((t) => t.id === this.snapshot.activeTabId);
            const to = index + (key === 'ArrowLeft' ? -1 : 1);
            if (index !== -1 && to >= 0 && to < tabs.length) this.moveTab(tabs[index].id, to);
            handled = index !== -1;
        }
        if (!handled) return;
        event.preventDefault();
        event.stopPropagation();
    };

    /* ─── Restoring tabs ────────────────────────────────────── */

    /** Page hide (reload, navigation, tab close): write a change that is still waiting for its timer. */
    private readonly onPageHide = (): void => this.flushTabs();
    private pageHideWatched = false;

    private watchPageHide(): void {
        if (!this.persistTabs || this.pageHideWatched || typeof window === 'undefined') return;
        this.pageHideWatched = true;
        window.addEventListener('pagehide', this.onPageHide);
    }

    private unwatchPageHide(): void {
        if (!this.pageHideWatched) return;
        this.pageHideWatched = false;
        window.removeEventListener('pagehide', this.onPageHide);
    }

    /**
     * Settle the storage key and read the stored tabs, once. Without a `panelId` the first live panel uses `default`
     * and later ones `default-2`, `default-3`, … so they do not share one record.
     */
    private ensureStorage(): void {
        if (!this.persistTabs) return;
        this.watchPageHide();
        if (this.panelId === undefined && !this.slotClaimed) {
            let slot = this.slot;
            if (slot === undefined || liveDefaultSlots.has(slot)) {
                let n = 1;
                while (liveDefaultSlots.has(n === 1 ? 'default' : `default-${n}`)) n++;
                slot = n === 1 ? 'default' : `default-${n}`;
            }
            this.slot = slot;
            this.slotClaimed = true;
            liveDefaultSlots.add(slot);
            const key = panelTabsStorageKey(slot);
            if (key !== this.tabsKey) {
                this.tabsKey = key;
                this.storageResolved = false;
            }
        }
        if (this.storageResolved) return;
        this.storageResolved = true;
        this.restorable = loadStoredTabs(this.tabsKey);
    }

    private releaseDefaultKey(): void {
        if (!this.slotClaimed || this.slot === undefined) return;
        liveDefaultSlots.delete(this.slot);
        this.slotClaimed = false;
    }

    private restoreTabs(stored: StoredPanelTabs): void {
        const tabs: CliPanelTab[] = stored.tabs.map((entry: StoredPanelTab) => {
            const id = this.nextTabId++;
            const sizes = entry.panes.slice(0, MAX_STORED_PANES);
            const total = sizes.reduce((sum, p) => sum + (entry.direction === 'row' ? p.w : p.h), 0);
            // Shares that do not add up to the whole panel are reset to equal shares
            const even = Math.abs(total - 100) > 1;
            const panes: CliPanelPane[] = sizes.map((p) => ({
                id: this.nextPaneId++,
                widthPercent: even && entry.direction === 'row' ? 100 / sizes.length : p.w,
                heightPercent: even && entry.direction === 'column' ? 100 / sizes.length : p.h,
            }));
            return { id, title: entry.title ?? `Terminal ${id}`, isEditing: false, panes, direction: entry.direction };
        });
        const active = tabs[stored.active] ?? tabs[0];
        this.commit({ tabs, activePaneId: active.panes[0].id });
        this.updateActiveTabId(active.id);
        tabs.forEach((t) => this.callbacks.onTabAdded?.({ tabId: t.id }));
    }

    private scheduleTabsWrite(): void {
        if (this.destroyed) return;
        if (this.tabsTimer !== undefined) clearTimeout(this.tabsTimer);
        this.tabsTimer = setTimeout(() => this.flushTabs(), TABS_PERSIST_DELAY);
    }

    /** Write the tabs now (the debounce timer, and destroy). */
    private flushTabs(): void {
        if (this.tabsTimer === undefined) return;
        clearTimeout(this.tabsTimer);
        this.tabsTimer = undefined;
        const { tabs, activeTabId } = this.snapshot;
        if (tabs.length === 0) {
            this.lastWrittenTabs = undefined;
            removeStoredTabs(this.tabsKey);
            return;
        }
        const record: StoredPanelTabs = {
            version: 1,
            active: Math.max(0, tabs.findIndex((t) => t.id === activeTabId)),
            tabs: tabs.map((t) => ({
                ...(t.title !== `Terminal ${t.id}` ? { title: t.title.slice(0, 80) } : {}),
                direction: t.direction,
                panes: t.panes.slice(0, MAX_STORED_PANES).map((p) => ({ w: p.widthPercent, h: p.heightPercent ?? 100 })),
            })),
        };
        const text = JSON.stringify(record);
        if (text === this.lastWrittenTabs) return;
        this.lastWrittenTabs = text;
        saveStoredTabs(this.tabsKey, text);
    }

    /* ─── Panes ─────────────────────────────────────────────── */

    splitPane(tabId?: number, direction?: CliPanelPaneDirection): number {
        const targetTabId = tabId ?? this.snapshot.activeTabId;
        const tab = this.findTab(targetTabId);
        if (!tab) return -1;
        const paneId = this.nextPaneId++;
        const next = tab.panes.length === 1 ? direction ?? 'row' : tab.direction;
        const base = next === tab.direction ? tab.panes : rotatePaneSizes(tab.panes, next);
        const panes = distributePaneSizes([...base, { id: paneId, widthPercent: 100, heightPercent: 100 }], next);
        this.patchTab(targetTabId, { panes, direction: next });
        this.commit({ activePaneId: paneId });
        this.callbacks.onPaneSplit?.({ paneId, tabId: targetTabId });
        return paneId;
    }

    /** Side by side becomes stacked and back; the panes keep their shares. No-op with one pane. */
    rotatePanes(tabId?: number): void {
        const tab = this.findTab(tabId ?? this.snapshot.activeTabId);
        if (!tab || tab.panes.length < 2) return;
        const direction: CliPanelPaneDirection = tab.direction === 'row' ? 'column' : 'row';
        this.patchTab(tab.id, { direction, panes: rotatePaneSizes(tab.panes, direction) });
    }

    closePane(paneId: number): void {
        const tab = this.snapshot.tabs.find((t) => t.panes.some((p) => p.id === paneId));
        if (!tab) return;
        if (tab.panes.length <= 1) {
            this.closeTab(tab.id);
            return;
        }
        const index = tab.panes.findIndex((p) => p.id === paneId);
        this.releasePane(paneId);
        const panes = normalizePaneSizes(tab.panes.filter((p) => p.id !== paneId), tab.direction);
        this.patchTab(tab.id, { panes });
        if (this.snapshot.activePaneId === paneId) {
            this.commit({ activePaneId: panes[Math.min(index, panes.length - 1)].id });
        }
        this.callbacks.onPaneClosed?.({ paneId });
        this.focusPane(this.snapshot.activePaneId);
    }

    /** A pane was clicked: make it (and its tab) active and focus its terminal. */
    activatePane(tabId: number, paneId: number): void {
        this.commit({ activePaneId: paneId });
        if (this.snapshot.activeTabId !== tabId) this.updateActiveTabId(tabId);
        this.focusPane(paneId);
    }

    /* ─── Engines ───────────────────────────────────────────── */

    /** Called by the view once a pane's terminal engine is running. */
    registerEngine(tabId: number, paneId: number, engine: CliEngine): void {
        if (!this.findTab(tabId)) return;
        // Views may report the same engine again when they re-render
        const known = this.engines.get(paneId) === engine;
        this.startingEngines.delete(engine);
        this.engines.set(paneId, engine);
        this.tracker.registerEngine(tabId, paneId, engine);
        if (this.snapshot.terminalTheme && !known) engine.setTheme(this.snapshot.terminalTheme);
        if (this.followsTerminalTheme) this.startThemeSync();
    }

    getEngine(paneId?: number): CliEngine | undefined {
        return this.engines.get(paneId ?? this.snapshot.activePaneId);
    }

    getState(): CliPanelState {
        const s = this.snapshot;
        return {
            collapsed: s.collapsed,
            hidden: s.hidden,
            maximized: s.maximized,
            position: s.position,
            height: s.height,
            width: s.width,
            activeTabId: s.activeTabId,
            activePaneId: s.activePaneId,
            tabs: s.tabs.map((t) => ({
                id: t.id,
                title: t.title,
                direction: t.direction,
                panes: t.panes.map((p) => ({ id: p.id, widthPercent: p.widthPercent, heightPercent: p.heightPercent ?? 100 })),
            })),
        };
    }

    /* ─── Menus ─────────────────────────────────────────────── */

    openContextMenu(tabId: number, x: number, y: number): void {
        if (!this.findTab(tabId)) return;
        this.commit({
            contextMenu: { visible: true, x, y, tabId },
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
        });
    }

    closeContextMenu(): void {
        if (!this.snapshot.contextMenu.visible) return;
        this.commit({ contextMenu: { ...this.snapshot.contextMenu, visible: false } });
    }

    /** The header's position button; `anchor` places the list on the side of the button with room. */
    togglePositionDropdown(anchor?: HTMLElement | null): void {
        const open = !this.snapshot.positionDropdownOpen;
        this.commit({
            positionDropdownOpen: open,
            positionDropdownStyle:
                open && anchor
                    ? themeDropdownAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport())
                    : {},
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
        });
    }

    /**
     * The header's theme button: open or close the theme picker. `anchor` is the
     * button; focus moves to the current choice and returns to the button on
     * Escape and after a pick.
     */
    toggleThemeDropdown(anchor?: HTMLElement | null): void {
        if (this.snapshot.themeDropdownOpen) {
            this.themeDropdownAnchor = null;
            this.commit({ themeDropdownOpen: false });
            return;
        }
        this.themeDropdownAnchor = anchor ?? null;
        this.commit({
            themeDropdownOpen: true,
            themeDropdownStyle: anchor ? themeDropdownAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport()) : {},
            themeListOpen: this.terminalThemeChosen,
            contextMenu: { ...this.snapshot.contextMenu, visible: false },
            positionDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
        });
        // The views render the picker on this change; focus the current choice after that
        setTimeout(() => {
            if (!this.snapshot.themeDropdownOpen) return;
            const items = this.openMenuElements();
            (items.find((item) => item.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
        }, 0);
    }

    /** The "More themes" row: show or hide the terminal themes in the theme picker. */
    toggleThemeList(): void {
        this.commit({ themeListOpen: !this.snapshot.themeListOpen });
    }

    /** The current choice is a terminal theme: the picker opens with its list shown. */
    private get terminalThemeChosen(): boolean {
        const choice = this.snapshot.themeChoice;
        return choice !== '' && !PANEL_THEME_MODES.includes(choice);
    }

    /**
     * Stop the command running in the active tab, as Ctrl+C does. False when
     * no command runs there.
     */
    stopCommand(): boolean {
        const stopped = interruptCommand(this.tracker.activeTabEngines);
        if (stopped) this.tracker.refresh();
        return stopped;
    }

    /**
     * Stop a running background service listed in the services dropdown, as
     * `kill <pid>` does; the list refreshes. False when nothing was running
     * under that pid.
     */
    killProcess(pid: number): boolean {
        const killed = killProcess(this.tracker.globalEngine, pid);
        if (killed) this.tracker.refresh();
        return killed;
    }

    /** `anchor` is the clicked status item; the dropdown is placed next to it. */
    toggleServicesDropdown(anchor?: Element | null): void {
        const open = !this.snapshot.servicesDropdownOpen;
        this.commit({
            servicesDropdownOpen: open,
            serversDropdownOpen: false,
            tabListOpen: false,
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            servicesDropdownStyle: open ? this.anchorStyle(anchor) : {},
        });
    }

    toggleServersDropdown(anchor?: Element | null): void {
        const open = !this.snapshot.serversDropdownOpen;
        this.commit({
            serversDropdownOpen: open,
            tabListOpen: false,
            servicesDropdownOpen: false,
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            headerMenuOpen: false,
            serversDropdownStyle: open ? this.anchorStyle(anchor) : {},
        });
    }

    /**
     * The ⋮ button of the compact header: open or close the menu holding the
     * actions that do not fit (maximize, position, hide, close). `anchor` is
     * the button; the menu is placed next to it and focus moves into it.
     */
    toggleHeaderMenu(anchor?: HTMLElement | null): void {
        if (this.snapshot.headerMenuOpen) {
            this.closeHeaderMenu();
            return;
        }
        this.headerMenuAnchor = anchor ?? null;
        this.commit({
            headerMenuOpen: true,
            headerMenuStyle: anchor ? headerMenuAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport()) : {},
            contextMenu: { ...this.snapshot.contextMenu, visible: false },
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            themeListOpen: this.terminalThemeChosen,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
        });
        // The views render the menu on this change; focus its first item after that
        setTimeout(() => {
            if (this.snapshot.headerMenuOpen) this.openMenuElements()[0]?.focus();
        }, 0);
    }

    /** Close the ⋮ menu; with `restoreFocus`, focus goes back to its button (as on Escape). */
    closeHeaderMenu(restoreFocus = false): void {
        if (!this.snapshot.headerMenuOpen) return;
        const anchor = this.headerMenuAnchor;
        this.headerMenuAnchor = null;
        this.commit({ headerMenuOpen: false });
        if (restoreFocus) anchor?.focus();
    }

    /** Close the context menu and every dropdown. */
    closeMenus(): void {
        const s = this.snapshot;
        if (
            !s.contextMenu.visible &&
            !s.positionDropdownOpen &&
            !s.themeDropdownOpen &&
            !s.sendKeyMenuOpen &&
            !s.servicesDropdownOpen &&
            !s.serversDropdownOpen &&
            !s.headerMenuOpen &&
            !s.tabListOpen
        ) {
            return;
        }
        this.tabListAnchor = null;
        this.headerMenuAnchor = null;
        this.themeDropdownAnchor = null;
        this.sendKeyMenuAnchor = null;
        this.commit({
            contextMenu: { ...s.contextMenu, visible: false },
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            sendKeyMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
            headerMenuOpen: false,
        });
    }

    /* ─── Panel width (compact header) ──────────────────────── */

    /**
     * Follow the panel element's width (views pass their wrapper element, and
     * null on unmount): below `COMPACT_HEADER_BREAKPOINT` the header switches
     * to the ⋮ menu.
     */
    observePanelWidth(element: Element | null): void {
        if (element === this.observedPanel) return;
        this.widthObserver?.disconnect();
        this.widthObserver = undefined;
        this.observedPanel = element;
        if (!element) return;
        if (typeof ResizeObserver === 'undefined') {
            this.updatePanelWidth(element.getBoundingClientRect().width);
            return;
        }
        this.widthObserver = new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            this.updatePanelWidth(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
        });
        this.widthObserver.observe(element);
    }

    /**
     * The panel is `width` px wide. A width of 0 (hidden with `display: none`,
     * not laid out yet) keeps the current header.
     */
    updatePanelWidth(width: number): void {
        if (!(width > 0)) return;
        const compact = isCompactHeaderWidth(width);
        if (compact === this.snapshot.compactHeader) return;
        if (!compact) this.headerMenuAnchor = null;
        // Each header has its own theme picker (button or ⋮ menu): close the one that goes away
        this.commit(compact ? { compactHeader: true, themeDropdownOpen: false } : { compactHeader: false, headerMenuOpen: false });
    }

    /* ─── Send key (phones) ─────────────────────────────────── */

    /**
     * The Send key button (or "Send key" in the ⋮ menu): open or close the list
     * of combinations, next to `anchor`. It lists the keys of the full-screen
     * command running in the active pane first.
     */
    toggleSendKeyMenu(anchor?: HTMLElement | null): void {
        if (this.snapshot.sendKeyMenuOpen) {
            this.sendKeyMenuAnchor = null;
            this.commit({ sendKeyMenuOpen: false });
            return;
        }
        const processor = this.getEngine()?.getContext?.()?.contextProcessor;
        this.sendKeyMenuAnchor = anchor ?? null;
        this.headerMenuAnchor = null;
        this.commit({
            sendKeyMenuOpen: true,
            sendKeyMenuStyle: anchor ? headerMenuAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport()) : {},
            commandKeys: processor?.controls?.keys ?? [],
            commandName: processor?.command ?? '',
            contextMenu: { ...this.snapshot.contextMenu, visible: false },
            positionDropdownOpen: false,
            themeDropdownOpen: false,
            headerMenuOpen: false,
            servicesDropdownOpen: false,
            serversDropdownOpen: false,
            tabListOpen: false,
        });
        setTimeout(() => {
            if (this.snapshot.sendKeyMenuOpen) this.openMenuElements()[0]?.focus();
        }, 0);
    }

    /** "Send key" in the ⋮ menu: the ⋮ menu closes and the Send key menu opens from its button. */
    openSendKeyMenuFromHeaderMenu(): void {
        const anchor = this.headerMenuAnchor;
        this.closeHeaderMenu();
        if (this.snapshot.sendKeyMenuOpen) this.commit({ sendKeyMenuOpen: false });
        this.toggleSendKeyMenu(anchor);
    }

    /**
     * Send a combination from the Send key menu to the active terminal (a
     * command's key sends the data it reads). One without a key press ("Ctrl +
     * key") gives the next letter typed Ctrl. The menu closes and
     * the terminal gets the focus back, so the on-screen keyboard stays.
     */
    sendKey(key: CliSendKey | { data: string }): void {
        this.sendKeyMenuAnchor = null;
        if (this.snapshot.sendKeyMenuOpen) this.commit({ sendKeyMenuOpen: false });
        const engine = this.getEngine();
        const terminal = this.activeTerminal();
        if ('data' in key) {
            if (terminal) sendTerminalKey(terminal, { text: key.data });
        } else if (key.press) {
            this.ctrl.reset();
            if (terminal) sendTerminalKey(terminal, { press: key.press });
        } else {
            this.ctrl.arm();
        }
        engine?.focus();
    }

    private activeTerminal() {
        try {
            return this.getEngine()?.getTerminal();
        } catch {
            return undefined;
        }
    }

    /** Letters typed on the on-screen keyboard while the sticky Ctrl is on become Ctrl+<letter>. */
    private watchStickyCtrl(): void {
        if (this.stopStickyCtrl) return;
        this.stopStickyCtrl = applyStickyCtrlToKeyboard(this.ctrl, (target) => {
            if (!target || !this.ctrl.active) return undefined;
            for (const engine of this.allEngines()) {
                try {
                    const terminal = engine.getTerminal();
                    if (terminal?.textarea === target) return terminal;
                } catch {
                    /* destroyed */
                }
            }
            return undefined;
        });
    }

    private unwatchStickyCtrl(): void {
        this.stopStickyCtrl?.();
        this.stopStickyCtrl = undefined;
    }

    /* ─── Drag resizing ─────────────────────────────────────── */

    /** Pointer (mouse, touch or pen) down on the panel's resize bar. */
    startPanelResize(clientX: number, clientY: number): void {
        if (!this.snapshot.resizable || typeof document === 'undefined') return;
        // A floating panel has its own grip instead of an edge to pull
        if (this.snapshot.effectivePosition === 'floating') return;
        if (this.snapshot.collapsed) this.toggle();
        this.panelDrag = {
            startX: clientX,
            startY: clientY,
            startWidth: this.snapshot.width,
            startHeight: this.snapshot.height,
        };
        this.commit({ panelResizing: true });
        document.addEventListener('pointermove', this.onPanelResizeMove);
        document.addEventListener('pointerup', this.onPanelResizeEnd);
        document.addEventListener('pointercancel', this.onPanelResizeEnd);
    }

    /** Pointer down on the bare header of a floating panel: move it. */
    startFloatingMove(event: { clientX: number; clientY: number }): void {
        this.beginFloatingDrag('move', event);
    }

    /** Pointer down on the floating panel's bottom-right grip: resize it. */
    startFloatingResize(event: { clientX: number; clientY: number }): void {
        if (!this.snapshot.resizable || this.snapshot.collapsed) return;
        this.beginFloatingDrag('resize', event);
    }

    private beginFloatingDrag(mode: 'move' | 'resize', event: { clientX: number; clientY: number }): void {
        const s = this.snapshot;
        if (s.effectivePosition !== 'floating' || s.maximized || !s.floatingRect || typeof document === 'undefined') return;
        this.endFloatingDrag();
        this.floatingDrag = { mode, startX: event.clientX, startY: event.clientY, startRect: s.floatingRect };
        document.body.classList.add(FLOATING_DRAGGING_BODY_CLASS);
        this.commit({ floatingDragging: true });
        document.addEventListener('pointermove', this.onFloatingMove);
        document.addEventListener('pointerup', this.onFloatingEnd);
        document.addEventListener('pointercancel', this.onFloatingEnd);
    }

    private readonly onFloatingMove = (event: PointerEvent | MouseEvent): void => {
        const drag = this.floatingDrag;
        if (!drag) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        const fn = drag.mode === 'move' ? movedFloatingRect : resizedFloatingRect;
        this.internal.floatingRect = fn(drag.startRect, dx, dy, this.viewport());
        this.commit({});
    };

    private readonly onFloatingEnd = (): void => this.endFloatingDrag();

    private endFloatingDrag(): void {
        if (!this.floatingDrag) return;
        this.floatingDrag = undefined;
        document.body.classList.remove(FLOATING_DRAGGING_BODY_CLASS);
        document.removeEventListener('pointermove', this.onFloatingMove);
        document.removeEventListener('pointerup', this.onFloatingEnd);
        document.removeEventListener('pointercancel', this.onFloatingEnd);
        if (this.persistPosition && this.internal.floatingRect) savePanelFloatingRect(this.internal.floatingRect);
        this.commit({ floatingDragging: false });
    }

    /** Pointer down on the divider before pane `dividerIndex + 1` of a tab. */
    startPaneResize(
        tabId: number,
        dividerIndex: number,
        clientX: number,
        containerWidth: number,
        clientY?: number,
        containerHeight?: number,
    ): void {
        const tab = this.findTab(tabId);
        if (!tab || typeof document === 'undefined') return;
        const key = paneSizeKey(tab.direction);
        this.paneDrag = {
            tabId,
            dividerIndex,
            direction: tab.direction,
            startX: clientX,
            startY: clientY ?? 0,
            startSizes: tab.panes.map((p) => paneSize(p, tab.direction)),
            containerWidth: containerWidth > 0 ? containerWidth : 1,
            containerHeight: containerHeight !== undefined && containerHeight > 0 ? containerHeight : 1,
            hasY: clientY !== undefined,
        };
        this.commit({ paneResizing: true });
        document.body.classList.add(PANE_RESIZING_BODY_CLASS);
        if (tab.direction === 'column') document.body.classList.add(PANE_RESIZING_COLUMN_BODY_CLASS);
        document.addEventListener('pointermove', this.onPaneResizeMove);
        document.addEventListener('pointerup', this.onPaneResizeEnd);
        document.addEventListener('pointercancel', this.onPaneResizeEnd);
    }

    private readonly onPanelResizeMove = (event: PointerEvent | MouseEvent): void => {
        const drag = this.panelDrag;
        if (!drag) return;
        const size = resizedPanelSize(
            this.snapshot.effectivePosition,
            { width: drag.startWidth, height: drag.startHeight },
            event.clientX - drag.startX,
            event.clientY - drag.startY,
            this.viewport(),
        );
        if (size.width !== undefined) this.updateWidth(size.width);
        if (size.height !== undefined) this.updateHeight(size.height);
    };

    private readonly onPanelResizeEnd = (): void => this.endPanelResize();

    private endPanelResize(): void {
        if (!this.panelDrag) return;
        this.panelDrag = undefined;
        document.removeEventListener('pointermove', this.onPanelResizeMove);
        document.removeEventListener('pointerup', this.onPanelResizeEnd);
        document.removeEventListener('pointercancel', this.onPanelResizeEnd);
        this.commit({ panelResizing: false });
    }

    private readonly onPaneResizeMove = (event: PointerEvent | MouseEvent): void => {
        const drag = this.paneDrag;
        if (!drag) return;
        const tab = this.findTab(drag.tabId);
        if (!tab) return;
        const key = paneSizeKey(drag.direction);
        const deltaPercent =
            drag.direction === 'column'
                ? drag.hasY
                    ? ((event.clientY - drag.startY) / drag.containerHeight) * 100
                    : 0
                : ((event.clientX - drag.startX) / drag.containerWidth) * 100;
        const sizes = resizePaneWidths(drag.startSizes, drag.dividerIndex, deltaPercent);
        this.patchTab(tab.id, { panes: tab.panes.map((p, i) => ({ ...p, [key]: sizes[i] ?? paneSize(p, drag.direction) })) });
    };

    private readonly onPaneResizeEnd = (): void => this.endPaneResize();

    private endPaneResize(): void {
        if (!this.paneDrag) return;
        this.paneDrag = undefined;
        document.body.classList.remove(PANE_RESIZING_BODY_CLASS, PANE_RESIZING_COLUMN_BODY_CLASS);
        document.removeEventListener('pointermove', this.onPaneResizeMove);
        document.removeEventListener('pointerup', this.onPaneResizeEnd);
        document.removeEventListener('pointercancel', this.onPaneResizeEnd);
        this.commit({ paneResizing: false });
    }

    /* ─── Document listeners (outside click, Escape) ───────── */

    private readonly onDocumentClick = (): void => this.closeMenus();

    private readonly onDocumentKeydown = (event: KeyboardEvent): void => {
        const s = this.snapshot;
        if ((s.headerMenuOpen || s.themeDropdownOpen || s.sendKeyMenuOpen || s.tabListOpen) && this.moveMenuFocus(event)) return;
        if (event.key !== 'Escape') return;
        const restoreFocus = s.headerMenuOpen
            ? this.headerMenuAnchor
            : s.themeDropdownOpen
              ? this.themeDropdownAnchor
              : s.sendKeyMenuOpen
                ? this.sendKeyMenuAnchor
                : s.tabListOpen
                  ? this.tabListAnchor
                  : null;
        this.closeMenus();
        this.cancelRename();
        restoreFocus?.focus();
    };

    /** Items of the open ⋮ menu, theme picker or Send key menu. */
    private openMenuElements(): HTMLElement[] {
        if (typeof document === 'undefined') return [];
        const s = this.snapshot;
        const selector = s.headerMenuOpen
            ? HEADER_MENU_SELECTOR
            : s.sendKeyMenuOpen
              ? SEND_KEY_MENU_SELECTOR
              : s.tabListOpen
                ? TAB_LIST_SELECTOR
                : THEME_DROPDOWN_SELECTOR;
        const menu = document.querySelector(selector);
        return menu ? Array.from(menu.querySelectorAll<HTMLElement>(HEADER_MENU_ITEM_SELECTOR)) : [];
    }

    /** Arrow keys, Home and End move between the items of the ⋮ menu or the theme picker; Tab leaves and closes it. */
    private moveMenuFocus(event: KeyboardEvent): boolean {
        if (event.key === 'Tab') {
            this.closeMenus();
            return true;
        }
        const items = this.openMenuElements();
        if (items.length === 0) return false;
        const current = items.indexOf(document.activeElement as HTMLElement);
        let next: number;
        switch (event.key) {
            case 'ArrowDown':
                next = current < 0 ? 0 : (current + 1) % items.length;
                break;
            case 'ArrowUp':
                next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
                break;
            case 'Home':
                next = 0;
                break;
            case 'End':
                next = items.length - 1;
                break;
            default:
                return false;
        }
        event.preventDefault();
        items[next].focus();
        return true;
    }

    private syncDocumentListeners(): void {
        if (typeof document === 'undefined') return;
        const s = this.snapshot;
        const needed =
            s.contextMenu.visible ||
            s.positionDropdownOpen ||
            s.themeDropdownOpen ||
            s.sendKeyMenuOpen ||
            s.servicesDropdownOpen ||
            s.serversDropdownOpen ||
            s.headerMenuOpen ||
            s.tabListOpen ||
            s.tabs.some((t) => t.isEditing);
        if (needed && !this.documentListenersAttached) {
            document.addEventListener('click', this.onDocumentClick);
            document.addEventListener('keydown', this.onDocumentKeydown);
            this.documentListenersAttached = true;
        } else if (!needed && this.documentListenersAttached) {
            this.detachDocumentListeners();
        }
    }

    private detachDocumentListeners(): void {
        if (!this.documentListenersAttached) return;
        document.removeEventListener('click', this.onDocumentClick);
        document.removeEventListener('keydown', this.onDocumentKeydown);
        this.documentListenersAttached = false;
    }

    /* ─── Theme sync ────────────────────────────────────────── */

    /** Read the first terminal's theme (or use `theme`) and derive the panel colours from it. */
    syncThemeFromEngine(theme?: ITheme): void {
        if (this.pickingTheme) return;
        if (!theme) {
            const engine = (this.engines.values().next().value ?? this.allEngines()[0]) as CliEngine | undefined;
            theme = engine?.getTerminal().options.theme;
        }
        if (!theme) return;
        // The panel's own terminal theme keeps the panel's colors; a theme the user
        // applied with the `theme` command restyles the panel and shows in the picker
        const own = sameTerminalTheme(theme, this.resolvedTheme.terminal);
        const styles = own ? this.resolvedTheme.styles : derivePanelThemeStyles(theme);
        const themeChoice = own ? this.ownThemeChoice : terminalThemeChoice(theme, this.look);
        // Colors set with `theme set` (or imported) show in the Custom choice's color pickers
        let customColors = this.snapshot.customColors;
        if (!own) this.customTerminal = themeChoice === PANEL_CUSTOM_THEME ? theme : undefined;
        if (!own && themeChoice === PANEL_CUSTOM_THEME) {
            customColors = normalizePanelCustomColors(
                { background: theme.background, foreground: theme.foreground, accent: theme.cursor },
                customColors,
            );
        }
        // `data-theme` follows the chrome: a light terminal theme turns the panel light
        const scheme = own ? this.resolvedTheme.scheme : colorSchemeOf(theme.background);
        if (
            sameRecord(styles, this.snapshot.themeStyles) &&
            themeChoice === this.snapshot.themeChoice &&
            customColors === this.snapshot.customColors &&
            scheme === this.snapshot.scheme
        ) {
            return;
        }
        this.commit({ themeStyles: styles, themeChoice, customColors, scheme });
    }

    /**
     * Sync now and follow the first terminal's container: the `theme`
     * command restyles it, which re-derives the panel colours.
     * Engines are registered after they start, so their theme is set.
     */
    private startThemeSync(): void {
        this.syncThemeFromEngine();
        if (this.themeObserver || typeof MutationObserver === 'undefined') return;
        const container = this.rootElement?.querySelector('.terminal-container');
        if (!container) return;
        this.themeObserver = new MutationObserver(() => this.syncThemeFromEngine());
        this.themeObserver.observe(container, { attributes: true, attributeFilter: ['style'] });
    }

    /** The latest theme pick or load; an earlier one that finishes later is dropped. */
    private themeRequest = 0;

    /** The theme input resolved; a built-in theme whose chunk is still loading shows the colors cached from the last visit. */
    private resolveTheme(input: CliPanelThemeInput | undefined): CliResolvedPanelTheme {
        const cached = readThemeCache(this.look);
        const themes: Record<string, ITheme> = getBuiltInThemes();
        const named = typeof input === 'string' ? input : typeof input === 'object' ? input.terminal : undefined;
        const overlay = cached && cached.name === named && needsBuiltInThemes(named, this.look) ? { ...themes, [named as string]: cached.theme } : themes;
        return resolvePanelTheme(input, prefersDarkScheme(), overlay, this.look);
    }

    private applyTheme(): void {
        const resolved = this.resolveTheme(this.themeInput);
        this.resolvedTheme = resolved;
        const terminalTheme = this.themeInput === undefined ? undefined : resolved.terminal;
        const terminalChanged = !!terminalTheme && !sameTerminalTheme(terminalTheme, this.snapshot.terminalTheme);
        const themeStyles = this.themeInput === undefined ? {} : resolved.styles;
        this.commit({ themeStyles, scheme: resolved.scheme, terminalTheme, themeChoice: this.ownThemeChoice });
        if (terminalChanged) this.allEngines().forEach((engine) => engine.setTheme(terminalTheme!));
        if (this.followsTerminalTheme) this.syncThemeFromEngine();
    }

    /** Follow the system's light/dark setting while the theme is 'auto'. */
    private watchSystemScheme(): void {
        const follow = followsSystem(this.themeInput) && typeof window !== 'undefined' && !!window.matchMedia;
        if (follow && !this.schemeQuery) {
            this.schemeQuery = window.matchMedia(DARK_SCHEME_QUERY);
            this.schemeQuery.addEventListener?.('change', this.onSystemSchemeChange);
        } else if (!follow && this.schemeQuery) {
            this.schemeQuery.removeEventListener?.('change', this.onSystemSchemeChange);
            this.schemeQuery = undefined;
        }
    }

    private readonly onSystemSchemeChange = (): void => this.applyTheme();

    /** Registered engines, then those still starting (dropping the ones whose terminal is gone). */
    private allEngines(): CliEngine[] {
        for (const engine of Array.from(this.startingEngines)) {
            let connected = false;
            try {
                connected = !!engine.getTerminal()?.element?.isConnected;
            } catch {
                /* destroyed */
            }
            if (!connected) this.startingEngines.delete(engine);
        }
        return [...this.engines.values(), ...this.startingEngines];
    }

    /**
     * A terminal was created in the panel. Its engine registers only once it has
     * started, which waits for the modules to boot (and a first-run wizard to be
     * answered): theme it from now on.
     */
    private readonly onTerminalReady = (event: Event): void => {
        const engine = (event as CustomEvent<CliEngine>).detail;
        if (!engine || typeof engine.setTheme !== 'function') return;
        if (Array.from(this.engines.values()).includes(engine)) return;
        this.startingEngines.add(engine);
        if (this.snapshot.terminalTheme) engine.setTheme(this.snapshot.terminalTheme);
        if (this.followsTerminalTheme) this.startThemeSync();
    };

    /**
     * `theme reset` in a terminal: a theme picked in the theme picker is forgotten
     * and the panel returns to the host's theme, which the host is told when it is
     * one of the picker's choices.
     */
    private readonly onTerminalThemeReset = (): void => {
        if (themeKey(this.themeInput) === themeKey(this.hostTheme)) return;
        this.themeInput = this.hostTheme;
        this.customPicked = false;
        this.customTerminal = undefined;
        if (this.persistTheme) savePanelTheme(null);
        this.watchSystemScheme();
        this.applyTheme();
        this.applyAgainWhenThemesLoad(this.themeInput);
        if (this.followsTerminalTheme) this.startThemeSync();
        else this.stopThemeSync();
        const theme = themeChoiceOf(this.hostTheme);
        if (this.hostTheme !== undefined && theme) this.callbacks.onThemeChange?.({ theme, scheme: this.resolvedTheme.scheme });
    };

    /** A terminal in the panel changed theme: follow the first one. */
    private readonly onTerminalTheme = (event: Event): void => {
        if (!this.followsTerminalTheme) return;
        const first = this.rootElement?.querySelector('.terminal-container');
        if (event.target !== first) return;
        this.syncThemeFromEngine((event as CustomEvent<ITheme>).detail);
    };

    /**
     * A wheel over the panel chrome (header, icon strip, empty pane) would
     * scroll the page behind it; the terminals already keep their own wheel.
     */
    private readonly onPanelWheel = (event: Event): void => {
        const wheel = event as WheelEvent;
        const root = this.rootElement as unknown as Node | null;
        if (!root || canScrollWithin(wheel.target, root, wheel.deltaX, wheel.deltaY)) return;
        wheel.preventDefault();
    };

    /* ─── On-screen keyboard ────────────────────────────────── */

    /**
     * Phone browsers open the keyboard over the page and shrink only the visual
     * viewport; follow it so the panel stays above the keyboard.
     */
    private watchVisualViewport(): void {
        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        if (!vv || this.visualViewport) return;
        this.visualViewport = vv;
        vv.addEventListener('resize', this.onVisualViewportChange);
        vv.addEventListener('scroll', this.onVisualViewportChange);
    }

    private unwatchVisualViewport(): void {
        this.visualViewport?.removeEventListener('resize', this.onVisualViewportChange);
        this.visualViewport?.removeEventListener('scroll', this.onVisualViewportChange);
        this.visualViewport = undefined;
    }

    /** The window's size decides whether a floating panel fits and where its rectangle may be. */
    private watchWindow(): void {
        if (this.windowWatched || typeof window === 'undefined') return;
        this.windowWatched = true;
        window.addEventListener('resize', this.onWindowResize);
    }

    private unwatchWindow(): void {
        if (!this.windowWatched) return;
        this.windowWatched = false;
        window.removeEventListener('resize', this.onWindowResize);
    }

    private readonly onWindowResize = (): void => {
        // The stored rectangle stays as the user left it: the snapshot shows it clamped to the window
        if (this.snapshot.position !== 'floating') return;
        // Crossing the breakpoint changes between a window and a dock: a maximized panel is restored first
        if (this.snapshot.maximized && this.derive(this.snapshot).effectivePosition !== this.snapshot.effectivePosition) this.restore();
        this.commit({});
    };

    private readonly onVisualViewportChange = (): void => {
        const fields = visualViewportFields();
        const s = this.snapshot;
        if (fields.keyboardInset === s.keyboardInset && fields.visibleHeight === s.visibleHeight) return;
        this.commit(fields);
    };

    private stopThemeSync(): void {
        this.themeObserver?.disconnect();
        this.themeObserver = undefined;
    }

    /* ─── Internals ─────────────────────────────────────────── */

    private ensureInitialized(): void {
        if (this.snapshot.initialized) return;
        this.ensureStorage();
        this.commit({ initialized: true });
        const stored = this.restorable;
        this.restorable = null;
        if (stored) this.restoreTabs(stored);
        else this.freshTabId = this.createTab();
    }

    private updateCollapsed(value: boolean): void {
        this.internal.collapsed = value;
        this.commit({});
        this.callbacks.onCollapsedChange?.(value);
    }

    private updateHidden(value: boolean): void {
        this.internal.hidden = value;
        this.commit({});
        this.callbacks.onHiddenChange?.(value);
    }

    private updateMaximized(value: boolean): void {
        this.internal.maximized = value;
        this.commit({});
        this.callbacks.onMaximizedChange?.(value);
    }

    private updateHeight(value: number): void {
        this.internal.height = value;
        this.commit({});
        this.callbacks.onHeightChange?.(value);
    }

    private updateWidth(value: number): void {
        this.internal.width = value;
        this.commit({});
        this.callbacks.onWidthChange?.(value);
    }

    private updateActiveTabId(value: number): void {
        this.internal.activeTabId = value;
        this.commit({});
        this.tracker.setActiveTab(this.snapshot.activeTabId);
        this.callbacks.onActiveTabIdChange?.(value);
    }

    private findTab(tabId: number): CliPanelTab | undefined {
        return this.snapshot.tabs.find((t) => t.id === tabId);
    }

    private patchTab(tabId: number, patch: Partial<CliPanelTab>): void {
        this.commit({ tabs: this.snapshot.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)) });
    }

    /** Remove tabs without touching collapsed/initialized state. */
    private removeTabs(tabs: readonly CliPanelTab[]): void {
        if (tabs.length === 0) return;
        const ids = new Set(tabs.map((t) => t.id));
        // Highest index first: the reopens then pop them in their original order, each at its own index
        [...tabs]
            .map((t) => ({ t, index: this.snapshot.tabs.findIndex((o) => o.id === t.id) }))
            .sort((a, b) => b.index - a.index)
            .forEach(({ t, index }) => this.rememberClosed(t, index));
        this.freshTabId = undefined;
        tabs.forEach((t) => this.releaseTab(t));
        let statuses = this.snapshot.tabStatuses;
        ids.forEach((id) => (statuses = omit(statuses, id)));
        this.commit({ tabs: this.snapshot.tabs.filter((t) => !ids.has(t.id)), tabStatuses: statuses });
        tabs.forEach((t) => this.callbacks.onTabClosed?.({ tabId: t.id }));
    }

    private releaseTab(tab: CliPanelTab): void {
        tab.panes.forEach((p) => this.releasePane(p.id));
        this.tracker.unregisterTab(tab.id);
    }

    private releasePane(paneId: number): void {
        const engine = this.engines.get(paneId);
        if (!engine) return;
        this.engines.delete(paneId);
        this.tracker.unregisterPane(paneId);
        // The observed container may belong to this pane: follow the next terminal.
        if (this.themeObserver) {
            this.stopThemeSync();
            // Wait for the view to remove the closed pane's DOM first.
            setTimeout(() => {
                if (this.followsTerminalTheme && !this.themeObserver) this.startThemeSync();
            }, 0);
        }
        try {
            engine.destroy();
        } catch {
            /* already destroyed by the view */
        }
    }

    private focusPane(paneId: number): void {
        setTimeout(() => {
            // A double-click on a tab starts a rename after the click that
            // scheduled this focus; don't steal focus from the rename input.
            if (this.snapshot.tabs.some((t) => t.isEditing)) return;
            this.engines.get(paneId)?.focus();
        }, 0);
    }

    private anchorStyle(anchor?: Element | null): Record<string, string> {
        if (!anchor) return {};
        return dropdownAnchorStyle(anchor.getBoundingClientRect(), this.snapshot.effectivePosition, this.viewport());
    }

    private setTabStatus(tabId: number, status: CliPanelTabStatus): void {
        if (!this.findTab(tabId)) return;
        // A command that runs or has finished in the tab: the tab has been worked in (kept in memory only)
        if (status.executionState === 'running' || status.lastCommand) this.ranCommand.add(tabId);
        this.commit({ tabStatuses: { ...this.snapshot.tabStatuses, [tabId]: status } });
    }

    private configFields(config: CliPanelConfig) {
        return {
            closable: config.closable ?? true,
            resizable: config.resizable ?? true,
            hideable: config.hideable ?? true,
            hideAlignment: config.hideAlignment ?? 'center',
            syncTheme: config.syncTheme ?? false,
            themePicker: config.themePicker ?? true,
            sendKeys: config.sendKeys ?? true,
        };
    }

    /** Resolve controlled values and derived fields on top of a snapshot. */
    private derive(base: CliPanelSnapshot): CliPanelSnapshot {
        const c = this.controlled;
        const i = this.internal;
        const position = c.position ?? i.position;
        const viewport = this.viewport();
        // Too narrow for a window: docked at the bottom until the viewport is wide again
        const effectivePosition: CliPanelPosition = position === 'floating' && !isFloatingAllowed(viewport) ? 'bottom' : position;
        const maximized = c.maximized ?? i.maximized;
        // The on-screen keyboard covers the bottom of the page: the window stays in what is visible. The stored rectangle is not changed
        const visible = { width: viewport.width, height: Math.max(viewport.height - (base.keyboardInset || 0), 0) };
        const floatingRect =
            effectivePosition !== 'floating'
                ? undefined
                : maximized
                  ? { left: 0, top: 0, width: visible.width, height: visible.height }
                  : clampFloatingRect(i.floatingRect ?? defaultFloatingRect(visible, this.floatingSize), visible);
        const activeTabId = c.activeTabId ?? i.activeTabId;
        const global: CliPanelGlobalStatus = base.global;
        return {
            ...base,
            collapsed: c.collapsed ?? i.collapsed,
            hidden: c.hidden ?? i.hidden,
            maximized: c.maximized ?? i.maximized,
            height: c.height ?? i.height,
            width: c.width ?? i.width,
            position,
            effectivePosition,
            floatingRect,
            activeTabId,
            isHorizontal: isHorizontalPosition(effectivePosition),
            showStatusIndicators: !isHorizontalPosition(effectivePosition),
            closedTabCount: this.closedTabs.length,
            status: base.tabStatuses[activeTabId] ?? DEFAULT_TAB_STATUS,
            formattedUptime: formatUptime(global.uptime),
        };
    }

    private commit(patch: Partial<CliPanelSnapshot>): void {
        const before = this.snapshot;
        this.snapshot = this.derive({ ...this.snapshot, ...patch });
        // A layout waiting to be restored is not overwritten until the panel has opened
        if (this.persistTabs && this.storageResolved && !this.restorable && (before?.tabs !== this.snapshot.tabs || before?.activeTabId !== this.snapshot.activeTabId)) {
            this.scheduleTabsWrite();
        }
        this.syncDocumentListeners();
        for (const listener of Array.from(this.listeners)) listener();
    }
}

/** Storage ids of the live panels that were given no `panelId`. */
const liveDefaultSlots = new Set<string>();

/**
 * The shortcut key of an Alt chord. A printable ASCII `event.key` is the answer (so Option+5 typing `[` on a German
 * Mac is not Alt+5); only a non-ASCII character or a dead key (US Mac Option+1 → `¡`) falls back to the physical key.
 */
function shortcutKey(event: KeyboardEvent): string {
    const key = event.key ?? '';
    if (/^[\x20-\x7e]$/.test(key)) return key.toLowerCase();
    if (key === 'Dead' || /[^\x00-\x7f]/.test(key)) {
        const code = event.code ?? '';
        const digit = /^Digit([1-9])$/.exec(code);
        if (digit) return digit[1];
        if (code === 'KeyT') return 't';
        if (code === 'KeyW') return 'w';
        return '';
    }
    return key;
}

/** Focus is in a box the person types into (not the terminal's own input), or in a menu: panel shortcuts stay out. */
function isTextEntry(target: EventTarget | null): boolean {
    const element = target as Element | null;
    if (!element || typeof element.closest !== 'function') return false;
    if (element.closest('[role="menu"]')) return true;
    if (element.closest('[contenteditable]:not([contenteditable="false"])')) return true;
    const tag = element.tagName;
    if (tag === 'INPUT') return true;
    return tag === 'TEXTAREA' && !element.classList.contains('xterm-helper-textarea');
}

function omit<T>(record: Readonly<Record<number, T>>, key: number): Record<number, T> {
    if (!(key in record)) return record as Record<number, T>;
    const copy: Record<number, T> = { ...record };
    delete copy[key];
    return copy;
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}
