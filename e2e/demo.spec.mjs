import { test, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const state = process.env.EXPECTED_STATE || 'healthy';
const expectedEnvironment = process.env.EXPECTED_ENVIRONMENT || (process.env.BASE_URL ? undefined : 'local');
const expectedRelease = process.env.EXPECTED_RELEASE_ID || (process.env.BASE_URL ? undefined : 'local');
const pauseMs = Math.max(0, Math.min(3000, Number(process.env.RECORDING_PAUSE_MS || '1200')));
const captures = new Map();
const evidenceDir = resolve('evidence/e2e');
const briefPause = page => page.waitForTimeout(pauseMs);

test.beforeEach(async ({ page }, testInfo) => {
  const evidence = { kind: 'real-browser-app-test', title: testInfo.title, expectedState: state, expectedEnvironment: expectedEnvironment || null, expectedReleaseId: expectedRelease || null, startedAt: new Date().toISOString(), requests: [], directHttp: [] };
  const pending = [];
  page.on('response', response => {
    if (!new URL(response.url()).pathname.startsWith('/api/')) return;
    pending.push((async () => {
      let body = null;
      try { body = await response.json(); } catch { /* Keep HTTP status even if body is not JSON. */ }
      evidence.requests.push({ observedAt: new Date().toISOString(), method: response.request().method(), path: new URL(response.url()).pathname, httpStatus: response.status(), body });
    })());
  });
  captures.set(page, { evidence, pending });
});

test.afterEach(async ({ page }, testInfo) => {
  const capture = captures.get(page);
  if (!capture) return;
  await Promise.allSettled(capture.pending);
  const evidence = { ...capture.evidence, finishedAt: new Date().toISOString(), finalUrl: page.url(), testStatus: testInfo.status, expectedTestStatus: testInfo.expectedStatus };
  const name = testInfo.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  await mkdir(evidenceDir, { recursive: true });
  const json = JSON.stringify(evidence, null, 2);
  await writeFile(resolve(evidenceDir, `${name}.json`), json + '\n');
  await testInfo.attach('actual-api-evidence', { body: Buffer.from(json), contentType: 'application/json' });
  captures.delete(page);
});

async function directHealth(page) {
  const response = await page.request.get('/api/health');
  const body = await response.json();
  captures.get(page).evidence.directHttp.push({ observedAt: new Date().toISOString(), path: '/api/health', httpStatus: response.status(), body });
  return { status: response.status(), body };
}

async function identify(page, requiredState = 'healthy', release = expectedRelease) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tính học phí sau giảm' })).toBeVisible();
  const health = await directHealth(page);
  expect(health.status).toBe(requiredState === 'healthy' ? 200 : 503);
  expect(health.body.status).toBe(requiredState === 'healthy' ? 'ok' : 'degraded');
  if (expectedEnvironment) expect(health.body.environment).toBe(expectedEnvironment);
  if (release) expect(health.body.releaseId).toBe(release);
  await expect(page.locator('#release-id')).toHaveAttribute('title', health.body.releaseId);
  await briefPause(page);
  return health;
}

async function quoteThroughUI(page, price = '100000', discount = '10') {
  await page.getByLabel('Học phí gốc (đồng)', { exact: true }).fill(price);
  await page.getByLabel('Mức giảm (%)', { exact: true }).fill(discount);
  return submitQuote(page);
}

async function submitQuote(page) {
  await page.locator('#quote-form').scrollIntoViewIfNeeded();
  await briefPause(page);
  const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/quote' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Gọi API tính học phí', exact: true }).click();
  const response = await responsePromise;
  const body = await response.json();
  await expect(page.locator('#quote-http')).toHaveText(`HTTP ${response.status()}`);
  // Leave the actual response visible before assertions, including a controlled defect.
  await briefPause(page);
  return { status: response.status(), body };
}

