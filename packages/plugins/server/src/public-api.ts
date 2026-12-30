/*
 * Public API Surface of server: the module, the version and the block renderer.
 * The classes (`CliServerManager`, the connection, the proxy processors, the command
 * processors, the output renderers) are the entry point `@qodalis/cli-server/internals` (src/internals.ts).
 */

export { serverModule } from './lib/module';
export { renderBlock, type BlockRenderEnv } from './lib/output/blocks';
export * from './lib/version';
