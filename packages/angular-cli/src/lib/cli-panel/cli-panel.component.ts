import { NgStyle } from '@angular/common';
import { CliPanelIconComponent } from './cli-panel-icon.component';
import { CliComponent } from '../cli/cli.component';
import {
    AfterViewInit,
    ChangeDetectorRef,
    Component,
    ElementRef,
    EventEmitter,
    Input,
    NgZone,
    OnChanges,
    OnDestroy,
    OnInit,
    Output,
    QueryList,
    ViewChild,
    ViewChildren,
} from '@angular/core';
import {
    CliLook,
    CliPanelConfig,
    CliPanelPosition,
    CliPanelState,
    CliPanelPaneDirection,
    CliPanelThemeChange,
    CliPanelThemeInput,
    ICliModule,
    ICliPanelRef,
} from '@qodalis/cli-core';
import { CliEngine, CliEngineOptions } from '@qodalis/cli';
import {
    CliPanelController,
    CliPanelControlledState,
    CliPanelPane,
    CliPanelSnapshot,
    CliPanelTab,
    CLOSE_GLYPH,
    CLOSE_ICON,
    HIDE_ICON,
    HIDE_TAB_TERMINAL_ICON,
    MAXIMIZE_ICON,
    MORE_ICON,
    PANEL_LABELS,
    panelBranding,
    PanelContextMenuAction,
    PanelContextMenuItem,
    PanelHeaderMenuItem,
    PanelPositionOption,
    PanelThemeOption,
    PanelSendKeyItem,
    KEYBOARD_ICON,
    runSendKeyItem,
    sendKeyMenuItems,
    sendKeyMenuStyle,
    PanelStatusDropdown,
    PanelStatusIndicator,
    PanelTabOverflow,
    RESTORE_ICON,
    SvgIcon,
    TERMINAL_ICON,
    collapseChevronIcon,
    contextMenuItems,
    contextMenuStyle,
    glowLineClass,
    handleRenameKey,
    headerMenuItemClass,
    headerMenuItems,
    headerMenuStyle,
    hideTabChevronIcon,
    hideTabPosition,
    paneClass,
    panelTabClass,
    panelTabDotClass,
    floatingHeaderPointerDown,
    panelRootAttributes,
    showFloatingGrip,
    panelWrapperClass,
    panelWrapperStyle,
    paneStyle,
    panesContainerClass,
    panesContainerHeight,
    panesContainerWidth,
    openStatusDropdown,
    positionIcon,
    positionOptions,
    runContextMenuAction,
    runHeaderMenuAction,
    runThemeOption,
    colorInputValue,
    themeIcon,
    themeOptions,
    statusIndicators,
    scrollActiveTabIntoView,
    startTabDragFromEvent,
    tabOverflowView,
    watchTabStrip,
} from '@qodalis/cli-panel';
import { Subscription } from 'rxjs';

export type CliPanelOptions = CliEngineOptions & CliPanelConfig;

/** Everything the template renders, rebuilt once per controller change. */
interface PanelView {
    wrapperClass: string;
    showFloatingGrip: boolean;
    hideTabPosition: CliPanelPosition;
    rootAttributes: ReturnType<typeof panelRootAttributes>;
    wrapperStyle: Record<string, string>;
    indicators: PanelStatusIndicator[];
    positionOptions: Array<PanelPositionOption & { icon: SvgIcon }>;
    positionIcon: SvgIcon;
    themeOptions: PanelThemeOption[];
    themeIcon: SvgIcon;
    sendKeyMenuItems: PanelSendKeyItem[];
    sendKeyMenuStyle: Record<string, string>;
    collapseIcon: SvgIcon;
    hideTabArrowIcon: SvgIcon;
    maximizeIcon: SvgIcon;
    contextMenuItems: PanelContextMenuItem[];
    contextMenuStyle: Record<string, string>;
    headerMenuItems: PanelHeaderMenuItem[];
    headerMenuStyle: Record<string, string>;
    glowLineClass: string;
    panesContainerClass: string;
    statusDropdown: PanelStatusDropdown | null;
    tabOverflow: PanelTabOverflow;
}

