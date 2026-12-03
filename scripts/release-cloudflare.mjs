import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { smokeDemo } from './smoke.mjs';
import { recordRequest } from './http-evidence.mjs';
import { ROOT, WORKERS, assert, checkedProject, command, context, jsonFile, options, output, sha, summary, target, versionId, wrangler } from './release-common.mjs';

export async function activeVersion(environment, project = ROOT) {
  const response = await wrangler(['deployments', 'status', '--env', environment, '--name', WORKERS[environment], '--json'], { project, quiet: true });
  const status = JSON.parse(response.stdout.trim());
  assert(Array.isArray(status.versions) && status.versions.length === 1 && status.versions[0].percentage === 100, 'This demo requires one active Worker version at 100% traffic; stop instead of guessing a rollback target.');
  return {
    deploymentId: status.id,
    versionId: versionId(status.versions[0].version_id),
    createdAt: status.created_on || null,
    percentage: 100
  };
}

export async function healthySmoke(url, environment, release, prefix) {
  const attempts = [];
  // Preserve every attempt; tolerate bounded edge propagation, never invent success.
  for (let attempt = 1; attempt <= 8; attempt++) {
    const result = await smokeDemo({ url, expectedEnvironment: environment, expectedRelease: release });
    attempts.push({ attempt, ...result });
    await jsonFile(`${prefix}-attempts.json`, attempts);
    await jsonFile(`${prefix}.json`, result);
    console.log(`HTTPS smoke attempt ${attempt}: ${result.passed ? 'PASS' : 'FAIL'} ${url} release=${release}`);
    if (result.passed) return result;
    if (attempt < 8) await setTimeout(3000);
  }
  throw new Error(`Real HTTPS smoke failed after ${attempts.length} attempts; inspect ${prefix}.json. Deployment is not considered healthy.`);
}

async function expectedCheckout(project, release) {
  const result = await command('git', ['rev-parse', 'HEAD'], { cwd: project, quiet: true });
  assert(result.stdout.trim() === release, 'The checked-out source is not the exact release SHA. No deployment was attempted.');
}

async function deployVersion(environment, release, incident, project, log) {
  return wrangler([
    'deploy', '--env', environment, '--name', WORKERS[environment],
    '--var', `ENVIRONMENT:${environment}`,
    '--var', `RELEASE_ID:${release}`,
    '--var', `DEMO_INCIDENT:${incident}`,
    '--message', `IE104 ${incident === 'none' ? 'release' : 'disclosed incident drill'} ${release}`
  ], { project, log });
}

export async function deployHealthy({ environment, release, url, project = ROOT }) {
  sha(release);
  assert(environment in WORKERS, 'Select staging or production.');
  let endpoint = url ? target(url, environment) : null;
  const source = await checkedProject(project);
  await expectedCheckout(source, release);
  const record = { schemaVersion: 1, kind: 'actual-cloudflare-deployment', ...context(), environment, workerName: WORKERS[environment], releaseSha: release, url: endpoint, deploymentCompleted: false, smokePassed: false };
  const evidencePath = `evidence/${environment}-release.json`;
  await jsonFile(evidencePath, record);
  try {
    const deployed = await deployVersion(environment, release, 'none', source, `evidence/${environment}-deploy.txt`);
    record.deploymentCompleted = true;
    const matches = [...new Set(deployed.stdout.match(new RegExp(`https://${WORKERS[environment]}\\.[a-z0-9-]+\\.workers\\.dev\\b`, 'g')) || [])];
    assert(matches.length === 1, 'Wrangler did not report one unambiguous URL for the dedicated Worker. Inspect the actual deploy log; no hostname was guessed.');
    const observedUrl = target(matches[0], environment);
    assert(!endpoint || endpoint === observedUrl, 'Configured URL does not match the actual URL printed by Wrangler.');
    endpoint = observedUrl;
    record.url = endpoint;
    await output('url', endpoint);
    record.active = await activeVersion(environment, source);
    await jsonFile(evidencePath, record);
    await healthySmoke(endpoint, environment, release, `evidence/${environment}-smoke`);
    record.smokePassed = true;
    await summary(`### ${environment}: deployment and real HTTPS smoke passed\n\nWorker: \`${record.workerName}\`\n\nCommit: \`${release}\`\n\nCloudflare version: \`${record.active.versionId}\`\n\nURL: ${endpoint}`);
  } catch (error) {
    record.error = error.message;
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    await jsonFile(evidencePath, record);
  }
  return record;
}

