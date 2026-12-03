import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseOptions, recordRequest, saveEvidence, validatedBase } from './http-evidence.mjs';

export async function smokeDemo({ url, expectedEnvironment, expectedRelease }) {
  const base = validatedBase(url);
  const startedAt = new Date().toISOString();
  const checks = [];
  // Ordered requests make the evidence easy to replay and do not mutate the app.
  const health = await recordRequest(base, '/api/health');
  const quote = await recordRequest(base, '/api/quote', { method: 'POST', body: { price: 100000, discountPercent: 10 } });
  const courses = await recordRequest(base, '/api/courses');
  for (const request of [health, quote, courses]) {
    checks.push({ name: `${request.method} ${request.path} returns HTTP 200`, pass: request.httpStatus === 200, actual: request.httpStatus });
    if (expectedEnvironment) checks.push({ name: `${request.path} environment matches`, pass: request.body?.environment === expectedEnvironment, expected: expectedEnvironment, actual: request.body?.environment || null });
    if (expectedRelease) checks.push({ name: `${request.path} release matches`, pass: request.body?.releaseId === expectedRelease, expected: expectedRelease, actual: request.body?.releaseId || null });
  }
  checks.push({ name: 'Health reports status ok', pass: health.body?.status === 'ok', actual: health.body?.status || null });
  checks.push({ name: '100000 with 10 percent discount returns 90000', pass: quote.body?.quote?.total === 90000, expected: 90000, actual: quote.body?.quote?.total ?? null });
  checks.push({ name: 'The IE104 sample course exists', pass: Array.isArray(courses.body?.courses) && courses.body.courses.some(course => course.code === 'IE104') });
  return { schemaVersion: 1, kind: 'real-http-smoke', target: base, startedAt, finishedAt: new Date().toISOString(), expectedEnvironment: expectedEnvironment || null, expectedRelease: expectedRelease || null, passed: checks.every(check => check.pass), checks, requests: [health, quote, courses] };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const result = await smokeDemo({ url: options.url, expectedEnvironment: options.environment, expectedRelease: options.release });
  for (const check of result.checks) console.log(`${check.pass ? 'PASS' : 'FAIL'} ${check.name}${check.pass ? '' : ` (actual: ${JSON.stringify(check.actual ?? null)})`}`);
  console.log(`${result.passed ? 'SMOKE PASSED' : 'SMOKE FAILED'} ${result.target} at ${result.finishedAt}`);
  await saveEvidence(options.out, result);
  if (!result.passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
