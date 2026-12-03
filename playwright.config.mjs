import { defineConfig } from '@playwright/test';
import { validatedBase } from './scripts/http-evidence.mjs';

// Browser automation in the managed ChatGPT environment must use CUA.
// --list is discovery only: it does not launch a server or browser.
if (process.env.SITES_MANAGED_LINUX_CONTAINER === '1' && !process.argv.includes('--list')) {
  throw new Error('Use CUA for browser interaction in the managed workspace. This Playwright suite runs on GitHub Actions or your own machine.');
}
const state = process.env.EXPECTED_STATE || 'healthy';
if (!['healthy', 'incident', 'recovery'].includes(state)) throw new Error('EXPECTED_STATE must be healthy, incident, or recovery.');
const port = Number(process.env.E2E_PORT || '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('E2E_PORT must be in 1..65535.');
const baseURL = process.env.BASE_URL ? validatedBase(process.env.BASE_URL) : `http://127.0.0.1:${port}`;
if (!process.env.BASE_URL && state !== 'healthy') throw new Error('Incident/recovery recordings require BASE_URL for the dedicated deployed demo.');
const recoveryTimeout = Number(process.env.RECOVERY_TIMEOUT_MS || '180000');
if (!Number.isInteger(recoveryTimeout) || recoveryTimeout < 10000 || recoveryTimeout > 600000) throw new Error('RECOVERY_TIMEOUT_MS must be in 10000..600000.');

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: state === 'recovery' ? recoveryTimeout + 60000 : 60000,
  globalTimeout: state === 'recovery' ? recoveryTimeout + 120000 : 180000,
  expect: { timeout: 15000 },
  reporter: [
    ['line'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'evidence/e2e/playwright-results.json' }]
  ],
  metadata: {
    target: baseURL,
    expectedEnvironment: process.env.EXPECTED_ENVIRONMENT || (process.env.BASE_URL ? 'unspecified' : 'local'),
    expectedReleaseId: process.env.EXPECTED_RELEASE_ID || 'unspecified',
    expectedState: state,
    note: 'Actual browser operations and actual API responses. No route mocks.'
  },
  use: {
    baseURL,
    viewport: { width: 1600, height: 900 },
    video: { mode: 'on', size: { width: 1600, height: 900 } },
    trace: 'on',
    screenshot: 'only-on-failure',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    ignoreHTTPSErrors: false,
    actionTimeout: 15000,
    navigationTimeout: 30000,
    launchOptions: { slowMo: 120 }
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: process.env.BASE_URL ? undefined : {
    command: 'npm run dev:workers',
    url: `${baseURL}/api/health`,
    env: { ...process.env, PORT: String(port), RELEASE_ID: process.env.EXPECTED_RELEASE_ID || 'local', WRANGLER_SEND_METRICS: 'false' },
    timeout: 90000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    stdout: 'pipe',
    stderr: 'pipe'
  }
});
