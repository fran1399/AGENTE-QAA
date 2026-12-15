// M-09 — Integration tests for accessibility scanning.
//
// These tests launch a real Playwright browser and scan a page for
// accessibility issues. They verify that the accessibility scanner
// produces correct results when run against actual DOM content.

import { test, expect } from '@playwright/test';
import { scanAccessibility, type A11yScanResult } from '../runner/accessibility';

test.describe('M-09 integration: accessibility scanning with real browser', () => {
  test('detects missing page title', async ({ page }) => {
    await page.setContent('<html><body><h1>Hello</h1></body></html>');
    const result = await scanAccessibility(page, 'TC-TITLE-1', 'chromium');

    expect(result.scanCompleted).toBe(true);
    expect(result.status).toBe('FAIL');
    expect(result.total_findings).toBeGreaterThan(0);
    const titleFinding = result.findings.find((f: any) => f.rule_id === 'page-title');
    expect(titleFinding).toBeDefined();
    expect(titleFinding?.severity).toBe('serious');
  });

  test('detects image without alt text', async ({ page }) => {
    await page.setContent('<html><head><title>Test</title></head><body><img src="x.png"></body></html>');
    const result = await scanAccessibility(page, 'TC-IMG-1', 'chromium');

    expect(result.scanCompleted).toBe(true);
    const imgFinding = result.findings.find((f: any) => f.rule_id === 'image-alt');
    expect(imgFinding).toBeDefined();
    expect(imgFinding?.severity).toBe('serious');
  });

  test('detects button without accessible name', async ({ page }) => {
    await page.setContent('<html><head><title>Test</title></head><body><button>Click</button></body></html>');
    const result = await scanAccessibility(page, 'TC-BTN-1', 'chromium');

    expect(result.scanCompleted).toBe(true);
    const btnFinding = result.findings.find((f: any) => f.rule_id === 'button-name');
    // Button with text content should have an accessible name, so no finding
    expect(btnFinding).toBeUndefined();
  });

  test('button without text is flagged', async ({ page }) => {
    await page.setContent('<html><head><title>Test</title></head><body><button></button></body></html>');
    const result = await scanAccessibility(page, 'TC-BTN-2', 'chromium');

    expect(result.scanCompleted).toBe(true);
    const btnFinding = result.findings.find((f: any) => f.rule_id === 'button-name');
    expect(btnFinding).toBeDefined();
    expect(btnFinding?.severity).toBe('serious');
  });

  test('detects missing main landmark', async ({ page }) => {
    await page.setContent('<html><head><title>Test</title></head><body><div>Content</div></body></html>');
    const result = await scanAccessibility(page, 'TC-MAIN-1', 'chromium');

    expect(result.scanCompleted).toBe(true);
    const mainFinding = result.findings.find((f: any) => f.rule_id === 'main-landmark');
    expect(mainFinding).toBeDefined();
    expect(mainFinding?.severity).toBe('moderate');
  });

  test('passing page produces MATCH status', async ({ page }) => {
    await page.setContent(`
      <html>
        <head><title>Test Page</title></head>
        <body>
          <main>
            <h1>Heading</h1>
            <img src="x.png" alt="description">
            <button>Submit</button>
            <a href="/">Link</a>
          </main>
        </body>
      </html>
    `);
    const result = await scanAccessibility(page, 'TC-PASS-1', 'chromium');

    expect(result.scanCompleted).toBe(true);
    expect(result.status).toBe('PASS');
    expect(result.total_findings).toBe(0);
  });

  test('returns correct browser and test_case_id', async ({ page }) => {
    await page.setContent('<html><head><title>Test</title></head><body></body></html>');
    const result = await scanAccessibility(page, 'TC-ID-1', 'firefox');

    expect(result.test_case_id).toBe('TC-ID-1');
    expect(result.browser).toBe('firefox');
    expect(result.url).toContain('about:blank');
  });
});
