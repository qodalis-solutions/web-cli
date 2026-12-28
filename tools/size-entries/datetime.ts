// Measured by tools/check-size.mjs: what a host that imports `datetimeModule` loads before the first datetime command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { datetimeModule } from '../../packages/plugins/datetime/src/public-api';
