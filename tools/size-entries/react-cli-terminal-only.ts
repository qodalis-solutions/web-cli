// Measured by tools/check-size.mjs: a React host that renders only the terminal. It imports `Cli` and nothing else
// from @qodalis/react-cli, so the panel (@qodalis/cli-panel) must tree-shake away; @qodalis/cli, @qodalis/cli-core and
// React are external, so the number is the wrapper's own code.
export { Cli } from '@qodalis/react-cli';
