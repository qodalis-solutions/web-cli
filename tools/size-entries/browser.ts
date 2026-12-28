// Measured by tools/check-size.mjs: what a host that imports `browserModule` loads before the first browser command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { browserModule } from '../../packages/plugins/browser/src/public-api';
