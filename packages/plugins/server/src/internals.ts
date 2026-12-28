/*
 * Entry point `@qodalis/cli-server/internals`: the classes that `@qodalis/cli` exported before 3.0
 * (the server manager, the connection, the proxy processors, the `server` and `ssh` commands,
 * the output renderers), for hosts and specs. Importing the module does not load them.
 */

export * from './lib/cli-server-connection';
export * from './lib/cli-server-health-monitor';
export * from './lib/cli-server-proxy-processor';
export * from './lib/cli-server-multi-proxy-processor';
export * from './lib/cli-server-manager';
export * from './lib/cli-server-auth.service';
export * from './lib/module';
export * from './lib/cli-server-command-processor';
export * from './lib/cli-ssh-command-processor';
export { runShellSession, type ShellSessionOptions, type ShellSessionTexts } from './lib/shell-session';
export { isValidSessionPath, sessionSocketPath, sessionDowngradeText } from './lib/session-block';
export * from './lib/linked/cli-linked-servers';
export * from './lib/linked/cli-web-crypto-secret-store';
export * from './lib/linked/cli-server-link-client';
export { restoreLinkedServers, linkedServersOf, secretStoreOf } from './lib/linked/cli-linked-servers-runtime';
export { formatBytes, formatDuration, formatCellPlain } from './lib/output/format';
export { ServerOutputRenderer, type ServerOutputRendererOptions } from './lib/output/live';
export { renderBlock, type BlockRenderEnv } from './lib/output/blocks';
export { askServerPrompt } from './lib/output/prompts';
export { openTablePager, pagerView, type TablePagerOptions } from './lib/output/pager';
