import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WORKERS = Object.freeze({ staging: 'hhhh-staging', production: 'hhhh' });
export const WORKER_URLS = Object.freeze({
  staging: 'https://hhhh-staging.dquockhanh2006.workers.dev',
  production: 'https://hhhh.dquockhanh2006.workers.dev'
});

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function options(args) {
  const parsed = {};
  for (let i = 0; i < args.length; i += 2) {
    assert(/^--[a-z][a-z-]*$/.test(args[i]) && args[i + 1] !== undefined && !args[i + 1].startsWith('--'), 'Expected --option value pairs.');
    assert(!(args[i].slice(2) in parsed), `Duplicate option ${args[i]}.`);
    parsed[args[i].slice(2)] = args[i + 1];
  }
  return parsed;
}

export function sha(value) {
  assert(typeof value === 'string' && /^[a-f0-9]{40}$/.test(value), 'Release must be one full lowercase 40-character Git commit SHA.');
  return value;
}

export function versionId(value) {
  assert(typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value), 'Cloudflare version ID must be a UUID.');
  return value;
}

export function runId(value) {
  assert(typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value), 'GitHub run ID must be a positive integer.');
  return value;
}

export function target(value, environment) {
  assert(Object.hasOwn(WORKERS, environment), 'Only the dedicated staging and production demo Workers are supported.');
  const url = new URL(value);
  assert(url.origin === WORKER_URLS[environment] && !url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/', `Use the verified demo URL ${WORKER_URLS[environment]}. Other accounts and Workers are unsupported by this drill.`);
  return url.origin;
}

export async function jsonFile(path, value) {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function output(name, value) {
  const text = String(value);
  assert(/^[a-z_]+$/.test(name) && !/[\r\n]/.test(text), 'Unsafe GitHub output.');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${name}=${text}\n`);
}

export function context() {
  const repository = process.env.GITHUB_REPOSITORY || null;
  const id = process.env.GITHUB_RUN_ID || null;
  return {
    observedAt: new Date().toISOString(),
    repository,
    workflow: process.env.GITHUB_WORKFLOW || null,
    runId: id,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
    runUrl: repository && id ? `https://github.com/${repository}/actions/runs/${id}` : null,
    event: process.env.GITHUB_EVENT_NAME || null,
    eventSha: process.env.GITHUB_SHA || null,
    ref: process.env.GITHUB_REF || null
  };
}

export async function summary(text) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

export async function github(path) {
  assert(path.startsWith('/') && !path.includes('://'), 'Invalid GitHub API path.');
  assert(process.env.GITHUB_TOKEN, 'GITHUB_TOKEN is required for verification (contents: read, actions: read).');
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28'
    },
    signal: AbortSignal.timeout(30000)
  });
  assert(response.ok, `GitHub verification request failed: HTTP ${response.status} ${path}`);
  return response.json();
}

export function repoPath() {
  const repository = process.env.GITHUB_REPOSITORY;
  assert(typeof repository === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository), 'GITHUB_REPOSITORY must be owner/repository.');
  return `/repos/${repository}`;
}

export async function command(executable, args, { cwd = ROOT, log, quiet = false, env = process.env } = {}) {
  let stdout = '';
  let stderr = '';
  const child = spawn(executable, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { stdout += data; if (!quiet) process.stdout.write(data); });
  child.stderr.on('data', data => { stderr += data; if (!quiet) process.stderr.write(data); });
  const code = await new Promise((resolveResult, reject) => {
    child.on('error', reject);
    child.on('close', exitCode => resolveResult(exitCode ?? 1));
  });
  if (log) {
    await mkdir(dirname(resolve(log)), { recursive: true });
    await writeFile(log, `${stdout}${stderr}`);
  }
  assert(code === 0, `${executable} ${args[0] || ''} exited ${code}${log ? `; see ${log}` : ''}.`);
  return { stdout, stderr, code };
}

export async function checkedProject(project = ROOT) {
  const absolute = resolve(project);
  // This repository uses only full-line JSONC comments. Reject ambiguous edits.
  const source = await readFile(resolve(absolute, 'wrangler.jsonc'), 'utf8');
  const config = JSON.parse(source.replace(/^\s*\/\/.*$/gm, ''));
  assert(config.main === 'src/worker.mjs' && config.assets?.directory === './dist/public' && config.assets?.binding === 'ASSETS', 'Unexpected Worker entry/assets configuration.');
  for (const environment of ['staging', 'production']) {
    const env = config.env?.[environment];
    assert(env?.name === WORKERS[environment] && env.workers_dev === true, 'Worker names must remain the dedicated seminar Workers.');
    assert(env.version_metadata?.binding === 'CF_VERSION_METADATA', 'Each deployed environment must expose its actual Cloudflare version metadata binding.');
    assert(env.vars?.ENVIRONMENT === environment && env.vars?.DEMO_INCIDENT === 'none', 'Commit healthy environment configuration; inject faults only through the dedicated incident workflow.');
    for (const field of ['route', 'routes', 'kv_namespaces', 'r2_buckets', 'd1_databases', 'durable_objects', 'services', 'dispatch_namespaces']) {
      assert(!(field in config) && !(field in env), `The isolated seminar demo does not permit ${field}.`);
    }
  }
  return absolute;
}

export async function wrangler(args, { project = ROOT, log, quiet = false } = {}) {
  const cwd = await checkedProject(project);
  assert(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID, 'Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID. No deployment was attempted. Configure the appropriate GitHub environment secrets.');
  return command(process.execPath, [resolve(cwd, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd, log, quiet, env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });
}
