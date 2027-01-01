# @qodalis/react-cli

React components for [Qodalis CLI](https://github.com/qodalis-solutions/web-cli): a web terminal extended through command modules.

[![npm](https://img.shields.io/npm/v/@qodalis/react-cli.svg)](https://www.npmjs.com/package/@qodalis/react-cli)
[![Build](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml/badge.svg?branch=develop)](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/react-cli @qodalis/cli-panel
```

`@qodalis/cli-panel` is a peer dependency of the wrapper: install it with the wrapper.

Works with React 18 and 19.

## Usage

```tsx
import '@qodalis/react-cli/styles.css';
import { Cli } from '@qodalis/react-cli';
import { guidModule } from '@qodalis/cli-guid';

export function App() {
    return (
        <Cli
            modules={[guidModule]}
            options={{ welcome: { message: 'Welcome to My App', show: 'daily' } }}
            style={{ height: '100vh' }}
        />
    );
}
```

`CliConfigProvider` shares `modules`, `options` and `services` with every terminal below it; props on a component override it:

```tsx
import { CliConfigProvider, CliPanel } from '@qodalis/react-cli';

<CliConfigProvider modules={[guidModule]}>
    <CliPanel options={{ position: 'bottom' }} />
</CliConfigProvider>;
```

### Themes

`theme` styles the panel and its terminals: `'dark'` (default), `'light'`, `'auto'` (follows the system), a terminal theme name such as `'dracula'`, or your own colors over a base palette. Pass your app's setting through and the panel follows it:

```tsx
<CliPanel options={{ theme: dark ? 'dark' : 'light' }} />
<CliPanel options={{ theme: { base: 'light', colors: { accent: '#0f766e' }, radius: '10px' } }} />
```

The panel's theme picker (Auto, Light, Dark, Custom colors and the terminal themes, in sync with the `theme` command) lets the reader choose; `onThemeChange` reports the pick as `{ theme, scheme }` so your app can follow, and `themePicker: false` hides it. On phones, the Send key menu (`sendKeys`) sends Ctrl, Esc, Tab and the arrows the on-screen keyboard lacks.

See [Panel themes](https://cli.qodalis.com/docs/configuration#panel-themes).

### Tabs

`persistTabs`, `panelId` and `tabShortcuts` are props of `CliPanel`, next to `options`:

| Input | Default | What it does |
| --- | --- | --- |
| `persistTabs` | `false` | Restores the tabs (renamed titles, order, active tab, pane layout) after a reload, from `localStorage` under `qodalis-cli-panel:tabs:<panelId>`. Running commands and the scrollback are not kept. |
| `panelId` | `'default'` | Names the panel in storage keys, so several panels on one page keep their own tabs. Give each panel an id when there is more than one. |
| `tabShortcuts` | `true` | Keyboard shortcuts while focus is inside the panel. |

Shortcuts: `Alt+1`…`Alt+8` activate a tab, `Alt+9` the last one, `Alt+T` opens a tab, `Alt+W` closes the active one, `Alt+Shift+T` reopens the last closed tab (the last 10 are kept), `Alt+Shift+←`/`→` move the active tab. Tabs also drag to reorder, and when they do not fit the strip scrolls and a `⌄` button lists them all. The three options are read once, at mount.

```tsx
<CliPanel persistTabs panelId="main" options={{ position: 'bottom' }} />
```

## Exports

| Export | Purpose |
| --- | --- |
| `Cli` | Terminal. Props: `modules`, `options`, `services`, `snapshot`, `onReady(engine)`, `style`, `className` |
| `CliPanel` | Panel docked to an edge of the page, with tabs and split panes. Props: `options` (`CliPanelOptions`), `modules`, `services`, `onClose`, plus controlled `collapsed`, `hidden`, `maximized`, `activeTabId`, `position`, `height`, `width` |
| `CliConfigProvider`, `useCliConfig` | Shared configuration for the terminals below it |
| `CliProvider`, `useCli` | Shares one engine instance between components |
| `useCliEngine` | Creates and manages a `CliEngine` on your own container element |
| `CliEngine`, `CliEngineOptions` | Re-exported from `@qodalis/cli` |

## Documentation

- [Getting started](https://cli.qodalis.com/docs/getting-started), [Configuration](https://cli.qodalis.com/docs/configuration), [Panel API](https://cli.qodalis.com/docs/panel-api)
- [Plugins](https://cli.qodalis.com/docs/plugins) and [creating a plugin](https://cli.qodalis.com/docs/create-plugin)
- [Migrating to 2.0](https://cli.qodalis.com/docs/migrations/v2)

## License

[MIT](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
