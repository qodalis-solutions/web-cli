import { defineComponent, computed, inject, watch, PropType, h, onBeforeUnmount, shallowRef, VNode, Fragment } from 'vue';
import { ICliModule, CliPanelConfig, CliPanelPosition, ICliPanelRef } from '@qodalis/cli-core';
import {
    CliEngine,
    CliEngineOptions,
    mergeCliOptions,
    resolveCliHostConfig,
} from '@qodalis/cli';
import {
    CliPanelController,
    CliPanelSnapshot,
    CLOSE_GLYPH,
    CLOSE_ICON,
    HIDE_ICON,
    HIDE_TAB_TERMINAL_ICON,
    MAXIMIZE_ICON,
    MORE_ICON,
    PANEL_LABELS,
    panelBranding,
    RESTORE_ICON,
    SvgIcon,
    TERMINAL_ICON,
    collapseChevronIcon,
    contextMenuItems,
    contextMenuStyle,
    runSendKeyItem,
    sendKeyMenuItems,
    sendKeyMenuStyle,
    KEYBOARD_ICON,
    glowLineClass,
    handleRenameKey,
    headerMenuItemClass,
    headerMenuItems,
    headerMenuStyle,
    hideTabChevronIcon,
    hideTabPosition,
    joinClasses,
    openStatusDropdown,
    paneClass,
    paneStyle,
    panelTabClass,
    panelTabDotClass,
    floatingHeaderPointerDown,
    panelRootAttributes,
    showFloatingGrip,
    panelWrapperClass,
    panelWrapperStyle,
    panesContainerClass,
    panesContainerHeight,
    panesContainerWidth,
    positionIcon,
    positionOptions,
    runContextMenuAction,
    runHeaderMenuAction,
    runThemeOption,
    colorInputValue,
    PanelThemeOption,
    themeIcon,
    themeOptions,
    statusIndicators,
    scrollActiveTabIntoView,
    startTabDragFromEvent,
    tabOverflowView,
    watchTabStrip,
    svgAttrs,
    PanelStatusIndicator,
} from '@qodalis/cli-panel';
import { Cli } from './Cli';
import { CliConfigKey } from './CliConfigProvider';

export interface CliPanelOptions extends CliEngineOptions, CliPanelConfig {}

/** The methods exposed through a template ref. */
const PANEL_REF_METHODS: Array<keyof ICliPanelRef<CliEngine>> = [
    'open', 'collapse', 'toggleCollapse', 'hide', 'unhide', 'toggleHide', 'close',
    'maximize', 'restore', 'toggleMaximize', 'resize', 'setPosition', 'setTheme',
    'addTab', 'closeTab', 'selectTab', 'renameTab', 'splitPane', 'rotatePanes', 'closePane', 'getEngine', 'getState',
];

function icon(svg: SvgIcon, className?: string): VNode {
    return h('svg', { class: className, ...svgAttrs(svg) }, svg.shapes.map((shape) => h(shape.tag, shape.attrs)));
}

const stop = (e: Event) => e.stopPropagation();

