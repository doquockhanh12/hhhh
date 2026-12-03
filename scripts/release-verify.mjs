import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { healthySmoke } from './release-cloudflare.mjs';
import { WORKERS, assert, context, github, jsonFile, options, output, repoPath, runId, sha, summary, target, versionId } from './release-common.mjs';

async function workflowRun(id, file, { successful = true } = {}) {
  runId(String(id));
  const base = repoPath();
  const [workflow, run] = await Promise.all([
    github(`${base}/actions/workflows/${file}`),
    github(`${base}/actions/runs/${id}`)
  ]);
  assert(run.workflow_id === workflow.id && run.path?.split('@')[0] === `.github/workflows/${file}`, 'Run belongs to a different workflow.');
  assert(run.repository?.full_name?.toLowerCase() === process.env.GITHUB_REPOSITORY.toLowerCase() && run.head_repository?.full_name?.toLowerCase() === process.env.GITHUB_REPOSITORY.toLowerCase(), 'Run belongs to a different repository or fork.');
  assert(run.status === 'completed', 'Referenced run is not complete.');
  if (successful) assert(run.conclusion === 'success', 'Referenced run did not finish green.');
  const jobs = await github(`${base}/actions/runs/${id}/jobs?filter=latest&per_page=100`);
  assert(jobs.total_count <= 100, 'Unexpectedly many jobs; stop instead of using incomplete verification.');
  return { run, jobs: jobs.jobs };
}

function successfulJob(jobs, name) {
  assert(jobs.some(job => job.name === name && job.status === 'completed' && job.conclusion === 'success'), `Required job ${name} did not finish green.`);
}

async function reachable(release, branch) {
  const comparison = await github(`${repoPath()}/compare/${release}...${branch}`);
  assert(['ahead', 'identical'].includes(comparison.status), `Candidate ${release} is not reachable from ${branch}.`);
}

export async function verifyPromotion({ release, stageRun }) {
  sha(release);
  assert(process.env.GITHUB_REF === 'refs/heads/main' && ['push', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME), 'Production promotion is permitted only from the main workflow ref.');
  if (process.env.GITHUB_EVENT_NAME === 'push') assert(release === process.env.GITHUB_SHA, 'Push promotion must use its exact main commit SHA.');
  const evidence = { schemaVersion: 1, kind: 'github-promotion-authorization', ...context(), candidateSha: release, passed: false };
  try {
    let id = stageRun;
    if (!id) {
      const results = await github(`${repoPath()}/actions/workflows/ci-staging.yml/runs?branch=develop&event=push&status=success&head_sha=${release}&per_page=100`);
      const run = results.workflow_runs.find(item => item.head_sha === release && item.head_branch === 'develop' && item.conclusion === 'success');
      assert(run, 'BLOCKED: no successful CI-and-staging push run exists for this exact SHA on develop. Initial main bootstrap does not deploy.');
      id = String(run.id);
    }
    const { run, jobs } = await workflowRun(id, 'ci-staging.yml');
    assert(run.event === 'push' && run.head_branch === 'develop' && run.head_sha === release, 'Staging evidence must be a successful push of this exact SHA on develop.');
    successfulJob(jobs, 'ci');
    successfulJob(jobs, 'deploy_staging');
    await Promise.all([reachable(release, 'main'), reachable(release, 'develop')]);
    evidence.stagingRunId = String(run.id);
    evidence.stagingRunAttempt = String(run.run_attempt);
    evidence.stagingRunUrl = run.html_url;
    evidence.checkedJobs = jobs.map(job => ({ name: job.name, conclusion: job.conclusion, url: job.html_url }));
    evidence.passed = true;
    await output('candidate_sha', release);
    await output('staging_run_id', run.id);
    await output('staging_run_attempt', run.run_attempt);
    await summary(`### GitHub release gate passed\n\nExact candidate: \`${release}\`\n\nSuccessful staging run: ${run.html_url}\n\nThe next gate checks the downloaded release metadata and the current live staging API.`);
  } catch (error) {
    evidence.error = error.message;
    throw error;
  } finally {
    await jsonFile('evidence/promotion-gate.json', evidence);
  }
  return evidence;
}

export async function releaseMetadata({ file, environment, release, sourceRun, smoke = false }) {
  sha(release);
  runId(String(sourceRun));
  const record = JSON.parse(await readFile(file, 'utf8'));
  assert(record.kind === 'actual-cloudflare-deployment' && record.deploymentCompleted === true && record.smokePassed === true, 'Artifact is not a successfully deployed, smoke-tested release.');
  assert(record.environment === environment && record.workerName === WORKERS[environment], 'Release metadata names a different environment or Worker.');
  assert(record.repository === process.env.GITHUB_REPOSITORY && record.runId === String(sourceRun) && record.releaseSha === release, 'Artifact repository, run or commit does not match the verified release.');
  const url = target(record.url, environment);
  versionId(record.active?.versionId);
  if (smoke) await healthySmoke(url, environment, release, `evidence/${environment}-promotion-smoke`);
  await output('url', url);
  await output('release_sha', release);
  await output('version_id', record.active.versionId);
  return record;
}

