// Measured by tools/check-size.mjs: what a host that imports `nanoModule` loads before the first nano command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { nanoModule } from '../../packages/plugins/nano/src/public-api';
