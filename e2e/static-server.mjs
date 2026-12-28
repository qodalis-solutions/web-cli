// Tiny static server for the host smoke runs: node e2e/static-server.mjs <dir> <port> (falls back to index.html)
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const [dir, port] = [path.resolve(process.argv[2]), Number(process.argv[3])];
if (!existsSync(path.join(dir, 'index.html'))) {
    console.error(`static-server: ${dir} has no index.html: build that host first (npx nx build <app>)`);
    process.exit(1);
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2' };

createServer(async (req, res) => {
  try {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (file !== dir && !file.startsWith(dir + path.sep)) { res.writeHead(403).end(); return; }
    try {
        if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
        await stat(file);
    } catch {
        if (path.extname(file)) { res.writeHead(404).end('not found'); return; }
        file = path.join(dir, 'index.html');
    }
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
}).listen(port, '127.0.0.1');
