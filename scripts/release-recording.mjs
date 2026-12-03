import { closeSync, openSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { ROOT, assert, context, jsonFile, options, sha, summary, target } from './release-common.mjs';

const CONTROL = resolve(ROOT, 'evidence/recording/control.json');
const COMPLETION = resolve(ROOT, 'evidence/recording/completion.json');

async function completeJson(path) {
  return readFile(path, 'utf8').then(text => { try { return JSON.parse(text); } catch { return null; } }, () => null);
}

function matchesMarker(observed, expected) {
  try {
    return observed?.kind === 'actual-browser-incident-observed' && observed.httpStatus === 503 && observed.releaseId === expected.release && new URL(observed.url).origin === expected.url;
  } catch { return false; }
}

function requireRunner() {
  assert(process.env.GITHUB_ACTIONS === 'true' && process.env.SITES_MANAGED_LINUX_CONTAINER !== '1', 'Background browser recording runs only on GitHub Actions. Use CUA for managed workspace browser interaction.');
}

function recordingEnvironment() {
  const environment = process.env.EXPECTED_ENVIRONMENT;
  const release = sha(process.env.EXPECTED_RELEASE_ID);
  const url = target(process.env.BASE_URL, environment);
  assert(process.env.EXPECTED_STATE === 'recovery', 'The split-step recorder is only for the recovery scenario.');
  return { environment, release, url };
}

async function supervise(project) {
  requireRunner();
  const childEnvironment = { ...process.env };
  for (const key of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'GITHUB_TOKEN', 'GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY']) delete childEnvironment[key];
  const child = spawn(process.execPath, [resolve(project, 'scripts/record-e2e.mjs')], { cwd: project, env: childEnvironment, stdio: 'inherit' });
  let error = null;
  child.on('error', value => { error = value.message; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  const exitCode = await new Promise(resolveDone => child.on('close', code => resolveDone(code ?? 1)));
  await jsonFile(COMPLETION, { schemaVersion: 1, kind: 'actual-recording-process-completion', ...context(), completedAt: new Date().toISOString(), exitCode, error, note: 'The record-e2e wrapper returns after Playwright closes contexts and finalizes videos. This process never changes the Worker.' });
  process.exitCode = exitCode;
}

export async function startRecovery(project = resolve(ROOT, 'candidate')) {
  requireRunner();
  const expected = recordingEnvironment();
  const marker = resolve(project, 'evidence/e2e/recovery-observed-incident.json');
  await mkdir(resolve(ROOT, 'evidence/recording'), { recursive: true });
  await mkdir(resolve(project, 'evidence/e2e'), { recursive: true });
  await rm(marker, { force: true });
  await rm(COMPLETION, { force: true });
  const logPath = resolve(ROOT, 'evidence/recording/browser.txt');
  const fd = openSync(logPath, 'w');
  let child;
  try {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'supervise', '--project', project], { cwd: ROOT, env: process.env, detached: true, stdio: ['ignore', fd, fd] });
  } finally {
    closeSync(fd);
  }
  let launchError = null;
  child.on('error', error => { launchError = error.message; });
  child.unref();
  await jsonFile(CONTROL, { schemaVersion: 1, kind: 'read-only-recovery-recording-control', ...context(), project, pid: child.pid || null, marker, logPath, expected, note: 'No deployment or rollback is performed. An external, authorized Cloudflare operation must restore the captured known-good version.' });
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    assert(!launchError, `Could not start recorder: ${launchError}`);
    const observed = await completeJson(marker);
    if (matchesMarker(observed, expected)) {
      await jsonFile('evidence/recording/ready-for-external-rollback.json', { ...context(), ready: true, expected, actualBrowserObservation: observed });
      console.log('RECOVERY_RECORDING_READY: browser observed real HTTP 503 and remains open. The authorized Cloudflare operator can now restore the known-good version.');
      await summary(`### Recovery recording is ready for the external rollback\n\nBrowser observed actual HTTP 503 at ${expected.url}.\n\nRelease: \`${expected.release}\`\n\nThe next step waits for the same browser context to observe HTTP 200 and finalize the video. This workflow does not call Cloudflare deployment APIs.`);
      return;
    }
    const done = await completeJson(COMPLETION);
    assert(!done, `Recorder ended before confirming the incident (exit ${done?.exitCode}). Inspect the actual browser log/artifact.`);
    await setTimeout(500);
  }
  if (child.pid) { try { process.kill(child.pid, 'SIGTERM'); } catch { /* Already closed. */ } }
  throw new Error('Recorder did not confirm actual HTTP 503 within 90 seconds. No Worker state was changed.');
}

export async function awaitRecovery() {
  requireRunner();
  const control = await completeJson(CONTROL);
  assert(control?.kind === 'read-only-recovery-recording-control' && control.runId === process.env.GITHUB_RUN_ID, 'No recording control for this exact workflow run.');
  const deadline = Date.now() + 600000;
  while (Date.now() < deadline) {
    const done = await completeJson(COMPLETION);
    if (done) {
      assert(done.runId === process.env.GITHUB_RUN_ID, 'Recording completion belongs to a different run.');
      assert(done.exitCode === 0 && !done.error, `Actual recovery browser test failed (exit ${done.exitCode}); inspect evidence/recording/browser.txt and the video.`);
      console.log('Actual recovery browser test passed and video finalization completed.');
      await summary('### Recovery video finalized\n\nThe browser test passed after observing actual HTTP 503 followed by healthy HTTP 200 and the expected quote. The Cloudflare state change was performed externally.');
      return;
    }
    await setTimeout(1000);
  }
  if (Number.isInteger(control.pid) && control.pid > 0) { try { process.kill(control.pid, 'SIGTERM'); } catch { /* Already closed. */ } }
  throw new Error('Timed out waiting for actual recovery and finalized video. This workflow has no permission or code to restore the Worker.');
}

async function main() {
  const mode = process.argv[2];
  const args = options(process.argv.slice(3));
  if (mode === 'start-recovery') return startRecovery(resolve(args.project || 'candidate'));
  if (mode === 'await-recovery') return awaitRecovery();
  if (mode === 'supervise') return supervise(resolve(args.project || 'candidate'));
  throw new Error('Expected start-recovery or await-recovery.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
