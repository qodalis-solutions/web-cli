// Measured by tools/check-size.mjs: what a host that imports `serverModule` loads before the first `server` or `ssh`
// command is used: the module, the server manager, the connections, the proxy processors, auth, the history redactor
// and the completion provider (the commands, the shell session and the output renderers are behind import()).
// cli-core is the host's own copy, not counted.
export { serverModule } from '../../packages/plugins/server/src/public-api';
