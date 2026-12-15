// Playwright Test configuration used exclusively by the M-03 runner.
//
// The base configuration (playwright.config.ts) drives `npm test` for the
// infrastructure suite; this one is loaded by the runner when it executes the
// Test Cases of a suite (`node automation/.dist/runner/runner.js --suite ...`).
//
// It is decoupled from the base on purpose:
//   - the JSON reporter writes the machine-readable results the runner maps to
//     Test Cases (trace evidence, status, timing, attachments);
//   - the target URL and the run output dir come from the environment the
//     runner sets, never from the committed config.
//
// M-07: the runner launches one Playwright process per browser. `QAA_BROWSER`
// selects the project (chromium by default, preserving the legacy behaviour)
// and `QAA_SCREENSHOT` selects the capture policy: matrix runs use `on`, the
// legacy mode keeps `only-on-failure`.

import { defineConfig, devices } from '@playwright/test';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROWSER_INFO, isBrowserId, type BrowserId } from './browsers.js';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)), '..');
const out = resolve(process.env.QAA_RUNNER_OUT || join(repoRoot, 'automation', '.artifacts', 'runner-out'));
// El runner acota el descubrimiento al ancestro comun de los specs de la
// corrida para no escanear directorios de artefactos que otros procesos
// crean/borran en paralelo. Sin esa pista mantiene el comportamiento historico.
const testDir = process.env.QAA_TEST_DIR ? resolve(process.env.QAA_TEST_DIR) : repoRoot;

const browserName = (process.env.QAA_BROWSER ?? 'chromium').trim();
if (!isBrowserId(browserName)) {
  throw new Error(`QAA_BROWSER must be one of chromium, firefox, webkit (got '${browserName}')`);
}
const browser: BrowserId = browserName;
const screenshot = process.env.QAA_SCREENSHOT === 'on' ? 'on' : 'only-on-failure';
// Matrix runs default to one worker: each browser is already an isolated
// process, and sequential cases avoid engine-level context races (seen in
// Firefox under load) without changing the legacy local worker count.
const requestedWorkers = Number(process.env.QAA_WORKERS ?? '');
const workers = Number.isInteger(requestedWorkers) && requestedWorkers > 0
  ? requestedWorkers
  : process.env.CI ? 1 : undefined;

export default defineConfig({
  testDir,
  outputDir: join(out, 'pw'),
  forbidOnly: !!process.env.CI,
  // One execution per Test Case. An in-run retry would re-execute side effects
  // and duplicate M-05 evidence (the store written by attempt 1 turns attempt 2
  // into REUSED); the raw report keeps only the last attempt, so a retried PASS
  // would also be indistinguishable from a first-try PASS.
  retries: 0,
  workers,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  reporter: [
    ['line'],
    ['json', { outputFile: join(out, 'results.raw.json') }],
  ],
  use: {
    headless: true,
    trace: 'retain-on-failure',
    screenshot,
    video: 'retain-on-failure',
  },
  projects: [{
    name: browser,
    use: {
      ...devices[BROWSER_INFO[browser].device],
      // Applied explicitly: the same logical viewport and device scale factor
      // across the matrix. Desktop Safari defaults to DPR 2; BROWSER_INFO
      // overrides it to 1 so all real PNGs match at 1280x720.
      viewport: BROWSER_INFO[browser].viewport,
      deviceScaleFactor: BROWSER_INFO[browser].deviceScaleFactor,
    },
  }],
});
