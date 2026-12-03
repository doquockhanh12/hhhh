import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { recordRequest } from './http-evidence.mjs';
import { smokeDemo } from './smoke.mjs';
import { WORKERS, WORKER_URLS, assert, context, github, jsonFile, options, output, repoPath, sha, summary, target, versionId } from './release-common.mjs';

function validVersion(value) {
  try { versionId(value); return true; } catch { return false; }
}

export async function waitForState({ environment, release, state = 'healthy', timeoutMs = 600000, prefix = 'evidence/remote-observation' }) {
  sha(release);
  assert(Object.hasOwn(WORKER_URLS, environment) && ['healthy', 'incident'].includes(state), 'Select a supported demo environment and observable state.');
  assert(Number.isInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 900000, 'Observation timeout must be 1000..900000 ms.');
  const url = target(WORKER_URLS[environment], environment);
  const startedAt = new Date().toISOString();
  const deadline = Date.now() + timeoutMs;
  const attempts = [];
  let last;
  do {
    const health = await recordRequest(url, '/api/health');
    const expectedStatus = state === 'healthy' ? 200 : 503;
    const identityMatches = health.httpStatus === expectedStatus && health.body?.status === (state === 'healthy' ? 'ok' : 'degraded') && health.body?.environment === environment && health.body?.releaseId === release && validVersion(health.body?.versionId);
    let smoke = null;
    let quote = null;
    let matched = false;
    if (identityMatches && state === 'healthy') {
      smoke = await smokeDemo({ url, expectedEnvironment: environment, expectedRelease: release });
      matched = smoke.passed && smoke.requests.every(item => item.body?.versionId === health.body.versionId);
      await jsonFile(`${prefix}-smoke.json`, smoke);
    } else if (identityMatches) {
      quote = await recordRequest(url, '/api/quote', { method: 'POST', body: { price: 100000, discountPercent: 10 } });
      matched = quote.httpStatus === 503 && quote.body?.error?.code === 'DEMO_UNAVAILABLE' && quote.body?.environment === environment && quote.body?.releaseId === release && quote.body?.versionId === health.body.versionId;
    }
    last = { attempt: attempts.length + 1, matched, health, quote, smoke };
    attempts.push(last);
    await jsonFile(`${prefix}.json`, { schemaVersion: 1, kind: 'real-http-native-release-observation', startedAt, finishedAt: new Date().toISOString(), url, environment, expectedRelease: release, expectedState: state, matched, attempts });
    console.log(`Remote observation ${last.attempt}: ${matched ? 'MATCH' : 'WAIT'} HTTP ${health.httpStatus ?? 'unreachable'} environment=${health.body?.environment || 'unknown'} release=${health.body?.releaseId || 'unknown'} version=${health.body?.versionId || 'unavailable'}`);
    if (matched) return { url, versionId: health.body.versionId, health, smoke, quote, observedAt: new Date().toISOString() };
    if (Date.now() < deadline) await setTimeout(Math.min(5000, Math.max(1, deadline - Date.now())));
  } while (Date.now() < deadline);
  throw new Error(`The real ${environment} URL did not reach ${state} with exact SHA ${release} and a valid runtime version ID before timeout. No deployment was performed by this observer.`);
}

export async function observeRelease({ environment, release, timeoutMs = 600000 }) {
  assert(Object.hasOwn(WORKER_URLS, environment), 'Select staging or production.');
  const record = { schemaVersion: 1, kind: 'actual-cloudflare-deployment', ...context(), environment, workerName: WORKERS[environment], releaseSha: sha(release), url: WORKER_URLS[environment], deployedBy: 'cloudflare-workers-builds', observedBy: 'github-actions', deploymentCompleted: false, smokePassed: false, note: 'GitHub only observes the live deployment. Cloudflare Workers Builds owns deployment; version ID comes from CF_VERSION_METADATA in actual HTTP responses.' };
  try {
    const observed = await waitForState({ environment, release, timeoutMs, prefix: `evidence/${environment}-observation` });
    record.deploymentCompleted = true;
    record.smokePassed = true;
    record.active = { versionId: observed.versionId, source: 'CF_VERSION_METADATA.id from live HTTP responses', deploymentId: null };
    record.observedHealthyAt = observed.observedAt;
    await output('url', observed.url);
    await output('version_id', observed.versionId);
    await summary(`### Native ${environment} deployment observed and smoke-tested\n\nURL: ${observed.url}\n\nExact source: \`${release}\`\n\nRuntime version: \`${observed.versionId}\`\n\nCloudflare Workers Builds deployed; this GitHub job only observed HTTPS responses and records browser evidence.`);
    return record;
  } catch (error) {
    record.error = error.message;
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    await jsonFile(`evidence/${environment}-release.json`, record);
  }
}

export async function recordingConfiguration() {
  assert(process.env.GITHUB_REPOSITORY === 'doquockhanh12/hhhh', 'This recording workflow is scoped to the user-approved seminar repository.');
  assert(process.env.GITHUB_EVENT_NAME === 'push' && /^refs\/heads\/demo\/record-[a-z0-9-]+$/.test(process.env.GITHUB_REF || ''), 'Recording requires a push to a dedicated demo/record-* branch.');
  const item = await github(`${repoPath()}/contents/.seminar/recording.json?ref=${sha(process.env.GITHUB_SHA)}`);
  assert(item.type === 'file' && item.encoding === 'base64' && item.size <= 4096, 'Missing or oversized recording manifest.');
  const manifest = JSON.parse(Buffer.from(item.content, 'base64').toString('utf8'));
  const keys = ['state', 'releaseSha', 'environment'];
  assert(manifest && typeof manifest === 'object' && !Array.isArray(manifest) && keys.every(key => Object.hasOwn(manifest, key)) && Object.keys(manifest).every(key => keys.includes(key)), 'Recording manifest must contain only state, releaseSha and environment.');
  assert(['healthy', 'incident', 'recovery'].includes(manifest.state) && Object.hasOwn(WORKER_URLS, manifest.environment), 'Unsupported recording state or environment.');
  sha(manifest.releaseSha);
  const branch = manifest.environment === 'production' ? 'main' : 'develop';
  const comparison = await github(`${repoPath()}/compare/${manifest.releaseSha}...${branch}`);
  assert(['ahead', 'identical'].includes(comparison.status), `Recorded release is not reachable from ${branch}.`);
  const url = target(WORKER_URLS[manifest.environment], manifest.environment);
  await jsonFile('evidence/recording-request.json', { schemaVersion: 1, kind: 'verified-recording-request', ...context(), manifest, url, note: 'This workflow has no Cloudflare credentials and performs no deploy, incident injection or rollback.' });
  await output('state', manifest.state);
  await output('release_sha', manifest.releaseSha);
  await output('environment', manifest.environment);
  await output('url', url);
  return { ...manifest, url };
}

async function main() {
  const mode = process.argv[2];
  const args = options(process.argv.slice(3));
  if (mode === 'release') return observeRelease({ environment: args.environment, release: args.sha, timeoutMs: Number(args['timeout-ms'] || 600000) });
  if (mode === 'recording-config') return recordingConfiguration();
  if (mode === 'state') return waitForState({ environment: args.environment, release: args.sha, state: args.state, timeoutMs: Number(args['timeout-ms'] || 120000), prefix: 'evidence/recording-before-browser' });
  throw new Error('Expected release, recording-config or state.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
