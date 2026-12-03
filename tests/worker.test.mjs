import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';

const normal = { ENVIRONMENT: 'staging', RELEASE_ID: 'test-release', DEMO_INCIDENT: 'none', PRIVATE_TEST_SECRET: 'must-not-appear' };
const make = (path, options) => new Request(`https://demo.example${path}`, options);
const quoteRequest = data => make('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

test('Worker xử lý Request/Response thật và trả báo giá 90.000', async () => {
  const response = await worker.fetch(quoteRequest({ price: 100000, discountPercent: 10 }), normal);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.quote.total, 90000);
  assert.equal(data.environment, 'staging');
  assert.equal(data.releaseId, 'test-release');
  assert.match(data.requestId, /^[a-f0-9-]{36}$/);
  assert.equal(response.headers.get('x-request-id'), data.requestId);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('Health/config chỉ trả cấu hình công khai và release đang phục vụ', async () => {
  const health = await worker.fetch(make('/api/health'), normal);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');
  const config = await (await worker.fetch(make('/api/config'), normal)).json();
  assert.deepEqual(Object.keys(config).sort(), ['apiBase', 'demoOnly', 'environment', 'observedAt', 'releaseId', 'requestId', 'runtime']);
  assert.ok(!JSON.stringify(config).includes('must-not-appear'));
});
test('Lỗi cấu hình có chủ đích làm API và health trả 503', async () => {
  const incident = { ...normal, DEMO_INCIDENT: 'quote-unavailable' };
  const response = await worker.fetch(quoteRequest({ price: 100000, discountPercent: 10 }), incident);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'DEMO_UNAVAILABLE');
  const health = await worker.fetch(make('/api/health'), incident);
  assert.equal(health.status, 503);
  assert.equal((await health.json()).status, 'degraded');
});
test('Đầu vào nghiệp vụ sai được trả HTTP 400 có mã lỗi', async () => {
  const response = await worker.fetch(quoteRequest({ price: -1, discountPercent: 10 }), normal);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'INVALID_PRICE');
});
test('JSON lỗi, payload null/array và trường lạ bị từ chối', async () => {
  for (const value of [null, [], { price: 100000, discountPercent: 10, extra: true }]) {
    assert.equal((await worker.fetch(quoteRequest(value), normal)).status, 400);
  }
  const malformed = make('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal((await worker.fetch(malformed, normal)).status, 400);
});
test('Loại nội dung sai hoặc body quá lớn bị từ chối', async () => {
  const wrongType = make('/api/quote', { method: 'POST', body: 'price=100000' });
  assert.equal((await worker.fetch(wrongType, normal)).status, 415);
  const tooBig = quoteRequest({ price: 100000, discountPercent: 10, padding: 'x'.repeat(8500) });
  assert.equal((await worker.fetch(tooBig, normal)).status, 413);
});
test('Routing giữ đúng 404/405 và static assets binding', async () => {
  const wrongMethod = await worker.fetch(make('/api/quote'), normal);
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
  assert.equal((await worker.fetch(make('/api/missing'), normal)).status, 404);
  const assets = { fetch: async () => new Response('asset fixture', { status: 200 }) };
  const response = await worker.fetch(make('/'), { ...normal, ASSETS: assets });
  assert.equal(await response.text(), 'asset fixture');
});
test('Giá mẫu của API course được ghi rõ là minh họa', async () => {
  const response = await worker.fetch(make('/api/courses'), normal);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.ok(data.courses.some(course => course.code === 'IE104'));
  assert.match(data.note, /minh họa/);
});