async function manifestFromEvent(operation) {
  let manifest;
  if (process.env.GITHUB_EVENT_NAME === 'push') {
    assert(process.env.GITHUB_REF === `refs/heads/demo/production-${operation}`, 'Wrong branch for the requested demo operation.');
    const item = await github(`${repoPath()}/contents/.seminar/operation.json?ref=${sha(process.env.GITHUB_SHA)}`);
    assert(item.type === 'file' && item.encoding === 'base64' && item.size <= 8192, 'Missing or oversized .seminar/operation.json.');
    manifest = JSON.parse(Buffer.from(item.content, 'base64').toString('utf8'));
  } else {
    assert(process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_REF === 'refs/heads/main', 'Dispatch this operation only from main.');
    manifest = {
      operation,
      releaseSha: process.env.INPUT_RELEASE_SHA,
      ...(operation === 'incident' ? { productionRunId: process.env.INPUT_PRODUCTION_RUN_ID } : { incidentRunId: process.env.INPUT_INCIDENT_RUN_ID, knownGoodVersionId: process.env.INPUT_KNOWN_GOOD_VERSION_ID })
    };
  }
  assert(manifest && typeof manifest === 'object' && !Array.isArray(manifest) && manifest.operation === operation, 'Operation manifest does not match this workflow.');
  const allowed = operation === 'incident' ? ['operation', 'releaseSha', 'productionRunId'] : ['operation', 'releaseSha', 'incidentRunId', 'knownGoodVersionId'];
  assert(Object.keys(manifest).every(key => allowed.includes(key)) && allowed.every(key => Object.hasOwn(manifest, key)), 'Operation manifest has unexpected or missing fields.');
  sha(manifest.releaseSha);
  return manifest;
}

export async function verifyOperation(operation) {
  assert(['incident', 'rollback'].includes(operation), 'Unknown operation.');
  const manifest = await manifestFromEvent(operation);
  await reachable(manifest.releaseSha, 'main');
  let source;
  if (operation === 'incident') {
    runId(manifest.productionRunId);
    source = await workflowRun(manifest.productionRunId, 'production.yml');
    assert(source.run.head_branch === 'main' && ['push', 'workflow_dispatch'].includes(source.run.event), 'Production evidence did not run from main.');
    successfulJob(source.jobs, 'verify_release');
    successfulJob(source.jobs, 'deploy_production');
    await output('source_run_id', manifest.productionRunId);
  } else {
    runId(manifest.incidentRunId);
    versionId(manifest.knownGoodVersionId);
    source = await workflowRun(manifest.incidentRunId, 'incident.yml', { successful: false });
    assert(['failure', 'success'].includes(source.run.conclusion), 'Incident run was cancelled or did not finish.');
    assert((source.run.event === 'push' && source.run.head_branch === 'demo/production-incident') || (source.run.event === 'workflow_dispatch' && source.run.head_branch === 'main'), 'Referenced incident did not use an authorized demo trigger.');
    const incidentJob = source.jobs.find(job => job.name === 'incident');
    // The step can fail AFTER a remote mutation (for example readiness timeout).
    // The downloaded baseline and live version checks decide whether recovery is safe.
    assert(incidentJob?.steps?.some(step => step.name === 'Deploy the disclosed incident and capture the known-good version' && ['success', 'failure'].includes(step.conclusion)), 'Referenced run did not attempt the incident deployment step.');
    await output('source_run_id', manifest.incidentRunId);
    await output('known_good_version_id', manifest.knownGoodVersionId);
  }
  await output('source_run_attempt', source.run.run_attempt);
  await output('release_sha', manifest.releaseSha);
  await jsonFile('evidence/operation-authorization.json', { schemaVersion: 1, kind: 'verified-demo-operation', ...context(), manifest, sourceRun: { id: String(source.run.id), attempt: source.run.run_attempt, url: source.run.html_url, conclusion: source.run.conclusion }, note: 'The live Worker state and captured version are checked again before mutation.' });
  return manifest;
}

export async function recoveryMetadata({ file, release, sourceRun, expectedVersion }) {
  sha(release);
  runId(String(sourceRun));
  versionId(expectedVersion);
  const record = JSON.parse(await readFile(file, 'utf8'));
  assert(record.kind === 'known-good-before-disclosed-incident' && record.healthyBeforeIncident === true, 'Artifact is not an observed healthy pre-incident baseline.');
  assert(record.environment === 'production' && record.workerName === WORKERS.production && record.repository === process.env.GITHUB_REPOSITORY, 'Rollback artifact names another Worker or repository.');
  assert(record.runId === String(sourceRun) && record.releaseSha === release && record.knownGoodVersionId === expectedVersion, 'Explicit rollback input does not match the verified incident artifact.');
  versionId(record.incidentVersionId);
  const url = target(record.url, 'production');
  await output('url', url);
  return record;
}

async function main() {
  const mode = process.argv[2];
  const args = options(process.argv.slice(3));
  if (mode === 'promote') return verifyPromotion({ release: args.sha, stageRun: args.run || undefined });
  if (mode === 'staging-metadata') return releaseMetadata({ file: args.file, environment: 'staging', release: args.sha, sourceRun: args.run, smoke: true });
  if (mode === 'production-metadata') return releaseMetadata({ file: args.file, environment: 'production', release: args.sha, sourceRun: args.run, smoke: true });
  if (mode === 'rollback-metadata') return recoveryMetadata({ file: args.file, release: args.sha, sourceRun: args.run, expectedVersion: args.version });
  if (mode === 'operation') return verifyOperation(args.operation);
  throw new Error('Expected promote, staging-metadata, production-metadata, or operation.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(async error => {
  console.error(error.message);
  await jsonFile('evidence/verification-error.json', { ...context(), error: error.message, note: 'Gate failed; no successful authorization is asserted.' });
  process.exitCode = 1;
});