(state === 'healthy' ? test : test.skip)('healthy quote and release identity', async ({ page }) => {
  await identify(page);
  await page.getByLabel('Học phí gốc (đồng)', { exact: true }).fill('100000');
  const discount = page.getByLabel('Mức giảm (%)', { exact: true });
  await discount.fill('0');
  await page.getByRole('button', { name: /Áp dụng ưu đãi 10%/ }).click();
  await expect(discount).toHaveValue('10');
  const first = await submitQuote(page);
  expect(first.status).toBe(200);
  expect(first.body.quote.total).toBe(90000);
  await expect(page.locator('#browser-total')).toContainText('90.000');
  await expect(page.locator('#server-total')).toContainText('90.000');
  await page.getByText('Xem JSON phản hồi', { exact: true }).click();
  await briefPause(page);
  const changed = await quoteThroughUI(page, '200000', '20');
  expect(changed.body.quote.total).toBe(160000);
  await expect(page.locator('#server-total')).toContainText('160.000');
  await page.locator('.monitoring').scrollIntoViewIfNeeded();
  await expect(page.locator('#health-history tr').first()).toContainText('200');
  await briefPause(page);
});

(state === 'healthy' ? test : test.skip)('invalid input is blocked and valid boundary works', async ({ page }) => {
  await identify(page);
  await page.getByLabel('Mức giảm (%)', { exact: true }).fill('101');
  await page.getByRole('button', { name: 'Gọi API tính học phí', exact: true }).click();
  expect(await page.locator('#discount').evaluate(element => element.validity.rangeOverflow)).toBe(true);
  await expect(page.locator('#quote-http')).toHaveText('Chưa gọi');
  await briefPause(page);
  const response = await quoteThroughUI(page, '100000', '100');
  expect(response.status).toBe(200);
  expect(response.body.quote.total).toBe(0);
  await expect(page.locator('#server-total')).toContainText('0');
  await briefPause(page);
});

(state === 'incident' ? test : test.skip)('incident shows real HTTP 503 and unhealthy monitoring', async ({ page }) => {
  await identify(page, 'incident', process.env.EXPECTED_INCIDENT_RELEASE_ID || expectedRelease);
  const response = await quoteThroughUI(page);
  expect(response.status).toBe(503);
  expect(response.body.error.code).toBe('DEMO_UNAVAILABLE');
  await expect(page.locator('#server-total')).toHaveText('—');
  await expect(page.locator('#health-status')).toContainText('503');
  await page.getByText('Xem JSON phản hồi', { exact: true }).click();
  await briefPause(page);
  await page.locator('.monitoring').scrollIntoViewIfNeeded();
  await expect(page.locator('#health-history tr').first()).toContainText('503');
  await briefPause(page);
});

(state === 'recovery' ? test : test.skip)('continuous incident to recovery with real HTTP evidence', async ({ page }) => {
  if (!expectedRelease) throw new Error('Recovery requires EXPECTED_RELEASE_ID of the known-good version.');
  await identify(page, 'incident', process.env.EXPECTED_INCIDENT_RELEASE_ID || null);
  const failed = await quoteThroughUI(page);
  expect(failed.status).toBe(503);
  await expect(page.locator('#health-status')).toContainText('503');
  await page.locator('.monitoring').scrollIntoViewIfNeeded();
  await briefPause(page);
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(resolve(evidenceDir, 'recovery-observed-incident.json'), JSON.stringify({ kind: 'actual-browser-incident-observed', observedAt: new Date().toISOString(), url: page.url(), httpStatus: failed.status, releaseId: failed.body.releaseId, requestId: failed.body.requestId }, null, 2) + '\n');
  // The workflow performs rollback only after the marker above is written.
  // This browser context stays open throughout the actual service transition.
  await expect.poll(async () => {
    const health = await directHealth(page);
    return health.status === 200 && health.body.status === 'ok' && health.body.releaseId === expectedRelease;
  }, { timeout: Number(process.env.RECOVERY_TIMEOUT_MS || '180000'), intervals: [1000, 2000, 3000], message: 'Waiting for a real healthy response from the known-good release after rollback' }).toBe(true);
  await expect(page.locator('#health-status')).toHaveText('Đang hoạt động');
  await expect(page.locator('#health-history tr').first()).toContainText('200');
  await briefPause(page);
  const recovered = await quoteThroughUI(page);
  expect(recovered.status).toBe(200);
  expect(recovered.body.quote.total).toBe(90000);
  expect(recovered.body.releaseId).toBe(expectedRelease);
  await expect(page.locator('#server-total')).toContainText('90.000');
  await briefPause(page);
});
