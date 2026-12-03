import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.SITES_MANAGED_LINUX_CONTAINER === '1') throw new Error('Use CUA for managed browser interaction. Video recording through Playwright runs in GitHub Actions or on your own machine.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidenceDir = resolve(root, 'evidence/e2e');
await mkdir(evidenceDir, { recursive: true });
if (process.env.EXPECTED_STATE === 'recovery') await rm(resolve(evidenceDir, 'recovery-observed-incident.json'), { force: true });
const startedAt = new Date().toISOString();
const child = spawn(process.execPath, [resolve(root, 'node_modules/@playwright/test/cli.js'), 'test', '--project=chromium', ...process.argv.slice(2)], { cwd: root, env: process.env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
let launchError = null;
child.on('error', error => { launchError = error.message; });
const exitCode = await new Promise(resolveExit => child.on('close', code => resolveExit(code ?? 1)));

async function videosIn(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const result = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await videosIn(path));
    else if (entry.name.endsWith('.webm')) {
      const size = (await stat(path)).size;
      if (size > 0) result.push({ path: relative(root, path), bytes: size, sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
    }
  }
  return result;
}
// Playwright exits only after fixture/browser context teardown finalizes videos.
const videos = await videosIn(resolve(root, 'test-results'));
const manifest = { schemaVersion: 1, kind: 'actual-playwright-video-manifest', startedAt, finishedAt: new Date().toISOString(), expectedState: process.env.EXPECTED_STATE || 'healthy', target: process.env.BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3000}`, expectedEnvironment: process.env.EXPECTED_ENVIRONMENT || 'local', expectedReleaseId: process.env.EXPECTED_RELEASE_ID || null, githubRunId: process.env.GITHUB_RUN_ID || null, githubRunAttempt: process.env.GITHUB_RUN_ATTEMPT || null, playwrightExitCode: exitCode, launchError, videos, note: 'Videos contain actual app interactions. A nonzero test exit remains a failure even when a video file exists.' };
await writeFile(resolve(evidenceDir, 'video-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Recorded ${videos.length} finalized video file(s). Playwright exit code: ${exitCode}.`);
if (exitCode !== 0 || videos.length === 0) process.exitCode = exitCode || 1;
