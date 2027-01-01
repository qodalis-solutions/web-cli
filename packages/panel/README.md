# @qodalis/cli-panel

The collapsible, tabbed and resizable terminal panel of [Qodalis CLI](https://cli.qodalis.com). The Angular, React and Vue wrappers (`CliPanel`) render it; it is a separate package so a host that shows only a terminal does not ship it.

## Install

```bash
npm install @qodalis/cli-panel
```

`@qodalis/cli` and `@qodalis/cli-core` are peer dependencies. The wrappers (`@qodalis/angular-cli`, `@qodalis/react-cli`, `@qodalis/vue-cli`) list this package as a peer dependency too.

## What it has

- `CliPanelController`: the framework-agnostic state machine (tabs, split panes, position, size, themes, status polling) the wrappers drive.
- The view helpers the wrappers share (`panelWrapperClass`, `headerMenuItems`, `contextMenuItems`, `statusIndicators`, `themeOptions`, ...) and the icons (`SvgIcon`, `CLOSE_ICON`, ...).
- The stylesheet `@qodalis/cli-panel/assets/cli-panel.css` (it was `@qodalis/cli/assets/cli-panel.css` before 3.0). The wrappers' all-in-one stylesheets already import it.

```ts
import '@qodalis/cli-panel/assets/cli-panel.css';
import { CliPanelController } from '@qodalis/cli-panel';
```

## Tabs

`CliPanelControllerOptions` takes `persistTabs`, `panelId` and `tabShortcuts`; the wrappers pass them on as props:

| Option | Default | What it does |
| --- | --- | --- |
| `persistTabs` | `false` | Restores the tabs (renamed titles, order, active tab, pane layout) after a reload, from `localStorage` under `qodalis-cli-panel:tabs:<panelId>`. Running commands and the scrollback are not kept. |
| `panelId` | `'default'` | Names the panel in storage keys, so several panels on one page keep their own tabs. Give each panel an id when there is more than one. |
| `tabShortcuts` | `true` | Keyboard shortcuts while focus is inside the panel. |

Shortcuts: `Alt+1`…`Alt+8` activate a tab, `Alt+9` the last one, `Alt+T` opens a tab, `Alt+W` closes the active one, `Alt+Shift+T` reopens the last closed tab (the last 10 are kept), `Alt+Shift+←`/`→` move the active tab. Tabs also drag to reorder, and when they do not fit the strip scrolls and a `⌄` button lists them all. The three options are read once, at mount.

```ts
const controller = new CliPanelController({
    persistTabs: true,
    panelId: 'main',
    tabShortcuts: true,
});
```

## License

MIT