export async function injectIncident({ release, url, expectedVersion, project = ROOT }) {
  sha(release);
  const endpoint = target(url, 'production');
  const source = await checkedProject(project);
  await expectedCheckout(source, release);
  await healthySmoke(endpoint, 'production', release, 'evidence/production-before-incident-smoke');
  const active = await activeVersion('production', source);
  assert(active.versionId === versionId(expectedVersion), 'Production version changed after the verified release artifact. No incident was injected.');
  const baseline = {
    schemaVersion: 1,
    kind: 'known-good-before-disclosed-incident',
    ...context(),
    workerName: WORKERS.production,
    environment: 'production',
    url: endpoint,
    releaseSha: release,
    knownGoodVersionId: active.versionId,
    knownGoodDeploymentId: active.deploymentId,
    healthyBeforeIncident: true,
    incidentVersionId: null,
    incident: 'quote-unavailable'
  };
  // Save before any mutation so the verified recovery target survives a failure.
  await jsonFile('evidence/known-good-production.json', baseline);
  try {
    await deployVersion('production', release, 'quote-unavailable', source, 'evidence/production-incident-deploy.txt');
    const incidentActive = await activeVersion('production', source);
    assert(incidentActive.versionId !== baseline.knownGoodVersionId, 'Incident deploy did not produce a different version.');
    baseline.incidentVersionId = incidentActive.versionId;
    baseline.incidentDeploymentId = incidentActive.deploymentId;
    baseline.incidentDeployedAt = new Date().toISOString();
    await jsonFile('evidence/known-good-production.json', baseline);
    const attempts = [];
    for (let attempt = 1; attempt <= 8; attempt++) {
      const health = await recordRequest(endpoint, '/api/health');
      const quote = await recordRequest(endpoint, '/api/quote', { method: 'POST', body: { price: 100000, discountPercent: 10 } });
      const ready = [health, quote].every(item => item.httpStatus === 503 && item.body?.environment === 'production' && item.body?.releaseId === release) && health.body?.status === 'degraded';
      attempts.push({ attempt, ready, health, quote });
      await jsonFile('evidence/production-incident-readiness.json', { passed: ready, attempts });
      if (ready) { baseline.incidentObservedAt = new Date().toISOString(); break; }
      if (attempt < 8) await setTimeout(3000);
    }
    assert(baseline.incidentObservedAt, 'Incident version was deployed but HTTP 503 was not confirmed in time. Use the captured version evidence to restore; do not claim a recorded incident.');
    console.log(`Known-good version: ${baseline.knownGoodVersionId}`);
    console.log(`Disclosed incident version: ${baseline.incidentVersionId}`);
    await summary(`### Deliberate incident on the dedicated seminar Worker\n\nKnown-good version: \`${baseline.knownGoodVersionId}\`\n\nIncident version: \`${baseline.incidentVersionId}\`\n\nSource commit is unchanged; the new version deliberately sets \`DEMO_INCIDENT=quote-unavailable\`. The following smoke step must report the real HTTP failure. Restore the captured known-good version using the rollback workflow.`);
  } catch (error) {
    baseline.error = error.message;
    throw error;
  } finally {
    await jsonFile('evidence/known-good-production.json', baseline);
  }
  return baseline;
}

export async function validateRecovery({ baselinePath, expectedVersion, expectedRelease, expectedIncidentRun, url, project = ROOT }) {
  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  const endpoint = target(url, 'production');
  versionId(expectedVersion);
  sha(expectedRelease);
  assert(baseline.kind === 'known-good-before-disclosed-incident' && baseline.healthyBeforeIncident === true, 'Artifact does not contain a healthy, observed pre-incident baseline.');
  assert(baseline.workerName === WORKERS.production && baseline.environment === 'production' && baseline.url === endpoint, 'Rollback artifact targets a different Worker or URL.');
  assert(baseline.releaseSha === expectedRelease && baseline.knownGoodVersionId === expectedVersion, 'Explicit rollback target does not match the incident evidence.');
  assert(baseline.runId === String(expectedIncidentRun) && baseline.repository === process.env.GITHUB_REPOSITORY, 'Rollback artifact does not match the verified incident run/repository.');
  versionId(baseline.incidentVersionId);
  const current = await activeVersion('production', project);
  assert(current.versionId === baseline.incidentVersionId, 'Production changed after the recorded incident. Stop instead of overwriting another deployment.');
  const observed = await recordRequest(endpoint, '/api/health');
  await jsonFile('evidence/production-before-rollback-http.json', observed);
  assert(observed.httpStatus === 503 && observed.body?.status === 'degraded' && observed.body?.environment === 'production' && observed.body?.releaseId === expectedRelease, 'The expected incident is not present at the live URL. No rollback was attempted.');
  return baseline;
}

export async function restoreVersion({ baseline, project = ROOT }) {
  const record = { schemaVersion: 1, kind: 'actual-cloudflare-rollback', ...context(), workerName: WORKERS.production, releaseSha: baseline.releaseSha, targetVersionId: baseline.knownGoodVersionId, incidentVersionId: baseline.incidentVersionId, incidentRunId: baseline.runId, rollbackCompleted: false, smokePassed: false };
  try {
    // Recheck immediately before mutation, including after waiting for a recording.
    const current = await activeVersion('production', project);
    assert(current.versionId === baseline.incidentVersionId, 'Production changed while preparing rollback. No traffic was changed.');
    await wrangler(['rollback', versionId(baseline.knownGoodVersionId), '--env', 'production', '--name', WORKERS.production, '--message', `IE104 restore verified version from incident run ${baseline.runId}`], { project, log: 'evidence/production-rollback.txt' });
    record.rollbackCompleted = true;
    record.active = await activeVersion('production', project);
    assert(record.active.versionId === baseline.knownGoodVersionId, 'Cloudflare does not report the requested restored version.');
    await healthySmoke(baseline.url, 'production', baseline.releaseSha, 'evidence/production-after-rollback-smoke');
    record.smokePassed = true;
    await summary(`### Actual rollback and recovery confirmed\n\nRestored version: \`${record.active.versionId}\`\n\nRestored source: \`${baseline.releaseSha}\`\n\nReal HTTPS smoke passed. This changes the deployment; it does not rewrite Git history or restore external database state.`);
  } catch (error) {
    record.error = error.message;
    throw error;
  } finally {
    record.finishedAt = new Date().toISOString();
    await jsonFile('evidence/production-rollback.json', record);
  }
  return record;
}

async function main() {
  const mode = process.argv[2];
  const args = options(process.argv.slice(3));
  if (mode === 'deploy') return deployHealthy({ environment: args.environment, release: args.sha, url: args.url, project: args.project || ROOT });
  if (mode === 'incident') return injectIncident({ release: args.sha, url: args.url, expectedVersion: args['expected-version'], project: args.project || ROOT });
  throw new Error('Use: release-cloudflare.mjs deploy --environment staging|production --sha SHA --url URL [--project directory], or incident --sha SHA --url URL.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