const CONTROLLED_INPUTS: Array<keyof CliPanelControlledState> = [
    'collapsed', 'hidden', 'maximized', 'activeTabId', 'position', 'height', 'width',
];

/**
 * Collapsible, dockable panel with tabs and split panes of CLI terminals.
 * State and behaviour live in the framework-agnostic `CliPanelController`;
 * this component renders it.
 */
@Component({
    standalone: true,
    imports: [NgStyle, CliComponent, CliPanelIconComponent],
    selector: 'cli-panel',
    templateUrl: './cli-panel.component.html',
})
export class CliPanelComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy, ICliPanelRef<CliEngine> {
    /** The options for the CLI. */
    @Input() options?: CliPanelOptions;

    /** Optional list of CLI modules to register with each terminal pane. */
    @Input() modules?: ICliModule[];

    /** Restore the tabs (renamed titles, order, active tab, pane layout) after a reload. Default `false`. */
    @Input() persistTabs?: boolean;

    /** Names the panel in the keys of its stored tabs, so several panels on one page keep their own. */
    @Input() panelId?: string;

    /** Keyboard shortcuts for tabs while focus is inside the panel (Alt+1…9, Alt+T, Alt+W, ...). Default `true`. */
    @Input() tabShortcuts?: boolean;

    @Output() onClose = new EventEmitter<void>();

    // ── Bindable properties (hybrid controlled/uncontrolled) ──
    @Input() collapsed?: boolean;
    @Output() collapsedChange = new EventEmitter<boolean>();

    @Input() hidden?: boolean;
    @Output() hiddenChange = new EventEmitter<boolean>();

    @Input() maximized?: boolean;
    @Output() maximizedChange = new EventEmitter<boolean>();

    @Input() activeTabId?: number;
    @Output() activeTabIdChange = new EventEmitter<number>();

    @Input() position?: CliPanelPosition;
    @Output() positionChange = new EventEmitter<CliPanelPosition>();
    /** The user picked a theme in the panel's theme picker. */
    @Output() themeChange = new EventEmitter<CliPanelThemeChange>();

    @Input() height?: number;
    @Output() heightChange = new EventEmitter<number>();

    @Input() width?: number;
    @Output() widthChange = new EventEmitter<number>();

    // ── Structural events ──
    @Output() onTabAdded = new EventEmitter<{ tabId: number }>();
    @Output() onTabClosed = new EventEmitter<{ tabId: number }>();
    @Output() onPaneSplit = new EventEmitter<{ paneId: number; tabId: number }>();
    @Output() onPaneClosed = new EventEmitter<{ paneId: number }>();

    @ViewChildren('renameInput') renameInputs!: QueryList<ElementRef<HTMLInputElement>>;

    /** The panel element, whose width switches the header to the ⋮ menu. */
    @ViewChild('panelWrapper')
    set panelWrapper(ref: ElementRef<HTMLElement> | undefined) {
        this.zone.runOutsideAngular(() => this.controller?.observePanelWidth(ref?.nativeElement ?? null));
    }

    /** The tab strip, watched for overflow (the `⌄` button) while it exists. */
    @ViewChild('tabStrip')
    set tabStrip(ref: ElementRef<HTMLElement> | undefined) {
        this.stopWatchingStrip?.();
        this.stopWatchingStrip = undefined;
        this.stripElement = ref?.nativeElement ?? null;
        const strip = this.stripElement;
        if (strip && this.controller) {
            this.zone.runOutsideAngular(() => (this.stopWatchingStrip = watchTabStrip(this.controller, strip)));
        }
    }

    readonly labels = PANEL_LABELS;

    /** The panel's title and icon: the host's branding, or "CLI" with the terminal glyph. */
    get brand(): { title: string; iconUrl?: string } {
        return panelBranding(this.options);
    }
    readonly closeGlyph = CLOSE_GLYPH;
    readonly terminalIcon = TERMINAL_ICON;
    readonly hideTabIcon = HIDE_TAB_TERMINAL_ICON;
    readonly hideIcon = HIDE_ICON;
    readonly closeIcon = CLOSE_ICON;
    readonly moreIcon = MORE_ICON;

    controller!: CliPanelController;
    s!: CliPanelSnapshot;
    view!: PanelView;

