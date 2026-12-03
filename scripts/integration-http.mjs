// Real HTTP + workerd integration for GitHub CI/own machine, never the managed preview.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { recordRequest, saveEvidence } from './http-evidence.mjs';

if (process.env.SITES_MANAGED_LINUX_CONTAINER === '1') throw new Error('Managed preview uses the approved daemon. Run these real workerd HTTP integration tests in GitHub Actions or on your own machine.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.INTEGRATION_PORT || '8787');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('INTEGRATION_PORT must be in 1..65535.');
const release = process.env.EXPECTED_RELEASE_ID || 'integration-local';
const target = `http://127.0.0.1:${port}`;
const evidenceDir = resolve(root, 'evidence/integration');
await mkdir(evidenceDir, { recursive: true });
const build = spawnSync(process.execPath, [resolve(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);
const child = spawn(process.execPath, [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--var', 'ENVIRONMENT:local', '--var', `RELEASE_ID:${release}`, '--var', 'DEMO_INCIDENT:none'], {
  cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe']
});
let log = '';
let childFinished = false;
let launchError = null;
child.on('error', error => { launchError = error; childFinished = true; });
const exited = new Promise(resolveExit => child.on('close', code => { childFinished = true; resolveExit(code); }));
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk.toString()).slice(-250000); });
const startedAt = new Date().toISOString();
const records = [];
const checks = [];
let failure = null;
async function check(name, operation) {
  try { await operation(); checks.push({ name, pass: true }); console.log(`PASS ${name}`); }
  catch (error) { checks.push({ name, pass: false, error: error.message }); console.error(`FAIL ${name}: ${error.message}`); }
}
try {
  let ready = false;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (childFinished) throw launchError || new Error('Wrangler exited before becoming ready. See evidence/integration/wrangler.log.');
    try { const response = await fetch(`${target}/api/health`, { signal: AbortSignal.timeout(1000) }); if (response.status === 200) { ready = true; break; } } catch { /* Waiting for this specific child process. */ }
    await delay(500);
  }
  if (!ready) throw new Error('Wrangler local did not become ready within 90 seconds.');
  await check('Real workerd serves the HTML app', async () => {
    const response = await fetch(target);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(await response.text(), /IE104 Release Lab/);
  });
  await check('Browser business module matches the exact canonical source', async () => {
    const response = await fetch(`${target}/assets/quote.mjs`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), await readFile(resolve(root, 'src/quote.mjs'), 'utf8'));
  });
  const health = await recordRequest(target, '/api/health'); records.push(health);
  await check('Health identifies local workerd and the requested release', async () => {
    assert.equal(health.httpStatus, 200); assert.equal(health.body.status, 'ok'); assert.equal(health.body.environment, 'local'); assert.equal(health.body.releaseId, release);
  });
  const quote = await recordRequest(target, '/api/quote', { method: 'POST', body: { price: 100000, discountPercent: 10 } }); records.push(quote);
  await check('Real HTTP quote returns 90000', async () => { assert.equal(quote.httpStatus, 200); assert.equal(quote.body.quote.total, 90000); assert.equal(quote.body.releaseId, release); });
  const invalid = await recordRequest(target, '/api/quote', { method: 'POST', body: { price: -1, discountPercent: 10 } }); records.push(invalid);
  await check('Real HTTP validation returns 400 INVALID_PRICE', async () => { assert.equal(invalid.httpStatus, 400); assert.equal(invalid.body.error.code, 'INVALID_PRICE'); });
  const config = await recordRequest(target, '/api/config'); records.push(config);
  await check('Runtime is actual workerd rather than the Node preview adapter', async () => { assert.equal(config.httpStatus, 200); assert.equal(config.body.runtime, 'Cloudflare Workers'); assert.equal(config.body.environment, 'local'); });
  await check('Source files are not public assets', async () => { assert.equal((await fetch(`${target}/src/worker.mjs`)).status, 404); });
  await check('Unsupported API method returns 405', async () => { assert.equal((await fetch(`${target}/api/quote`)).status, 405); });
  await check('Malformed JSON returns 400', async () => { assert.equal((await fetch(`${target}/api/quote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' })).status, 400); });
} catch (error) {
  failure = { name: error.name, message: error.message };
  console.error(error.message);
} finally {
  if (!childFinished) child.kill('SIGTERM');
  await Promise.race([exited, delay(5000)]);
  if (!childFinished) { child.kill('SIGKILL'); await exited; }
  await writeFile(resolve(evidenceDir, 'wrangler.log'), log, 'utf8');
  const result = { schemaVersion: 1, kind: 'real-http-workerd-local-integration', target, runtime: 'workerd via Wrangler dev --local', startedAt, finishedAt: new Date().toISOString(), releaseId: release, passed: !failure && checks.length > 0 && checks.every(item => item.pass), failure, checks, requests: records };
  await saveEvidence(resolve(evidenceDir, 'results.json'), result);
  if (!result.passed) process.exitCode = 1;
}
