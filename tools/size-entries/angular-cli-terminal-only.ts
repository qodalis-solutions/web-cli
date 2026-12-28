// Measured by tools/check-size.mjs (needs `nx build angular-cli`: it bundles the built fesm file). An Angular host that
// renders only the terminal imports `CliComponent` and nothing else, so the panel (@qodalis/cli-panel, not external
// here) must tree-shake away.
export { CliComponent } from '@qodalis/angular-cli';
