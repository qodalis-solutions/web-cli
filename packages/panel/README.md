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

## License

MIT
