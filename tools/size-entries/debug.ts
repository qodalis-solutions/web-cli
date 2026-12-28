// Measured by tools/check-size.mjs: what a host that imports `debugModule` loads before the first debug command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { debugModule } from '../../packages/plugins/debug/src/public-api';
