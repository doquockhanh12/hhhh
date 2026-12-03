// Managed local preview adapter. This executes the actual Worker fetch handler
// on Node.js; it is explicitly not the workerd runtime used in Cloudflare/CI.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import worker from '../src/worker.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const port = Number(option('--port') || process.env.PORT || 3000);
const host = option('--host') || '0.0.0.0';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be in 1..65535.');
if (!['127.0.0.1', '0.0.0.0', 'localhost', '::1'].includes(host)) throw new Error('Use a supported local --host address.');
const build = spawnSync(process.execPath, [resolve(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);
const assetsRoot = await realpath(resolve(root, 'dist/public'));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon' };
const assets = {
  async fetch(request) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed.', { status: 405, headers: { Allow: 'GET, HEAD' } });
    try {
      const pathname = decodeURIComponent(new URL(request.url).pathname);
      if (pathname.includes('\0') || pathname.split('/').some(part => part.startsWith('.'))) return new Response('Not found.', { status: 404 });
      const candidate = resolve(assetsRoot, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!candidate.startsWith(assetsRoot + sep)) return new Response('Not found.', { status: 404 });
      const actual = await realpath(candidate);
      if (!actual.startsWith(assetsRoot + sep) || !(await stat(actual)).isFile()) return new Response('Not found.', { status: 404 });
      const data = await readFile(actual);
      return new Response(request.method === 'HEAD' ? null : data, { status: 200, headers: { 'Content-Type': mime[extname(actual)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    } catch (error) {
      return new Response('Not found.', { status: error instanceof URIError ? 400 : 404 });
    }
  }
};
const env = {
  ENVIRONMENT: 'local',
  RELEASE_ID: process.env.RELEASE_ID || 'local',
  DEMO_INCIDENT: process.env.DEMO_INCIDENT || 'none',
  LOCAL_NODE_ADAPTER: '1',
  ASSETS: assets
};
const server = createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item);
      else if (value !== undefined) headers.set(name, value);
    }
    const options = { method: req.method, headers };
    if (!['GET', 'HEAD'].includes(req.method)) { options.body = Readable.toWeb(req); options.duplex = 'half'; }
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, options);
    const response = await worker.fetch(request, env);
    const outputHeaders = Object.fromEntries(response.headers);
    outputHeaders['X-Demo-Runtime'] = 'node-local-adapter';
    res.writeHead(response.status, outputHeaders);
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(`Local adapter request failed: ${error.name}`);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Demo-Runtime': 'node-local-adapter' });
    res.end(JSON.stringify({ error: { code: 'LOCAL_ADAPTER_ERROR', message: 'Local adapter could not handle the request.' } }));
  }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, host, () => {
  console.log(`Local Node adapter is serving Worker.fetch at ${host}:${port}.`);
  console.log(`Runtime: Node.js adapter (not workerd). Environment: local; release: ${env.RELEASE_ID}.`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
