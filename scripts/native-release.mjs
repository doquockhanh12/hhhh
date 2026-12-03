import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { ROOT, assert, checkedProject, command, jsonFile, options, sha, versionId } from './release-common.mjs';
import { smokeDemo } from './smoke.mjs';

export const REPOSITORY = 'doquockhanh12/hhhh';
const REPOSITORY_ID = 936473112;
const API_ROOT = `/repos/${REPOSITORY}`;
const POLICIES = Object.freeze({
  staging: { branch: 'develop', workflow: 'ci-staging.yml', job: 'ci', worker: 'hhhh-staging', url: 'https://hhhh-staging.dquockhanh2006.workers.dev' },
  production: { branch: 'main', workflow: 'production.yml', job: 'verify_release', worker: 'hhhh', url: 'https://hhhh.dquockhanh2006.workers.dev' }
});

export function nativeContext(environment, env, checkoutSha) {
  assert(Object.hasOwn(POLICIES, environment), 'Select only staging or production.');
  const policy = POLICIES[environment];
  assert(env.WORKERS_CI === '1', 'This entry point runs only inside Cloudflare Workers Builds.');
  const releaseSha = sha(env.WORKERS_CI_COMMIT_SHA);
  assert(checkoutSha === releaseSha, 'Native build SHA differs from git HEAD. No deployment is authorized.');
  assert(env.WORKERS_CI_BRANCH === policy.branch, `Only ${policy.branch} may deploy ${environment}.`);
  assert(!env.WRANGLER_CI_OVERRIDE_NAME || env.WRANGLER_CI_OVERRIDE_NAME === policy.worker, 'Cloudflare connected a different Worker. No deployment is authorized.');
  const buildId = env.WORKERS_CI_BUILD_UUID || null;
  if (buildId) versionId(buildId);
  return { environment, ...policy, releaseSha, buildId };
}

export function verifyRun(run, { releaseSha, branch, workflow, workflowId }) {
  assert(run && Number.isSafeInteger(run.id) && run.id > 0, 'GitHub returned an invalid run ID.');
  assert(Number.isSafeInteger(run.workflow_id) && run.workflow_id > 0, 'GitHub returned an invalid workflow ID.');
  assert(run.workflow_id === workflowId && run.path?.split('@')[0] === `.github/workflows/${workflow}`, 'GitHub run belongs to another workflow.');
  for (const repository of [run.repository, run.head_repository]) {
    assert(repository?.id === REPOSITORY_ID && repository.full_name?.toLowerCase() === REPOSITORY, 'GitHub run belongs to another repository or a fork.');
  }
  assert(run.event === 'push' && run.head_branch === branch && run.head_sha === releaseSha, 'GitHub run does not match this exact branch, push and source SHA.');
  assert(Number.isInteger(run.run_attempt) && run.run_attempt >= 1, 'GitHub run attempt is missing.');
  return run;
}

export function inspectJob(jobs, run, name) {
  assert(Array.isArray(jobs), 'GitHub returned no jobs array.');
  const matches = jobs.filter(job => job.name === name);
  assert(matches.length <= 1, `Ambiguous required job ${name}.`);
  if (matches.length === 0) return { ready: false, state: 'not-created' };
  const job = matches[0];
  assert(job.run_id === run.id && job.head_sha === run.head_sha, 'Required job does not belong to the verified run and exact source SHA.');
  if (job.run_attempt !== undefined) assert(job.run_attempt === run.run_attempt, 'Required job belongs to another run attempt.');
  if (job.head_branch !== undefined) assert(job.head_branch === run.head_branch, 'Required job belongs to another branch.');
  if (job.status !== 'completed') {
    assert(['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(job.status), `Unexpected job state: ${job.status}.`);
    return { ready: false, state: job.status };
  }
  assert(job.conclusion === 'success', `Required job ${name} finished ${job.conclusion}; deployment is blocked.`);
  return { ready: true, jobId: job.id, state: 'success', completedAt: job.completed_at, url: job.html_url };
}

function publicReader() {
  // Public read-only API; no token is copied out of either CI provider.
  let requests = 0;
  const deadline = Date.now() + 12 * 60 * 1000;
  return {
    deadline,
    get requests() { return requests; },
    async get(path) {
      assert(path.startsWith(`${API_ROOT}/`) && !path.includes('://'), 'Unexpected GitHub API path.');
      assert(Date.now() < deadline && requests < 42, 'GitHub verification budget expired; no deployment is authorized.');
      requests += 1;
      const response = await fetch(`https://api.github.com${path}`, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ie104-native-build-gate' },
        redirect: 'error',
        signal: AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - Date.now())))
      });
      assert(response.ok, `Public GitHub verification returned HTTP ${response.status}; no deployment is authorized.`);
      return response.json();
    }
  };
}