    private unsubscribe?: () => void;
    private stripElement: HTMLElement | null = null;
    private stopWatchingStrip?: () => void;
    private renameInputsSub?: Subscription;

    constructor(
        private readonly elementRef: ElementRef<HTMLElement>,
        private readonly zone: NgZone,
        private readonly changeDetector: ChangeDetectorRef,
    ) {}

    ngOnInit(): void {
        this.controller = new CliPanelController({
            config: this.options,
            persistTabs: this.persistTabs,
            panelId: this.panelId,
            tabShortcuts: this.tabShortcuts,
            controlled: this.controlledValues(),
            callbacks: {
                onCollapsedChange: (v) => this.collapsedChange.emit(v),
                onHiddenChange: (v) => this.hiddenChange.emit(v),
                onMaximizedChange: (v) => this.maximizedChange.emit(v),
                onActiveTabIdChange: (v) => this.activeTabIdChange.emit(v),
                onPositionChange: (v) => this.positionChange.emit(v),
                onThemeChange: (change) => this.themeChange.emit(change),
                onHeightChange: (v) => this.heightChange.emit(v),
                onWidthChange: (v) => this.widthChange.emit(v),
                onClose: () => this.onClose.emit(),
                onTabAdded: (e) => this.onTabAdded.emit(e),
                onTabClosed: (e) => this.onTabClosed.emit(e),
                onPaneSplit: (e) => this.onPaneSplit.emit(e),
                onPaneClosed: (e) => this.onPaneClosed.emit(e),
            },
        });
        this.render(this.controller.getSnapshot());
        // Status polling runs outside Angular; only real changes re-enter the zone.
        // markForCheck also schedules change detection in zoneless apps.
        this.unsubscribe = this.controller.subscribe(() =>
            this.zone.run(() => {
                this.render(this.controller.getSnapshot());
                this.changeDetector.markForCheck();
            }),
        );
    }

    ngOnChanges(): void {
        if (!this.controller) return;
        this.controller.setControlled(this.controlledValues());
        this.controller.setOptions(this.options);
    }

    ngAfterViewInit(): void {
        this.controller.setRootElement(this.elementRef.nativeElement);
        this.renameInputsSub = this.renameInputs.changes.subscribe((inputs: QueryList<ElementRef<HTMLInputElement>>) => {
            const input = inputs.first?.nativeElement;
            input?.focus();
            input?.select();
        });
    }

    ngOnDestroy(): void {
        this.stopWatchingStrip?.();
        this.renameInputsSub?.unsubscribe();
        this.unsubscribe?.();
        this.controller?.destroy();
    }

    // ── Template handlers ──

    onPaneEngineReady(tabId: number, paneId: number, engine: CliEngine): void {
        this.zone.runOutsideAngular(() => this.controller.registerEngine(tabId, paneId, engine));
    }

    onTabPointerDown(event: PointerEvent, tab: CliPanelTab): void {
        this.zone.runOutsideAngular(() => startTabDragFromEvent(this.controller, tab.id, event));
    }

    onTabListToggle(event: MouseEvent): void {
        event.stopPropagation();
        this.controller.toggleTabList(event.currentTarget as HTMLElement);
    }

    onTabListSelect(tabId: number): void {
        this.controller.selectTabFromList(tabId);
    }

    onTabContextMenu(event: MouseEvent, tab: CliPanelTab): void {
        event.preventDefault();
        event.stopPropagation();
        this.controller.openContextMenu(tab.id, event.clientX, event.clientY);
    }

    onRenameKeydown(event: KeyboardEvent, tab: CliPanelTab): void {
        handleRenameKey(this.controller, tab.id, event.key, (event.target as HTMLInputElement).value);
    }

    onRenameBlur(event: FocusEvent, tab: CliPanelTab): void {
        if (tab.isEditing) this.controller.commitRename(tab.id, (event.target as HTMLInputElement).value);
    }

    onHeaderPointerDown(event: PointerEvent): void {
        floatingHeaderPointerDown(this.controller, this.s, event);
    }

    onFloatingResizeStart(event: PointerEvent): void {
        event.preventDefault();
        this.controller.startFloatingResize(event);
    }

