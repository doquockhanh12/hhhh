import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    if (!flag?.startsWith('--') || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(`Missing value for ${flag || 'option'}`);
    options[flag.slice(2)] = argv[index + 1];
  }
  return options;
}

export function validatedBase(value) {
  if (!value) throw new Error('--url is required.');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Use an HTTP(S) demo origin without credentials, query parameters or fragments.');
  if (!['', '/'].includes(url.pathname)) throw new Error('Use the demo origin, not an API subpath.');
  return url.origin;
}

export async function recordRequest(base, pathname, options = {}) {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const method = options.method || 'GET';
  const request = { method, cache: 'no-store', signal: AbortSignal.timeout(10000) };
  if (options.body) {
    request.headers = { 'Content-Type': 'application/json' };
    request.body = JSON.stringify(options.body);
  }
  try {
    const response = await fetch(base + pathname, request);
    let body = null;
    try { body = await response.json(); } catch { /* Record the actual HTTP status even for non-JSON errors. */ }
    const record = { method, path: pathname, startedAt, finishedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - start), httpStatus: response.status, body };
    if (options.body) record.requestBody = options.body;
    return record;
  } catch (error) {
    return { method, path: pathname, startedAt, finishedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - start), httpStatus: null, error: { name: error.name, message: error.message } };
  }
}

export async function saveEvidence(path, data) {
  if (!path) return;
  const output = resolve(path);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log(`EVIDENCE_FILE=${output}`);
}
