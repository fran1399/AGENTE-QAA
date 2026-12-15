// Shared helpers for runner-managed automation (M-03).
//
// These helpers are imported by the automated specs (Playwright Test). The
// runner sets `QAA_TARGET_URL` before launching Playwright; a spec must never
// hardcode a target or print credential values.

import type { TestInfo } from '@playwright/test';
import { scanAccessibility, type A11yScanResult } from './accessibility.js';

/** Base URL of the target application under test (set by the M-03 runner). */
export function targetUrl(): string {
  const t = (process.env.QAA_TARGET_URL ?? '').trim();
  if (!t) {
    throw new Error('QAA_TARGET_URL is not set (the M-03 runner sets it before launching Playwright)');
  }
  return t.replace(/\/+$/, '');
}

/** One explicit assertion performed by an automated Test Case. */
export interface AssertionItem {
  assertion: string;
  passed: boolean;
  detail?: string;
}

/** Records an explicit assertion so it can be attached as evidence. */
export function recordAssertion(assertions: AssertionItem[], assertion: string, passed: boolean, detail?: string): void {
  assertions.push({ assertion, passed, ...(detail ? { detail } : {}) });
}

/** Attaches the assertion log to the test so the runner promotes it to evidence. */
export async function attachAssertions(testInfo: TestInfo, assertions: AssertionItem[]): Promise<void> {
  await testInfo.attach('assertions.json', {
    contentType: 'application/json',
    body: JSON.stringify(assertions, null, 2),
  });
}

/** Attaches an accessibility scan of the current page as evidence.
 *
 * The spec calls this at the end of a test (or when it reaches a stable
 * DOM state) to record accessibility findings. The runner later reads the
 * attached JSON and includes it in the execution report.
 *
 * The attachment file name is `a11y-<test_case_id>.json` so the runner can
 * map it back to the Test Case.
 */
export async function attachAccessibility(
  testInfo: TestInfo,
  page: import('@playwright/test').Page,
  test_case_id: string,
  browser: string,
): Promise<void> {
  const result = await scanAccessibility(page, test_case_id, browser);
  await testInfo.attach(`a11y-${test_case_id}.json`, {
    contentType: 'application/json',
    body: JSON.stringify(result, null, 2),
  });
}