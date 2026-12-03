import { setTimeout } from 'node:timers/promises';
import { parseOptions, recordRequest, saveEvidence, validatedBase } from './http-evidence.mjs';
const options = parseOptions(process.argv.slice(2));
const target = validatedBase(options.url);
const count = Number(options.count || '12');
const intervalMs = Number(options['interval-ms'] || '2000');
if (!Number.isInteger(count) || count < 1 || count > 60) throw new Error('--count must be an integer in 1..60.');
if (!Number.isInteger(intervalMs) || intervalMs < 100 || intervalMs > 10000) throw new Error('--interval-ms must be in 100..10000.');
const startedAt = new Date().toISOString();
const samples = [];
for (let index = 0; index < count; index++) {
  const request = await recordRequest(target, '/api/health');
  const healthy = request.httpStatus === 200 && request.body?.status === 'ok';
  samples.push({ ...request, healthy });
  console.log(`${request.finishedAt} ${healthy ? 'HEALTHY' : 'UNHEALTHY'} HTTP ${request.httpStatus ?? 'unreachable'} release=${request.body?.releaseId || 'unknown'} ${request.durationMs}ms`);
  if (index + 1 < count) await setTimeout(intervalMs);
}
const result = { schemaVersion: 1, kind: 'real-http-monitor', target, startedAt, finishedAt: new Date().toISOString(), intervalMs, samples, allHealthy: samples.every(sample => sample.healthy) };
await saveEvidence(options.out, result);
if (!result.allHealthy) process.exitCode = 1;