export const CliPanel = defineComponent({
    name: 'CliPanel',
    props: {
        options: { type: Object as PropType<CliPanelOptions>, default: undefined },
        modules: { type: Array as PropType<ICliModule[]>, default: undefined },
        services: { type: Object as PropType<Record<string, any>>, default: undefined },
        /** Restore the tabs (renamed titles, order, active tab, pane layout) after a reload. Default `false`. */
        persistTabs: { type: Boolean, default: undefined },
        /** Names the panel in the keys of its stored tabs, so several panels on one page keep their own. */
        panelId: { type: String, default: undefined },
        /** Keyboard shortcuts for tabs while focus is inside the panel (Alt+1…9, Alt+T, Alt+W, ...). Default `true`. */
        tabShortcuts: { type: Boolean, default: undefined },
        onClose: { type: Function as PropType<() => void>, default: undefined },
        collapsed: { type: Boolean, default: undefined },
        hidden: { type: Boolean, default: undefined },
        maximized: { type: Boolean, default: undefined },
        activeTabId: { type: Number, default: undefined },
        position: { type: String as PropType<CliPanelPosition>, default: undefined },
        height: { type: Number, default: undefined },
        width: { type: Number, default: undefined },
        style: { type: Object as PropType<Record<string, string>>, default: undefined },
        class: { type: String, default: undefined },
    },
    emits: [
        'update:collapsed', 'update:hidden', 'update:maximized',
        'update:activeTabId', 'update:position', 'update:height', 'update:width',
        'close', 'tab-added', 'tab-closed', 'pane-split', 'pane-closed', 'theme-change',
    ],
    setup(props, { expose, emit }) {
        const config = inject(CliConfigKey, null);

        // Merge: local props override config context
        const mergedOptions = computed(() => mergeCliOptions<CliPanelOptions>(props.options, config?.options));
        // The panel's title and icon: the host's branding, or "CLI" with the terminal glyph
        const branding = computed(() => panelBranding(mergedOptions.value));
        // Every pane's engine gets the look the panel resolved, so one panel never mixes looks
        const paneOptions = computed(() => ({ ...mergedOptions.value, look: state.value.look }));
        const hostConfig = computed(() => resolveCliHostConfig(props, config));

        const controlled = () => ({
            collapsed: props.collapsed,
            hidden: props.hidden,
            maximized: props.maximized,
            activeTabId: props.activeTabId,
            position: props.position,
            height: props.height,
            width: props.width,
        });

        const controller = new CliPanelController({
            config: mergedOptions.value,
            persistTabs: props.persistTabs,
            panelId: props.panelId,
            tabShortcuts: props.tabShortcuts,
            controlled: controlled(),
            callbacks: {
                onCollapsedChange: (v) => emit('update:collapsed', v),
                onHiddenChange: (v) => emit('update:hidden', v),
                onMaximizedChange: (v) => emit('update:maximized', v),
                onActiveTabIdChange: (v) => emit('update:activeTabId', v),
                onPositionChange: (v) => emit('update:position', v),
                onThemeChange: (change) => emit('theme-change', change),
                onHeightChange: (v) => emit('update:height', v),
                onWidthChange: (v) => emit('update:width', v),
                onClose: () => {
                    emit('close');
                    props.onClose?.();
                },
                onTabAdded: (e) => emit('tab-added', e),
                onTabClosed: (e) => emit('tab-closed', e),
                onPaneSplit: (e) => emit('pane-split', e),
                onPaneClosed: (e) => emit('pane-closed', e),
            },
        });

        const state = shallowRef<CliPanelSnapshot>(controller.getSnapshot());
        const unsubscribe = controller.subscribe(() => {
            state.value = controller.getSnapshot();
        });

        watch(controlled, (values) => controller.setControlled(values));
        watch(mergedOptions, (options) => controller.setOptions(options));

        // The wrapper element: theme sync, and its width switches the header to the ⋮ menu.
        // It is replaced when the panel is closed and opened again.
        const root = shallowRef<HTMLElement | null>(null);
        watch(
            root,
            (element) => {
                controller.setRootElement(element);
                controller.observePanelWidth(element);
            },
            { flush: 'post' },
        );
        // The tab strip: the `⌄` button shows while the tabs do not fit it, and the active tab stays in view
        const tabStrip = shallowRef<HTMLElement | null>(null);
        watch(
            tabStrip,
            (element, _previous, onCleanup) => {
                if (element) onCleanup(watchTabStrip(controller, element));
            },
            { flush: 'post' },
        );
        watch(
            [tabStrip, () => state.value.activeTabId, () => state.value.tabs.length],
            () => scrollActiveTabIntoView(tabStrip.value),
            { flush: 'post' },
        );
        onBeforeUnmount(() => {
            unsubscribe();
            controller.destroy();
        });

        const exposed: Record<string, unknown> = {};
        for (const method of PANEL_REF_METHODS) {
            exposed[method] = (controller[method] as (...args: unknown[]) => unknown).bind(controller);
        }
        expose(exposed);

        /* ─── Render helpers ─────────────────────────────── */

        const onIndicatorClick = (e: MouseEvent, item: PanelStatusIndicator) => {
            if (item.stop) {
                // The compact item (side positions) has no room for the button
                e.stopPropagation();
                controller.stopCommand();
                return;
            }
            openDropdown(e, item.dropdown);
        };
        const openDropdown = (e: MouseEvent, dropdown?: 'services' | 'servers') => {
            if (!dropdown) return;
            e.stopPropagation();
            const anchor = e.currentTarget as Element;
            if (dropdown === 'services') controller.toggleServicesDropdown(anchor);
            else controller.toggleServersDropdown(anchor);
        };

        const renderHeader = (s: CliPanelSnapshot) => {
            const indicators = statusIndicators(s);
            return h('div', { class: 'cli-panel-header', onPointerdown: (e: PointerEvent) => floatingHeaderPointerDown(controller, s, e) }, [
                h(
                    'div',
                    {
                        class: 'cli-panel-resize-bar',
                        onPointerdown: (e: PointerEvent) => {
                            if (!s.resizable) return;
                            e.preventDefault();
                            controller.startPanelResize(e.clientX, e.clientY);
                        },
                    },
                    [h('div', { class: 'cli-panel-resize-grip' })],
                ),
                h('div', { class: 'cli-panel-header-content' }, [
                    h('p', { class: 'cli-panel-title' }, [
                        h('span', { class: 'cli-panel-title-icon' }, [
                            branding.value.iconUrl ? h('img', { src: branding.value.iconUrl, alt: '', class: 'cli-panel-brand-icon' }) : icon(TERMINAL_ICON),
                        ]),
                        h('span', { class: 'cli-panel-title-text' }, branding.value.title),
                    ]),
                    s.showStatusIndicators
                        ? h(
                              'div',
                              { class: 'cli-panel-status-indicators' },
                              indicators.map((item) =>
                                  h(
                                      'span',
                                      {
                                          key: item.key,
                                          class: joinClasses('cli-panel-status-item', item.itemClass),
                                          onClick: item.dropdown ? (e: MouseEvent) => openDropdown(e, item.dropdown) : undefined,
                                      },
                                      [
                                          item.dotClass ? h('span', { class: `cli-panel-status-dot ${item.dotClass}` }) : null,
                                          item.icon ? h('span', { class: joinClasses('cli-panel-status-icon', item.iconClass) }, item.icon) : null,
                                          h('span', { class: 'cli-panel-status-label' }, item.label),
                                          item.stop
                                              ? h(
                                                    'button',
                                                    {
                                                        type: 'button',
                                                        class: 'cli-panel-status-stop',
                                                        title: item.stop.title,
                                                        onClick: (e: MouseEvent) => {
                                                            e.stopPropagation();
                                                            controller.stopCommand();
                                                        },
                                                    },
                                                    item.stop.label,
                                                )
                                              : null,
                                      ],
                                  ),
                              ),
                          )
                        : null,
                    // Compact indicators for left/right positions (CSS controls visibility).
                    h(
                        'div',
                        { class: 'cli-panel-status-indicators-compact' },
                        indicators.map((item) =>
                            h(
                                'span',
                                {
                                    key: item.key,
                                    class: joinClasses('cli-panel-status-compact-item', item.compactClass),
                                    title: item.title,
                                    onClick: item.dropdown || item.stop ? (e: MouseEvent) => onIndicatorClick(e, item) : undefined,
                                },
                                [
                                    item.compactDotClass ? h('span', { class: item.compactDotClass }) : null,
                                    item.dotClass ? h('span', { class: `cli-panel-status-dot ${item.dotClass}` }) : null,
                                    item.icon ? h('span', { class: joinClasses('cli-panel-status-icon', item.iconClass) }, item.icon) : null,
                                ],
                            ),
                        ),
                    ),
                    s.compactHeader ? renderCompactActions(s) : h('div', { class: 'cli-panel-action-buttons' }, [
                        h('div', { class: 'cli-panel-btn-position-wrapper', onClick: stop }, [
                            h(
                                'button',
                                {
                                    class: 'cli-panel-btn cli-panel-btn-position',
                                    title: PANEL_LABELS.movePanel,
                                    onClick: (e: MouseEvent) => controller.togglePositionDropdown(e.currentTarget as HTMLElement),
                                },
                                [icon(positionIcon(s.position))],
                            ),
                            s.positionDropdownOpen
                                ? h(
                                      'div',
                                      { class: 'cli-panel-position-dropdown', style: s.positionDropdownStyle },
                                      positionOptions(s).map((opt) =>
                                          h(
                                              'button',
                                              { key: opt.position, class: opt.className, onClick: () => controller.setPosition(opt.position) },
                                              [icon(positionIcon(opt.position, 16)), opt.label],
                                          ),
                                      ),
                                  )
                                : null,
                        ]),
                        s.sendKeys
                            ? h(
                                  'button',
                                  {
                                      type: 'button',
                                      class: 'cli-panel-btn cli-panel-btn-send-key',
                                      title: s.ctrlModifier !== 'off' ? PANEL_LABELS.ctrlHeld : PANEL_LABELS.sendKey,
                                      'aria-label': PANEL_LABELS.sendKey,
                                      'aria-haspopup': 'menu',
                                      'aria-expanded': String(s.sendKeyMenuOpen),
                                      onPointerdown: (e: PointerEvent) => e.preventDefault(),
                                      onClick: (e: MouseEvent) => {
                                          e.stopPropagation();
                                          controller.toggleSendKeyMenu(e.currentTarget as HTMLElement);
                                      },
                                  },
                                  [icon(KEYBOARD_ICON)],
                              )
                            : null,
                        s.themePicker ? renderThemePicker(s) : null,
                        s.hideable
                            ? h('button', { class: 'cli-panel-btn cli-panel-btn-hide', title: PANEL_LABELS.hide, onClick: () => controller.hide() }, [icon(HIDE_ICON)])
                            : null,
                        h(
                            'button',
                            {
                                class: 'cli-panel-btn',
                                title: s.maximized ? PANEL_LABELS.restore : PANEL_LABELS.maximize,
                                disabled: s.collapsed,
                                onClick: () => controller.toggleMaximize(),
                            },
                            [icon(s.maximized ? RESTORE_ICON : MAXIMIZE_ICON)],
                        ),
                        renderCollapseButton(s),
                        s.closable
                            ? h('button', { class: 'cli-panel-btn cli-panel-btn-close', title: PANEL_LABELS.close, onClick: () => controller.close() }, [icon(CLOSE_ICON)])
                            : null,
                    ]),
                ]),
                h('div', { class: glowLineClass(s) }),
            ]);
        };

        const renderCollapseButton = (s: CliPanelSnapshot) => {
            const label = s.collapsed ? PANEL_LABELS.expand : PANEL_LABELS.collapse;
            return h(
                'button',
                { type: 'button', class: 'cli-panel-btn', title: label, 'aria-label': label, onClick: () => controller.toggle() },
                [icon(collapseChevronIcon(s.effectivePosition, s.collapsed))],
            );
        };

        /** Narrow panel: collapse/expand and a menu with the other actions. */
        const renderCompactActions = (s: CliPanelSnapshot) =>
            h('div', { class: 'cli-panel-action-buttons' }, [
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'cli-panel-btn cli-panel-btn-more',
                        title: PANEL_LABELS.moreActions,
                        'aria-label': PANEL_LABELS.moreActions,
                        'aria-haspopup': 'menu',
                        'aria-expanded': String(s.headerMenuOpen),
                        onClick: (e: MouseEvent) => {
                            e.stopPropagation();
                            controller.toggleHeaderMenu(e.currentTarget as HTMLElement);
                        },
                    },
                    [icon(MORE_ICON)],
                ),
                renderCollapseButton(s),
            ]);

        /** A color picker of the theme picker's Custom choice. */
        const renderColorRow = (key: string, className: string, label: string, color: NonNullable<PanelThemeOption['color']>) =>
            h('label', { key, class: className }, [
                h('span', label),
                h('input', {
                    type: 'color',
                    value: color.value,
                    onInput: (e: Event) => controller.setCustomThemeColor(color.key, colorInputValue(e)),
                }),
            ]);

        const renderThemePicker = (s: CliPanelSnapshot) =>
            h('div', { class: 'cli-panel-btn-theme-wrapper', onClick: stop }, [
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'cli-panel-btn cli-panel-btn-theme',
                        title: PANEL_LABELS.changeTheme,
                        'aria-label': PANEL_LABELS.changeTheme,
                        'aria-haspopup': 'menu',
                        'aria-expanded': String(s.themeDropdownOpen),
                        onClick: (e: MouseEvent) => controller.toggleThemeDropdown(e.currentTarget as HTMLElement),
                    },
                    [icon(themeIcon(s.scheme, 20))],
                ),
                s.themeDropdownOpen
                    ? h(
                          'div',
                          { class: 'cli-panel-theme-dropdown', role: 'menu', 'aria-label': PANEL_LABELS.theme, style: s.themeDropdownStyle },
                          themeOptions(s).flatMap((opt) => [
                              opt.separatorBefore ? h('div', { class: 'cli-panel-theme-dropdown-separator', role: 'separator' }) : null,
                              opt.color ? renderColorRow(opt.key, opt.className, opt.label, opt.color) : h(
                                  'button',
                                  {
                                      key: opt.key,
                                      type: 'button',
                                      class: opt.className,
                                      role: opt.theme ? 'menuitemradio' : 'menuitem',
                                      'aria-checked': opt.theme ? String(opt.checked) : undefined,
                                      'aria-expanded': opt.expanded === undefined ? undefined : String(opt.expanded),
                                      onClick: () => runThemeOption(controller, opt),
                                  },
                                  [icon(opt.icon), opt.label],
                              ),
                          ]),
                      )
                    : null,
            ]);

        const renderHeaderMenu = (s: CliPanelSnapshot) =>
            h(
                'div',
                { class: 'cli-panel-header-menu', role: 'menu', 'aria-label': PANEL_LABELS.moreActions, style: headerMenuStyle(s), onClick: stop },
                headerMenuItems(s).flatMap((item) => [
                    item.separatorBefore ? h('div', { class: 'cli-panel-header-menu-separator', role: 'separator' }) : null,
                    item.heading ? h('div', { class: 'cli-panel-header-menu-heading', role: 'presentation' }, item.heading) : null,
                    item.color ? renderColorRow(item.key, headerMenuItemClass(item), item.label, item.color) : h(
                        'button',
                        {
                            key: item.key,
                            type: 'button',
                            class: headerMenuItemClass(item),
                            role: item.role,
                            'aria-checked': item.role === 'menuitemradio' ? String(!!item.checked) : undefined,
                            'aria-expanded': item.expanded === undefined ? undefined : String(item.expanded),
                            disabled: item.disabled,
                            onClick: () => runHeaderMenuAction(controller, item),
                        },
                        [icon(item.icon), item.label],
                    ),
                ]),
            );

        const renderTabList = (s: CliPanelSnapshot) => {
            const overflow = tabOverflowView(s);
            return h(
                'div',
                { class: 'cli-panel-tabs-menu', role: 'menu', 'aria-label': overflow.label, style: overflow.style, onClick: stop },
                overflow.items.map((item) =>
                    h(
                        'button',
                        {
                            key: item.tabId,
                            type: 'button',
                            class: 'cli-panel-header-menu-item cli-panel-tabs-menu-item',
                            role: 'menuitemradio',
                            'aria-checked': String(item.active),
                            'aria-label': item.label,
                            onClick: () => controller.selectTabFromList(item.tabId),
                        },
                        [
                            h('span', { class: 'cli-panel-tabs-menu-mark', 'aria-hidden': 'true' }, item.active ? '●' : ''),
                            h('span', { class: 'cli-panel-tabs-menu-title' }, item.title),
                            item.running ? h('span', { class: 'cli-panel-tab-dot dot-running', 'aria-hidden': 'true' }) : null,
                        ],
                    ),
                ),
            );
        };

        const renderTabs = (s: CliPanelSnapshot) =>
            h('div', { class: 'cli-panel-tabs', ref: (el: unknown) => (tabStrip.value = el as HTMLElement | null) }, [
                h(
                    'ul',
                    { class: 'cli-panel-tab-list' },
                    s.tabs.map((tab) =>
                        h(
                            'li',
                            {
                                key: tab.id,
                                class: panelTabClass(s, tab),
                                onClick: () => controller.selectTab(tab.id),
                                onPointerdown: (e: PointerEvent) => startTabDragFromEvent(controller, tab.id, e),
                                onDblclick: () => controller.startRename(tab.id),
                                onContextmenu: (e: MouseEvent) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    controller.openContextMenu(tab.id, e.clientX, e.clientY);
                                },
                            },
                            tab.isEditing
                                ? [
                                      h('input', {
                                          class: 'cli-panel-tab-rename-input',
                                          type: 'text',
                                          value: tab.title,
                                          onVnodeMounted: (vnode: VNode) => {
                                              const input = vnode.el as HTMLInputElement;
                                              input.focus();
                                              input.select();
                                          },
                                          onKeydown: (e: KeyboardEvent) =>
                                              handleRenameKey(controller, tab.id, e.key, (e.target as HTMLInputElement).value),
                                          onBlur: (e: FocusEvent) => controller.commitRename(tab.id, (e.target as HTMLInputElement).value),
                                          onClick: stop,
                                          onDblclick: stop,
                                      }),
                                  ]
                                : [
                                      h('span', { class: panelTabDotClass(s, tab) }),
                                      h('span', { class: 'cli-panel-tab-title' }, tab.title),
                                      h(
                                          'button',
                                          {
                                              class: 'cli-panel-tab-close-btn',
                                              title: PANEL_LABELS.closeTab,
                                              onClick: (e: MouseEvent) => {
                                                  e.stopPropagation();
                                                  controller.closeTab(tab.id);
                                              },
                                          },
                                          CLOSE_GLYPH,
                                      ),
                                  ],
                        ),
                    ),
                ),
                h('button', { class: 'cli-panel-add-tab', title: PANEL_LABELS.newTerminal, onClick: () => controller.addTab() }, '+'),
                tabOverflowView(s).visible
                    ? h(
                          'button',
                          {
                              type: 'button',
                              class: 'cli-panel-tabs-more',
                              title: PANEL_LABELS.allTabs,
                              'aria-label': PANEL_LABELS.allTabs,
                              'aria-haspopup': 'menu',
                              'aria-expanded': String(s.tabListOpen),
                              onClick: (e: MouseEvent) => {
                                  e.stopPropagation();
                                  controller.toggleTabList(e.currentTarget as HTMLElement);
                              },
                          },
                          '⌄',
                      )
                    : null,
            ]);

        const renderSendKeyMenu = (s: CliPanelSnapshot) =>
            h(
                'div',
                { class: 'cli-panel-send-key-menu', role: 'menu', 'aria-label': PANEL_LABELS.sendKey, style: sendKeyMenuStyle(s), onClick: stop },
                sendKeyMenuItems(s).flatMap((item) => [
                    item.separatorBefore ? h('div', { class: 'cli-panel-send-key-separator', role: 'separator' }) : null,
                    item.heading ? h('div', { class: 'cli-panel-send-key-heading', role: 'presentation' }, item.heading) : null,
                    h(
                        'button',
                        {
                            key: item.id,
                            type: 'button',
                            class: 'cli-panel-send-key-item',
                            role: 'menuitem',
                            // A tap must not take the focus from the terminal: the keyboard stays open
                            onPointerdown: (e: PointerEvent) => e.preventDefault(),
                            onClick: () => runSendKeyItem(controller, item),
                        },
                        [h('kbd', item.label), h('span', item.description)],
                    ),
                ]),
            );

        const renderInstances = (s: CliPanelSnapshot) =>
            h(
                'div',
                { class: 'cli-panel-instances' },
                s.tabs.map((tab) =>
                    h('div', { key: tab.id, class: 'cli-panel-instance', style: { display: tab.id === s.activeTabId ? undefined : 'none' } }, [
                        h(
                            'div',
                            { class: panesContainerClass(s, tab) },
                            tab.panes.flatMap((pane, i) => [
                                i > 0
                                    ? h(
                                          'div',
                                          {
                                              key: `divider-${pane.id}`,
                                              class: 'cli-panel-pane-divider',
                                              onPointerdown: (e: PointerEvent) => {
                                                  e.preventDefault();
                                                  controller.startPaneResize(tab.id, i - 1, e.clientX, panesContainerWidth(e.target), e.clientY, panesContainerHeight(e.target));
                                              },
                                          },
                                          [h('div', { class: 'cli-panel-pane-divider-grip' })],
                                      )
                                    : null,
                                h(
                                    'div',
                                    {
                                        key: pane.id,
                                        class: paneClass(s, tab.id, pane.id),
                                        style: paneStyle(pane, tab.direction),
                                        onClick: () => controller.activatePane(tab.id, pane.id),
                                    },
                                    [
                                        tab.panes.length > 1
                                            ? h(
                                                  'button',
                                                  {
                                                      class: 'cli-panel-pane-close-btn',
                                                      title: PANEL_LABELS.closePane,
                                                      onClick: (e: MouseEvent) => {
                                                          e.stopPropagation();
                                                          controller.closePane(pane.id);
                                                      },
                                                  },
                                                  CLOSE_GLYPH,
                                              )
                                            : null,
                                        h(Cli, {
                                            options: paneOptions.value,
                                            modules: hostConfig.value.modules,
                                            services: hostConfig.value.services,
                                            snapshot: pane.snapshot,
                                            style: { height: '100%' },
                                            onReady: (engine: CliEngine) => controller.registerEngine(tab.id, pane.id, engine),
                                        }),
                                    ],
                                ),
                            ]),
                        ),
                    ]),
                ),
            );

        const renderContextMenu = (s: CliPanelSnapshot) =>
            h(
                'div',
                { class: 'cli-panel-context-menu', style: contextMenuStyle(s), onClick: stop },
                contextMenuItems(s).flatMap((item) => [
                    item.separatorBefore ? h('div', { class: 'cli-panel-context-menu-separator' }) : null,
                    h(
                        'button',
                        {
                            class: joinClasses('cli-panel-context-menu-item', item.destructive && 'destructive'),
                            disabled: item.disabled,
                            onClick: () => runContextMenuAction(controller, item.action),
                        },
                        item.label,
                    ),
                ]),
            );

        const renderStatusDropdown = (s: CliPanelSnapshot) => {
            const dropdown = openStatusDropdown(s);
            if (!dropdown) return null;
            return h('div', { class: 'cli-panel-services-dropdown', style: dropdown.style, onClick: stop }, [
                h('div', { class: 'cli-panel-services-dropdown-header' }, dropdown.header),
                h(
                    'div',
                    { class: 'cli-panel-services-dropdown-list' },
                    dropdown.rows.map((row) =>
                        h('div', { key: row.key, class: 'cli-panel-services-dropdown-item' }, [
                            h('span', { class: row.dotClass }),
                            h('div', { class: 'cli-panel-svc-info' }, [
                                h('span', { class: 'cli-panel-svc-name' }, row.name),
                                row.description ? h('span', { class: 'cli-panel-svc-desc' }, row.description) : null,
                            ]),
                            dropdown.kind === 'servers'
                                ? h('div', { class: 'cli-panel-srv-meta' }, [
                                      h('span', { class: 'cli-panel-svc-status' }, row.status),
                                      ...row.meta.map((m) => h('span', { key: m, class: 'cli-panel-svc-desc' }, m)),
                                  ])
                                : [
                                      h('span', { class: 'cli-panel-svc-status' }, row.status),
                                      row.stop
                                          ? h(
                                                'button',
                                                {
                                                    type: 'button',
                                                    class: 'cli-panel-svc-stop',
                                                    title: row.stop.title,
                                                    onClick: () => controller.killProcess(row.stop!.pid),
                                                },
                                                row.stop.label,
                                            )
                                          : null,
                                  ],
                        ]),
                    ),
                ),
                dropdown.rows.length === 0 ? h('div', { class: 'cli-panel-services-dropdown-empty' }, dropdown.emptyText) : null,
            ]);
        };

        /* ─── Render ─────────────────────────────────────── */

        return () => {
            const s = state.value;
            if (!s.visible) return null;

            return h(Fragment, [
                s.hidden
                    ? h(
                          'button',
                          {
                              class: 'cli-panel-hide-tab',
                              'data-position': hideTabPosition(s),
                              'data-hide-align': s.hideAlignment,
                              style: s.themeStyles,
                              title: PANEL_LABELS.showCli,
                              onClick: () => controller.unhide(),
                          },
                          [
                              branding.value.iconUrl
                                  ? h('img', { src: branding.value.iconUrl, alt: '', class: 'cli-panel-hide-tab-icon cli-panel-brand-icon' })
                                  : icon(HIDE_TAB_TERMINAL_ICON, 'cli-panel-hide-tab-icon'),
                              h('span', { class: 'cli-panel-hide-tab-label' }, branding.value.title),
                              icon(hideTabChevronIcon(hideTabPosition(s)), 'cli-panel-hide-tab-arrow'),
                          ],
                      )
                    : null,
                h(
                    'div',
                    {
                        ref: root,
                        class: panelWrapperClass(s, props.class),
                        style: { ...panelWrapperStyle(s), ...props.style },
                        ...panelRootAttributes(s),
                        'data-resizable': String(s.resizable),
                        'data-closable': String(s.closable),
                        'data-hideable': String(s.hideable),
                    },
                    [
                        renderHeader(s),
                        s.initialized
                            ? h('div', { class: 'cli-panel-content', style: s.collapsed ? { display: 'none' } : undefined }, [
                                  renderTabs(s),
                                  renderInstances(s),
                              ])
                            : null,
                        showFloatingGrip(s)
                            ? h('div', {
                                  class: 'cli-panel-floating-grip',
                                  onPointerdown: (e: PointerEvent) => {
                                      e.preventDefault();
                                      controller.startFloatingResize(e);
                                  },
                              })
                            : null,
                    ],
                ),
                s.contextMenu.visible ? renderContextMenu(s) : null,
                s.tabListOpen ? renderTabList(s) : null,
                s.headerMenuOpen ? renderHeaderMenu(s) : null,
                s.sendKeyMenuOpen ? renderSendKeyMenu(s) : null,
                renderStatusDropdown(s),
            ]);
        };
    },
});
