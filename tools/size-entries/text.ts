// Measured by tools/check-size.mjs: what a host that imports `textModule` loads before the first text command
// is used (the stubs; the commands and lodash are behind import()). cli-core is the host's own copy, not counted.
export { textModule } from '../../packages/plugins/text/src/public-api';