    onPanelResizeStart(event: MouseEvent): void {
        if (!this.s.resizable) return;
        event.preventDefault();
        this.controller.startPanelResize(event.clientX, event.clientY);
    }

    /** The position menu opens next to the button that was pressed. */
    onTogglePositionDropdown(event: Event): void {
        this.controller.togglePositionDropdown(event.currentTarget as HTMLElement | null);
    }

    onPaneResizeStart(event: MouseEvent, tabId: number, dividerIndex: number): void {
        event.preventDefault();
        this.controller.startPaneResize(
            tabId,
            dividerIndex,
            event.clientX,
            panesContainerWidth(event.target),
            event.clientY,
            panesContainerHeight(event.target),
        );
    }

    /** The Stop button of a service in the dropdown: the dropdown stays open. */
    onStopService(event: MouseEvent, pid: number): void {
        event.stopPropagation();
        this.controller.killProcess(pid);
    }

    /** The Stop button of the running command. */
    onStopCommand(event: MouseEvent): void {
        event.stopPropagation();
        this.controller.stopCommand();
    }

    onIndicatorClick(event: MouseEvent, item: PanelStatusIndicator): void {
        if (item.stop) {
            // The compact item (side positions) has no room for the button
            event.stopPropagation();
            this.controller.stopCommand();
            return;
        }
        if (!item.dropdown) return;
        event.stopPropagation();
        const anchor = event.currentTarget as Element;
        if (item.dropdown === 'services') this.controller.toggleServicesDropdown(anchor);
        else this.controller.toggleServersDropdown(anchor);
    }

    /** The ⋮ button of the compact header. */
    onHeaderMenuToggle(event: MouseEvent): void {
        event.stopPropagation();
        this.controller.toggleHeaderMenu(event.currentTarget as HTMLElement);
    }

    readonly keyboardIcon = KEYBOARD_ICON;

    /** The Send key button of the header. */
    onSendKeyMenuToggle(event: MouseEvent): void {
        event.stopPropagation();
        this.controller.toggleSendKeyMenu(event.currentTarget as HTMLElement);
    }

    onSendKey(item: PanelSendKeyItem): void {
        runSendKeyItem(this.controller, item);
    }

    /** The theme button of the header. */
    onThemeDropdownToggle(event: MouseEvent): void {
        this.controller.toggleThemeDropdown(event.currentTarget as HTMLElement);
    }

    onThemeOption(option: PanelThemeOption): void {
        runThemeOption(this.controller, option);
    }

    /** A color picker of the theme picker's Custom choice. */
    onThemeColor(color: NonNullable<PanelThemeOption['color']>, event: Event): void {
        this.controller.setCustomThemeColor(color.key, colorInputValue(event));
    }

    onHeaderMenuAction(item: PanelHeaderMenuItem): void {
        runHeaderMenuAction(this.controller, item);
    }

    headerMenuItemClass(item: PanelHeaderMenuItem): string {
        return headerMenuItemClass(item);
    }

    onContextMenuAction(action: PanelContextMenuAction): void {
        runContextMenuAction(this.controller, action);
    }

    tabClass(tab: CliPanelTab): string {
        return panelTabClass(this.s, tab);
    }

    tabDotClass(tab: CliPanelTab): string {
        return panelTabDotClass(this.s, tab);
    }

    panesContainerClassFor(tab: CliPanelTab): string {
        return panesContainerClass(this.s, tab);
    }

    paneFlex(pane: CliPanelPane, tab: CliPanelTab): string {
        return paneStyle(pane, tab.direction)['flex'];
    }

    paneClass(tabId: number, paneId: number): string {
        return paneClass(this.s, tabId, paneId);
    }

    trackByTabId(_index: number, tab: CliPanelTab): number {
        return tab.id;
    }

    trackByPaneId(_index: number, pane: CliPanelPane): number {
        return pane.id;
    }

    trackByKey(_index: number, item: { key?: string; action?: string; position?: string }): string | undefined {
        return item.key ?? item.action ?? item.position;
    }

    // ── ICliPanelRef ──

