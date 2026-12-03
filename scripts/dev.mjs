import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const port = String(option('--port') || process.env.PORT || '3000');
const host = option('--host') || '0.0.0.0';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('PORT must be in 1..65535.');
if (!['127.0.0.1', '0.0.0.0', 'localhost', '::1'].includes(host)) throw new Error('Use a supported local --host address.');
const build = spawnSync(process.execPath, [resolve(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);
const cli = resolve(root, 'node_modules/wrangler/bin/wrangler.js');
// The managed preview daemon owns this process. Do not start an additional server.
const releaseId = process.env.RELEASE_ID || process.env.EXPECTED_RELEASE_ID || 'local';
const child = spawn(process.execPath, [cli, 'dev', '--local', '--ip', host, '--port', port, '--var', 'ENVIRONMENT:local', '--var', `RELEASE_ID:${releaseId}`, '--var', 'DEMO_INCIDENT:none'], { cwd: root, stdio: 'inherit', env: process.env });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code || 0; });
