// Measured by tools/check-size.mjs: everything a host that passes `fullPreset` downloads before the first command is
// used: the whole public API of @qodalis/cli (as the spec's 2.16 measurement took it) plus the nine command packages'
// stubs and the server's eager part. The commands are behind import() and are not counted. Unlike the stub entries,
// the packages are bundled here, not external.
export * from '@qodalis/cli';
export { fullPreset } from '../../packages/preset-full/src/public-api';
