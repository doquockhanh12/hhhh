import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectJob, inspectVersions, nativeContext, selectLatestRun, verifyRun } from '../scripts/native-release.mjs';

const sha = 'a'.repeat(40);
const repository = { id: 936473112, full_name: 'doquockhanh12/hhhh' };
const run = { id: 123, run_attempt: 1, workflow_id: 7, path: '.github/workflows/ci-staging.yml', repository, head_repository: repository, event: 'push', head_branch: 'develop', head_sha: sha };
const policy = { workflow: 'ci-staging.yml', workflowId: 7, branch: 'develop', releaseSha: sha };
const job = { id: 456, name: 'ci', run_id: 123, run_attempt: 1, head_sha: sha, head_branch: 'develop', status: 'completed', conclusion: 'success' };

test('Native release rejects a non-native build, another branch/SHA or another connected Worker', () => {
  const env = { WORKERS_CI: '1', WORKERS_CI_BRANCH: 'develop', WORKERS_CI_COMMIT_SHA: sha, WRANGLER_CI_OVERRIDE_NAME: 'hhhh-staging' };
  assert.equal(nativeContext('staging', env, sha).worker, 'hhhh-staging');
  for (const change of [{ WORKERS_CI: '0' }, { WORKERS_CI_BRANCH: 'main' }, { WORKERS_CI_COMMIT_SHA: 'b'.repeat(40) }, { WRANGLER_CI_OVERRIDE_NAME: 'hhhh' }]) {
    assert.throws(() => nativeContext('staging', { ...env, ...change }, sha));
  }
});

test('Native gate rejects green runs from a fork, another workflow or a different commit', () => {
  assert.equal(verifyRun(run, policy).id, 123);
  for (const change of [{ head_sha: 'b'.repeat(40) }, { event: 'pull_request' }, { workflow_id: 8 }, { path: '.github/workflows/unrelated.yml' }, { head_repository: { id: 999, full_name: 'someone/fork' } }]) {
    assert.throws(() => verifyRun({ ...run, ...change }, policy));
  }
});

test('Native discovery selects the latest exact workflow from repository runs before a main workflow exists', () => {
  const discoveredPolicy = { workflow: 'ci-staging.yml', branch: 'develop' };
  const unrelated = { ...run, id: 999, path: '.github/workflows/another.yml', workflow_id: 9 };
  const latest = { ...run, id: 124, run_attempt: 2 };
  assert.equal(selectLatestRun({ total_count: 3, workflow_runs: [run, unrelated, latest] }, discoveredPolicy, sha), latest);
  assert.equal(selectLatestRun({ total_count: 1, workflow_runs: [unrelated] }, discoveredPolicy, sha), null);
  for (const workflow_id of [0, -1, '7', null]) assert.throws(() => selectLatestRun({ total_count: 1, workflow_runs: [{ ...run, workflow_id }] }, discoveredPolicy, sha));
  assert.throws(() => selectLatestRun({ total_count: 2, workflow_runs: [run, { ...latest, workflow_id: 8 }] }, discoveredPolicy, sha));
  assert.throws(() => selectLatestRun({ total_count: 2, workflow_runs: [run] }, discoveredPolicy, sha));
  assert.throws(() => selectLatestRun({ total_count: 1, workflow_runs: [{ ...run, head_sha: 'b'.repeat(40) }] }, discoveredPolicy, sha));
});

test('Version propagation is not ready until every observed UUID is valid and consistent', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const responses = ids => ids.map(versionId => ({ body: { versionId } }));
  assert.deepEqual(inspectVersions(responses([id, id, id])), { passed: true, versionId: id, observedIds: [id, id, id] });
  for (const ids of [[], [id, null], [id, 'invalid'], [id, '22222222-2222-4222-8222-222222222222']]) {
    const observation = inspectVersions(responses(ids));
    assert.equal(observation.passed, false);
    assert.ok(observation.error);
    assert.deepEqual(observation.observedIds, ids);
  }
});

test('Native deployment cannot treat failed, skipped or stale job results as a passing gate', () => {
  assert.equal(inspectJob([job], run, 'ci').ready, true);
  assert.equal(inspectJob([{ ...job, status: 'in_progress', conclusion: null }], run, 'ci').ready, false);
  assert.equal(inspectJob([], run, 'ci').ready, false);
  for (const conclusion of ['failure', 'skipped', 'cancelled', 'neutral', 'timed_out']) assert.throws(() => inspectJob([{ ...job, conclusion }], run, 'ci'));
  assert.throws(() => inspectJob([{ ...job, head_sha: 'b'.repeat(40) }], run, 'ci'));
  assert.throws(() => inspectJob([{ ...job, run_attempt: 2 }], run, 'ci'));
  assert.throws(() => inspectJob([job, job], run, 'ci'));
});
