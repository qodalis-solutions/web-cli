// Measured by tools/check-size.mjs: what a host that imports `systemModule` loads before the first system command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { systemModule } from '../../packages/plugins/system/src/public-api';
