// Measured by tools/check-size.mjs: what a host that imports `htopModule` loads before the first htop command
// is used (the stubs; the commands are behind import()). cli-core is the host's own copy, not counted.
export { htopModule } from '../../packages/plugins/htop/src/public-api';