export function selectLatestRun(result, policy, releaseSha) {
  assert(Array.isArray(result.workflow_runs) && Number.isInteger(result.total_count) && result.total_count >= 0 && result.total_count <= 20 && result.workflow_runs.length === result.total_count, 'GitHub run search is incomplete or invalid.');
  const matching = result.workflow_runs.filter(run => typeof run.path === 'string' && run.path.split('@')[0] === `.github/workflows/${policy.workflow}`);
  if (matching.length === 0) return null;
  const runs = matching.map(run => verifyRun(run, { ...policy, releaseSha, workflowId: policy.workflowId ?? run.workflow_id }));
  assert(new Set(runs.map(run => run.workflow_id)).size === 1, 'Required workflow path has ambiguous workflow IDs.');
  runs.sort((a, b) => b.id - a.id);
  return runs[0];
}

async function latestRun(reader, policy, releaseSha) {
  const query = new URLSearchParams({ branch: policy.branch, event: 'push', head_sha: releaseSha, per_page: '20' });
  // Runs on develop exist before this workflow file is present on default main.
  const result = await reader.get(`${API_ROOT}/actions/runs?${query}`);
  return selectLatestRun(result, policy, releaseSha);
}

async function jobsFor(reader, run) {
  const result = await reader.get(`${API_ROOT}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  assert(result.total_count <= 100 && Array.isArray(result.jobs), 'GitHub jobs response is incomplete.');
  return result.jobs;
}

async function waitForGate(reader, native, record) {
  const policy = { ...native };
  let run = null;
  let attempt = 0;
  record.gatePolls = [];
  while (Date.now() < reader.deadline) {
    attempt += 1;
    run ||= await latestRun(reader, policy, native.releaseSha);
    if (run) policy.workflowId ??= run.workflow_id;
    const result = run ? inspectJob(await jobsFor(reader, run), run, policy.job) : { ready: false, state: 'run-not-created' };
    const observation = { observedAt: new Date().toISOString(), runId: run?.id || null, runAttempt: run?.run_attempt || null, job: policy.job, ...result };
    record.gatePolls.push(observation);
    console.log(`Native release gate: ${policy.workflow} / ${policy.job} / ${native.releaseSha}: ${result.state}`);
    await jsonFile('evidence/native-release.json', record);
    if (result.ready) {
      const current = verifyRun(await reader.get(`${API_ROOT}/actions/runs/${run.id}`), { ...policy, releaseSha: native.releaseSha });
      assert(current.run_attempt === run.run_attempt, 'A newer GitHub run attempt appeared. Retry the native build after it finishes.');
      return { runId: run.id, runAttempt: run.run_attempt, workflow: policy.workflow, workflowId: policy.workflowId, job: policy.job, jobId: result.jobId, url: run.html_url };
    }
    // Cache the selected run, and use its immutable attempt-specific jobs route.
    if (run && ['completed', 'cancelled'].includes(run.status)) throw new Error('Required job never became successful in the completed run.');
    const remaining = reader.deadline - Date.now();
    if (remaining <= 0) break;
    await setTimeout(Math.min(attempt === 1 ? 10000 : attempt === 2 ? 20000 : 30000, remaining));
  }
  throw new Error('Timed out waiting for the exact required GitHub job. No deployment was attempted.');
}

async function verifyStagingBeforeProduction(reader, native) {
  const run = await latestRun(reader, POLICIES.staging, native.releaseSha);
  assert(run?.status === 'completed' && run.conclusion === 'success', 'Production requires a completed successful staging workflow for this exact SHA.');
  const jobs = await jobsFor(reader, run);
  for (const name of ['ci', 'deploy_staging']) assert(inspectJob(jobs, run, name).ready, `Staging job ${name} is not successful.`);
  const smoke = await smokeDemo({ url: POLICIES.staging.url, expectedEnvironment: 'staging', expectedRelease: native.releaseSha });
  await jsonFile('evidence/native-production-staging-smoke.json', smoke);
  assert(smoke.passed, 'Staging is not currently healthy on the exact source SHA. Production is blocked.');
  const ids = smoke.requests.map(request => versionId(request.body?.versionId));
  assert(new Set(ids).size === 1, 'Staging requests reported different actual Cloudflare versions.');
  return { runId: run.id, runAttempt: run.run_attempt, url: run.html_url, stagingUrl: POLICIES.staging.url, versionId: ids[0] };
}

async function pinWrangler() {
  const declared = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8')).devDependencies?.wrangler;
  const installed = JSON.parse(await readFile(resolve(ROOT, 'node_modules/wrangler/package.json'), 'utf8')).version;
  assert(/^\d+\.\d+\.\d+$/.test(declared) && installed === declared, 'Use the repository-pinned, locally installed Wrangler version.');
  await stat(resolve(ROOT, 'dist/public/index.html'));
  return { version: installed, entry: resolve(ROOT, 'node_modules/wrangler/bin/wrangler.js') };
}

async function checkCurrentHead(reader, native) {
  const branch = await reader.get(`${API_ROOT}/branches/${native.branch}`);
  assert(branch.name === native.branch && branch.commit?.sha === native.releaseSha, 'The branch has moved since this build. Do not deploy a superseded commit.');
  const checkout = await command('git', ['rev-parse', 'HEAD'], { quiet: true });
  assert(checkout.stdout.trim() === native.releaseSha, 'The checked-out SHA changed while awaiting CI.');
}

export function inspectVersions(requests) {
  const observedIds = requests.map(request => request.body?.versionId ?? null);
  try {
    assert(observedIds.length > 0, 'No live version IDs were observed.');
    const ids = observedIds.map(value => versionId(value));
    assert(new Set(ids).size === 1, 'Live requests reported different Cloudflare versions.');
    return { passed: true, versionId: ids[0], observedIds };
  } catch (error) {
    return { passed: false, observedIds, error: error.message };
  }
}

async function observeDeployment(native) {
  const attempts = [];
  for (let attempt = 1; attempt <= 8; attempt++) {
    const smoke = await smokeDemo({ url: native.url, expectedEnvironment: native.environment, expectedRelease: native.releaseSha });
    const versions = inspectVersions(smoke.requests);
    const matched = smoke.passed && versions.passed;
    attempts.push({ attempt, ...smoke, versions, matched });
    await jsonFile('evidence/native-after-deploy-smoke.json', attempts);
    if (matched) {
      return { versionId: versions.versionId, observedAt: smoke.finishedAt, url: native.url };
    }
    if (attempt < 8) await setTimeout(3000);
  }
  throw new Error('Deployment command completed but the actual HTTPS release did not pass smoke with consistent valid version IDs.');
}

async function main() {
  const record = { schemaVersion: 1, kind: 'cloudflare-native-build-release', repository: REPOSITORY, startedAt: new Date().toISOString(), authorized: false, deploymentAttempted: false, deploymentCompleted: false, smokePassed: false };
  let reader;
  try {
    const args = options(process.argv.slice(2));
    assert(Object.keys(args).length === 1 && Object.hasOwn(args, 'environment'), 'Use native-release.mjs --environment staging|production.');
    assert(process.env.WORKERS_CI === '1', 'This entry point runs only inside Cloudflare Workers Builds.');
    const checkout = await command('git', ['rev-parse', 'HEAD'], { quiet: true });
    const native = nativeContext(args.environment, process.env, checkout.stdout.trim());
    Object.assign(record, native);
    await checkedProject(ROOT);
    const config = JSON.parse((await readFile(resolve(ROOT, 'wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
    assert(config.env[native.environment].name === native.worker && config.env[native.environment].version_metadata?.binding === 'CF_VERSION_METADATA', 'Wrong Worker name or missing real version metadata binding.');
    const pinned = await pinWrangler();
    record.wranglerVersion = pinned.version;
    reader = publicReader();
    record.githubGate = await waitForGate(reader, native, record);
    if (native.environment === 'production') record.stagingEvidence = await verifyStagingBeforeProduction(reader, native);
    await checkCurrentHead(reader, native);
    record.authorized = true;
    await jsonFile('evidence/native-release.json', record);
    console.log(`Verified ${native.environment} release ${native.releaseSha}; deploying only ${native.worker}.`);
    record.deploymentAttempted = true;
    // Workers Builds supplies authentication to Wrangler. Do not read, copy or
    // print its token, and do not replace native auth with GitHub credentials.
    await command(process.execPath, [pinned.entry, 'deploy', '--env', native.environment, '--name', native.worker, '--var', `ENVIRONMENT:${native.environment}`, '--var', `RELEASE_ID:${native.releaseSha}`, '--var', 'DEMO_INCIDENT:none', '--message', `IE104 native verified ${native.releaseSha}`], {
      log: 'evidence/native-wrangler-deploy.txt',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' }
    });
    record.deploymentCompleted = true;
    record.active = await observeDeployment(native);
    record.smokePassed = true;
    console.log(`Native deployment verified: ${native.url} SHA=${native.releaseSha} version=${record.active.versionId}`);
  } catch (error) {
    record.error = error.message;
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    record.finishedAt = new Date().toISOString();
    record.publicGithubRequests = reader?.requests || 0;
    await jsonFile('evidence/native-release.json', record);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