    open(): void {
        this.controller.open();
    }
    collapse(): void {
        this.controller.collapse();
    }
    toggleCollapse(): void {
        this.controller.toggleCollapse();
    }
    hide(): void {
        this.controller.hide();
    }
    unhide(): void {
        this.controller.unhide();
    }
    toggleHide(): void {
        this.controller.toggleHide();
    }
    close(): void {
        this.controller.close();
    }
    maximize(): void {
        this.controller.maximize();
    }
    restore(): void {
        this.controller.restore();
    }
    toggleMaximize(): void {
        this.controller.toggleMaximize();
    }
    resize(dimensions: { height?: number; width?: number }): void {
        this.controller.resize(dimensions);
    }
    setPosition(position: CliPanelPosition): void {
        this.controller.setPosition(position);
    }

    setTheme(theme: CliPanelThemeInput | undefined): void {
        this.controller.setTheme(theme);
    }
    addTab(title?: string): number {
        return this.controller.addTab(title);
    }
    closeTab(tabId: number): void {
        this.controller.closeTab(tabId);
    }
    selectTab(tabId: number): void {
        this.controller.selectTab(tabId);
    }
    renameTab(tabId: number, title: string): void {
        this.controller.renameTab(tabId, title);
    }
    splitPane(tabId?: number, direction?: CliPanelPaneDirection): number {
        return this.controller.splitPane(tabId, direction);
    }
    rotatePanes(tabId?: number): void {
        this.controller.rotatePanes(tabId);
    }
    closePane(paneId: number): void {
        this.controller.closePane(paneId);
    }
    getEngine(paneId?: number): CliEngine | undefined {
        return this.controller.getEngine(paneId);
    }
    getState(): CliPanelState {
        return this.controller.getState();
    }

    private paneOptionsCache?: { options?: CliPanelOptions; look?: CliLook; value: CliPanelOptions };

    /** The options of every pane's engine: the host's, with the look the panel resolved, so one panel never mixes looks. */
    get paneOptions(): CliPanelOptions {
        const look = this.controller.getSnapshot().look;
        const cache = this.paneOptionsCache;
        if (cache && cache.options === this.options && cache.look === look) return cache.value;
        const value = { ...this.options, look } as CliPanelOptions;
        this.paneOptionsCache = { options: this.options, look, value };
        return value;
    }

    // ── Internals ──

    private controlledValues(): CliPanelControlledState {
        const values: CliPanelControlledState = {};
        for (const key of CONTROLLED_INPUTS) {
            (values as Record<string, unknown>)[key] = this[key];
        }
        return values;
    }

    private render(s: CliPanelSnapshot): void {
        const previous = this.s;
        this.s = s;
        if (previous && (previous.activeTabId !== s.activeTabId || previous.tabs.length !== s.tabs.length)) {
            // After the view drew the change
            setTimeout(() => scrollActiveTabIntoView(this.stripElement), 0);
        }
        this.view = {
            wrapperClass: panelWrapperClass(s),
            showFloatingGrip: showFloatingGrip(s),
            hideTabPosition: hideTabPosition(s),
            rootAttributes: panelRootAttributes(s),
            wrapperStyle: panelWrapperStyle(s),
            indicators: statusIndicators(s),
            positionOptions: positionOptions(s).map((opt) => ({ ...opt, icon: positionIcon(opt.position, 16) })),
            positionIcon: positionIcon(s.position),
            themeOptions: s.themeDropdownOpen ? themeOptions(s) : [],
            themeIcon: themeIcon(s.scheme, 20),
            sendKeyMenuItems: s.sendKeyMenuOpen ? sendKeyMenuItems(s) : [],
            sendKeyMenuStyle: sendKeyMenuStyle(s),
            collapseIcon: collapseChevronIcon(s.effectivePosition, s.collapsed),
            hideTabArrowIcon: hideTabChevronIcon(hideTabPosition(s)),
            maximizeIcon: s.maximized ? RESTORE_ICON : MAXIMIZE_ICON,
            contextMenuItems: contextMenuItems(s),
            contextMenuStyle: contextMenuStyle(s),
            headerMenuItems: s.headerMenuOpen ? headerMenuItems(s) : [],
            headerMenuStyle: headerMenuStyle(s),
            glowLineClass: glowLineClass(s),
            panesContainerClass: panesContainerClass(s),
            statusDropdown: openStatusDropdown(s),
            tabOverflow: tabOverflowView(s),
        };
    }
}
