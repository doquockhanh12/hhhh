import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { context, jsonFile, options } from './release-common.mjs';
import { restoreVersion, validateRecovery } from './release-cloudflare.mjs';

const args = options(process.argv.slice(2));
const project = resolve(args.project || '.');
const record = { schemaVersion: 1, kind: 'actual-browser-and-cloudflare-recovery', ...context(), markerObserved: false, rollbackConfirmed: false, browserExitCode: null };
let browser;
let browserDone;
let log;

try {
  const baseline = await validateRecovery({ baselinePath: args.file, expectedVersion: args.version, expectedRelease: args.sha, expectedIncidentRun: args.run, url: args.url, project });
  try {
    const marker = resolve(project, 'evidence/e2e/recovery-observed-incident.json');
    await mkdir(resolve(project, 'evidence/e2e'), { recursive: true });
    await mkdir('evidence', { recursive: true });
    await rm(marker, { force: true });
    log = createWriteStream('evidence/recovery-browser.txt');
    log.on('error', error => { record.browserLogError = error.message; });
    const browserEnvironment = { ...process.env, CI: 'true', BASE_URL: baseline.url, EXPECTED_ENVIRONMENT: 'production', EXPECTED_RELEASE_ID: baseline.releaseSha, EXPECTED_INCIDENT_RELEASE_ID: baseline.releaseSha, EXPECTED_STATE: 'recovery' };
    // Browser tests need the public app URL, never deployment or GitHub credentials.
    delete browserEnvironment.CLOUDFLARE_API_TOKEN;
    delete browserEnvironment.CLOUDFLARE_ACCOUNT_ID;
    delete browserEnvironment.GITHUB_TOKEN;
    browser = spawn(process.execPath, [resolve(project, 'scripts/record-e2e.mjs')], { cwd: project, env: browserEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
    browser.stdout.on('data', data => { process.stdout.write(data); log.write(data); });
    browser.stderr.on('data', data => { process.stderr.write(data); log.write(data); });
    let browserFinished = false;
    browserDone = new Promise(resolveDone => {
      browser.on('error', error => { record.browserError = error.message; browserFinished = true; resolveDone(1); });
      browser.on('close', code => { browserFinished = true; resolveDone(code ?? 1); });
    });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !browserFinished) {
      if (await stat(marker).then(() => true, () => false)) {
        // File creation can precede completion of writeFile; tolerate partial JSON.
        const observed = await readFile(marker, 'utf8').then(text => { try { return JSON.parse(text); } catch { return null; } }, () => null);
        if (observed?.kind === 'actual-browser-incident-observed' && observed.httpStatus === 503 && observed.releaseId === baseline.releaseSha) {
          record.markerObserved = true;
          record.incidentObservedByBrowser = observed;
          break;
        }
      }
      await setTimeout(500);
    }
  } catch (error) {
    // Once the target is validated, recorder/file errors must not skip restoration.
    record.browserError = error.message;
    console.error(`Recording setup failed: ${error.message}`);
  }
  if (!record.markerObserved) console.error('Browser did not confirm the incident in time. Restore the verified version anyway; recording failure must not keep the demo broken.');
  const restored = await restoreVersion({ baseline, project });
  record.rollbackConfirmed = restored.rollbackCompleted && restored.smokePassed;
  record.browserExitCode = browserDone ? await Promise.race([browserDone, setTimeout(180000, null, { ref: false })]) : 1;
  if (record.browserExitCode === null) {
    browser.kill('SIGTERM');
    record.browserError = 'Recording did not finalize within 180 seconds after rollback.';
    process.exitCode = 1;
  }
  if (!record.markerObserved || record.browserExitCode !== 0) process.exitCode = 1;
} catch (error) {
  record.error = error.message;
  console.error(error.message);
  browser?.kill('SIGTERM');
  process.exitCode = 1;
} finally {
  if (browserDone && record.browserExitCode === null) {
    browser?.kill('SIGTERM');
    record.browserExitCode = await Promise.race([browserDone, setTimeout(15000, null, { ref: false })]);
    if (record.browserExitCode === null) {
      browser?.kill('SIGKILL');
      record.browserExitCode = await browserDone;
    }
  }
  log?.end();
  record.finishedAt = new Date().toISOString();
  await jsonFile('evidence/recovery-recording.json', record);
}
