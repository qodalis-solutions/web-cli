# @qodalis/angular-cli

Angular components for [Qodalis CLI](https://github.com/qodalis-solutions/web-cli): a web terminal extended through command modules.

[![npm](https://img.shields.io/npm/v/@qodalis/angular-cli.svg)](https://www.npmjs.com/package/@qodalis/angular-cli)
[![Build](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml/badge.svg?branch=develop)](https://github.com/qodalis-solutions/web-cli/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)

## Install

```bash
npm install @qodalis/angular-cli @qodalis/cli-panel
```

`@qodalis/cli-panel` is a peer dependency of the wrapper: install it with the wrapper.

Requires Angular 22 or later; works with zoneless and zone.js change detection. Add the stylesheet to `angular.json` (it already imports the panel's stylesheet from `@qodalis/cli-panel`):

```json
"styles": ["node_modules/@qodalis/angular-cli/src/assets/styles.css"]
```

## Usage

Import `CliModule` and pass the modules (plugins or your own commands) to the component:

```typescript
import { Component } from '@angular/core';
import { CliModule } from '@qodalis/angular-cli';
import { ICliModule } from '@qodalis/cli-core';
import { guidModule } from '@qodalis/cli-guid';

@Component({
    selector: 'app-root',
    imports: [CliModule],
    template: `<cli [modules]="modules" [options]="options" height="100vh" />`,
})
export class AppComponent {
    modules: ICliModule[] = [guidModule];
    options = { welcome: { message: 'Welcome to My App', show: 'daily' as const } };
}
```

To register modules once for every `<cli>` and `<cli-panel>` in the app, provide them through DI instead:

```typescript
import { ApplicationConfig } from '@angular/core';
import { resolveCliModuleProvider } from '@qodalis/angular-cli';
import { guidModule } from '@qodalis/cli-guid';

export const appConfig: ApplicationConfig = {
    providers: [resolveCliModuleProvider(guidModule)],
};
```

## Terminal only

The components are standalone. A host that shows only a terminal imports `CliComponent` and does not load the panel (`@qodalis/cli-panel`):

```typescript
import { Component } from '@angular/core';
import { CliComponent } from '@qodalis/angular-cli';

@Component({
    selector: 'app-root',
    imports: [CliComponent],
    template: `<cli [options]="options" height="100vh" />`,
})
export class AppComponent {
    options = {};
}
```

`CliModule` also provides the default ping-server service (`resolveCliProviders()`). A standalone host gets the same by adding it to its providers; without it the commands that ping the server find no service:

```typescript
import { ApplicationConfig } from '@angular/core';
import { resolveCliProviders } from '@qodalis/angular-cli';

export const appConfig: ApplicationConfig = {
    providers: [resolveCliProviders()],
};
```

## Components

| Selector | Inputs | Outputs |
| --- | --- | --- |
| `<cli>` | `options`, `modules`, `height`, `snapshot` | `engineReady` (the `CliEngine`) |
| `<cli-panel>` | `options` (`CliPanelOptions`: `position`, `isCollapsed`, `isHidden`, `resizable`, ...), `modules`, `collapsed`, `hidden`, `maximized`, `activeTabId`, `position`, `height`, `width` | `onClose`, `collapsedChange`, `hiddenChange`, `maximizedChange`, `activeTabIdChange` |

`<cli-panel>` is a panel docked to an edge of the page (`'bottom' | 'top' | 'left' | 'right'`) with tabs and split panes.

`options.theme` styles the panel and its terminals: `'dark'` (default), `'light'`, `'auto'` (follows the system), a terminal theme name such as `'dracula'`, or your own colors over a base palette (`{ base: 'light', colors: { accent: '#0f766e' } }`). To follow your app's setting, pass a new `options` object when it changes, or call `setTheme(theme)` on the component. The panel's theme picker (Auto, Light, Dark, Custom colors and the terminal themes, in sync with the `theme` command) lets the reader choose; `(themeChange)` reports the pick as `{ theme, scheme }` so your app can follow, and `themePicker: false` hides it. On phones, the Send key menu (`sendKeys`) sends Ctrl, Esc, Tab and the arrows the on-screen keyboard lacks. See [Panel themes](https://cli.qodalis.com/docs/configuration#panel-themes).

### Tabs

`persistTabs`, `panelId` and `tabShortcuts` are inputs of `<cli-panel>`, next to `options`:

| Input | Default | What it does |
| --- | --- | --- |
| `persistTabs` | `false` | Restores the tabs (renamed titles, order, active tab, pane layout) after a reload, from `localStorage` under `qodalis-cli-panel:tabs:<panelId>`. Running commands and the scrollback are not kept. |
| `panelId` | `'default'` | Names the panel in storage keys, so several panels on one page keep their own tabs. Give each panel an id when there is more than one. |
| `tabShortcuts` | `true` | Keyboard shortcuts while focus is inside the panel. |

Shortcuts: `Alt+1`…`Alt+8` activate a tab, `Alt+9` the last one, `Alt+T` opens a tab, `Alt+W` closes the active one, `Alt+Shift+T` reopens the last closed tab (the last 10 are kept), `Alt+Shift+←`/`→` move the active tab. Tabs also drag to reorder, and when they do not fit the strip scrolls and a `⌄` button lists them all. The three options are read once, at mount.

```html
<cli-panel [persistTabs]="true" panelId="main" [options]="{ position: 'bottom' }" />
```

## Exports

| Export | Purpose |
| --- | --- |
| `CliModule` | Declares and exports `<cli>` and `<cli-panel>` |
| `CliComponent`, `CliPanelComponent`, `CliPanelOptions` | The components and panel options type |
| `resolveCliModuleProvider(module)` | Registers an `ICliModule` through DI |
| `CliEngine`, `CliEngineOptions` | Re-exported from `@qodalis/cli` |

## Documentation

- [Getting started](https://cli.qodalis.com/docs/getting-started), [Configuration](https://cli.qodalis.com/docs/configuration), [Panel API](https://cli.qodalis.com/docs/panel-api)
- [Plugins](https://cli.qodalis.com/docs/plugins) and [creating a plugin](https://cli.qodalis.com/docs/create-plugin)
- [Migrating to 2.0](https://cli.qodalis.com/docs/migrations/v2)
- Example app: [qodalis-cli-angular-example](https://github.com/qodalis-solutions/qodalis-cli-angular-example)

## License

[MIT](https://github.com/qodalis-solutions/web-cli/blob/main/LICENSE)
