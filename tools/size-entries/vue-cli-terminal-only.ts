// Measured by tools/check-size.mjs: a Vue host that renders only the terminal. It imports `Cli` and nothing else from
// @qodalis/vue-cli, so the panel (@qodalis/cli-panel, not external here) must tree-shake away.
export { Cli } from '@qodalis/vue-cli';
