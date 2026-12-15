// M-07 — browser matrix tests.
//
// Unit tests cover the pure helpers, the comparison HTML and the JUnit adapter.
// Integration tests execute the real runner and the real browsers against the
// isolated demo app on a dedicated port (4210), so they never collide with the
// M-03 runner suite on 4173 or the temporary ports used by runner.infra.
// The E2E tests skip with an explicit reason when
// Firefox/WebKit are not installed locally; CI installs all three engines.

import { test, expect, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  BROWSER_INFO,
  browserStorePath,
  declaredBrowsers,
  parseBrowserSelection,
  type BrowserId,
} from '../runner/browsers';
import {
  buildReport,
  readImageSize,
  renderReportHtml,
  type BrowserRun,
  type ExecutionReport,
  type ReportCase,
} from '../runner/report';
import { renderJUnitXml } from '../runner/junit';

test.describe.configure({ mode: 'serial' });

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const RUNNER_JS = join(REPO_ROOT, 'automation', '.dist', 'runner', 'runner.js');
const ARTIFACTS_ROOT = join(REPO_ROOT, 'automation', '.artifacts', 'm07-tests');
const WEB_SUITE = 'SUITE-demo-qaa-web';
const API_SUITE = 'SUITE-demo-qaa-api';
const MATRIX_PORT = 4210;
const MATRIX_URL = `http://127.0.0.1:${MATRIX_PORT}/`;
const HEAL_MATRIX_PORT = 4211;

interface RunOutcome {
  code: number;
  stdout: string;
  stderr: string;
}

function runDir(name: string): string {
  const d = join(ARTIFACTS_ROOT, `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(d, { recursive: true });
  return d;
}

async function runRunner(args: string[], env: NodeJS.ProcessEnv = {}): Promise<RunOutcome> {
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [RUNNER_JS, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function toPosix(p: string): string {
  return p.split('\\').join('/');
}

function repoRel(absolute: string): string {
  return toPosix(resolve(REPO_ROOT, absolute)).replace(`${toPosix(REPO_ROOT)}/`, '');
}

function installerDir(): string {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (process.platform === 'darwin') return join(process.env.HOME ?? '', 'Library', 'Caches', 'ms-playwright');
  return join(process.env.HOME ?? '', '.cache', 'ms-playwright');
}

function installed(browser: BrowserId): boolean {
  const dir = installerDir();
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((name) => name.startsWith(`${browser}-`));
}

const HAS_CHROMIUM_FIREFOX = installed('chromium') && installed('firefox');
const HAS_ALL = HAS_CHROMIUM_FIREFOX && installed('webkit');

function writeMatrixManifest(
  name: string,
  overrides: {
    browsers?: BrowserId[];
    testCases?: unknown[];
    dataVerifications?: unknown[];
  } = {},
): string {
  const base = readJson<Record<string, any>>(join(REPO_ROOT, 'automation', 'manifests', `${WEB_SUITE}.json`));
  base.web_server = {
    command: `node automation/scripts/serve-demo.mjs ${MATRIX_PORT}`,
    url: MATRIX_URL,
    timeout_ms: 15000,
  };
  base.requirements.need.target.url = MATRIX_URL;
  base.requirements.need.browsers = overrides.browsers ?? ['chromium', 'firefox', 'webkit'];
  if (overrides.testCases) base.test_cases = overrides.testCases;
  if (overrides.dataVerifications) base.data_verifications = overrides.dataVerifications;
  mkdirSync(join(ARTIFACTS_ROOT, 'manifests'), { recursive: true });
  const file = join(ARTIFACTS_ROOT, 'manifests', `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  writeFileSync(file, JSON.stringify(base, null, 2), 'utf8');
  return file;
}

function writeHealMatrixManifest(name: string): string {
  const base = readJson<Record<string, any>>(join(REPO_ROOT, 'automation', 'manifests', 'SUITE-heal-demo-hc.json'));
  const url = `http://127.0.0.1:${HEAL_MATRIX_PORT}/`;
  base.web_server = {
    command: `node automation/scripts/serve-heal-demo.mjs ${HEAL_MATRIX_PORT}`,
    url,
    timeout_ms: 15000,
  };
  base.requirements.need.target.url = url;
  base.requirements.need.browsers = ['chromium', 'firefox'];
  mkdirSync(join(ARTIFACTS_ROOT, 'manifests'), { recursive: true });
  const file = join(ARTIFACTS_ROOT, 'manifests', `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  writeFileSync(file, JSON.stringify(base, null, 2), 'utf8');
  return file;
}

function missingHrefs(htmlPath: string): string[] {
  const html = readFileSync(htmlPath, 'utf8');
  const base = dirname(htmlPath);
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  const missing: string[] = [];
  for (const ref of refs) {
    if (ref.startsWith('#') || ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('data:')) continue;
    const clean = decodeURIComponent(ref.split('#')[0]);
    if (!existsSync(resolve(base, clean))) missing.push(ref);
  }
  return missing;
}

async function validateBundle(outDir: string): Promise<void> {
  const res = await execFileP('python', ['qa/tools/validate_contracts.py', '--bundle', outDir, '--json'], {
    cwd: REPO_ROOT,
    env: { ...process.env },
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  }).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? '' }));
  const report = JSON.parse(String(res.stdout)) as { valid: boolean; summary: { errors: number } };
  expect(report.valid).toBe(true);
  expect(report.summary.errors).toBe(0);
}

// ------------------------------------------------------------------------- //
// Unit: browser vocabulary / CLI parsing
// ------------------------------------------------------------------------- //

test('M-07 unit: browser selection accepts the supported ids in order and rejects invalid input', () => {
  const ok = parseBrowserSelection('chromium,firefox,webkit');
  expect(ok.errors).toEqual([]);
  expect(ok.browsers).toEqual(['chromium', 'firefox', 'webkit']);

  expect(parseBrowserSelection(' firefox , chromium ').browsers).toEqual(['firefox', 'chromium']);
  expect(parseBrowserSelection('').errors).not.toHaveLength(0);
  expect(parseBrowserSelection('chromium,').errors).not.toHaveLength(0);
  expect(parseBrowserSelection('chrome').errors.join(' ')).toContain("unsupported browser 'chrome'");
  expect(parseBrowserSelection('firefox,firefox').errors.join(' ')).toContain('duplicate browser');
});

test('M-07 unit: declared browsers are validated and an explicit shared store is namespaced', () => {
  expect(declaredBrowsers(['chromium', 'firefox']).errors).toEqual([]);
  expect(declaredBrowsers(['chromium', 'opera']).errors.join(' ')).toContain("unsupported declared browser 'opera'");
  expect(declaredBrowsers('chromium').errors.join(' ')).toContain('must be an array');

  expect(browserStorePath('/tmp/store.json', 'chromium')).toBe('/tmp/store.chromium.json');
  expect(browserStorePath('/tmp/store', 'webkit')).toBe('/tmp/store.webkit');
});

// ------------------------------------------------------------------------- //
// Unit: image dimensions (real file headers)
// ------------------------------------------------------------------------- //

function writePng(file: string, width: number, height: number): void {
  mkdirSync(dirname(file), { recursive: true });
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  writeFileSync(file, buf);
}

test('M-07 unit: screenshot dimensions are read from the real file header, never invented', () => {
  const dir = runDir('image-size');
  const png = join(dir, 'a.png');
  writePng(png, 1280, 720);
  expect(readImageSize(png)).toEqual({ width: 1280, height: 720 });

  const invalid = join(dir, 'not-an-image.png');
  writeFileSync(invalid, 'plain text');
  expect(readImageSize(invalid)).toBeNull();
  expect(readImageSize(join(dir, 'missing.png'))).toBeNull();
});

// ------------------------------------------------------------------------- //
// Unit: report model + comparison HTML
// ------------------------------------------------------------------------- //

function summaryFor(cases: ReportCase[]): BrowserRun['summary'] {
  const passed = cases.filter((c) => c.status === 'PASS').length;
  const failed = cases.filter((c) => c.status === 'FAIL').length;
  const blocked = cases.filter((c) => c.status === 'BLOCKED').length;
  const skipped = cases.filter((c) => c.status === 'SKIPPED').length;
  return {
    selected: cases.length,
    executed: passed + failed,
    passed,
    failed,
    errors: 0,
    blocked,
    skipped,
    omitted: 0,
  };
}

function makeCase(overrides: Partial<ReportCase> & { test_case_id: string; browser: BrowserId }): ReportCase {
  return {
    title: `Title ${overrides.test_case_id}`,
    status: 'PASS',
    duration_ms: 10,
    spec: 'automation/specs/demo-web/site.spec.ts',
    evidence: [],
    ...overrides,
  };
}

function makeRun(browser: BrowserId, cases: ReportCase[], overrides: Partial<BrowserRun> = {}): BrowserRun {
  const info = BROWSER_INFO[browser];
  return {
    browser,
    engine: info.engine,
    run_id: `R-UNIT-${browser}`,
    status: cases.some((c) => c.status === 'FAIL') ? 'FAIL' : cases.some((c) => c.status === 'SKIPPED' || c.status === 'BLOCKED') ? 'PARTIAL' : 'PASS',
    summary: summaryFor(cases),
    duration_ms: 100,
    capture: {
      screenshot: 'on',
      trace: 'retain-on-failure',
      video: 'retain-on-failure',
      device: info.device,
      viewport: info.viewport,
      device_scale_factor: info.deviceScaleFactor,
    },
    cases,
    ...overrides,
  };
}

function makeReport(runs: BrowserRun[], overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  const cases = runs.flatMap((r) => r.cases);
  const summary: BrowserRun['summary'] = {
    selected: cases.length,
    executed: cases.filter((c) => c.status === 'PASS' || c.status === 'FAIL').length,
    passed: cases.filter((c) => c.status === 'PASS').length,
    failed: cases.filter((c) => c.status === 'FAIL').length,
    errors: 0,
    blocked: cases.filter((c) => c.status === 'BLOCKED').length,
    skipped: cases.filter((c) => c.status === 'SKIPPED').length,
    omitted: 0,
  };
  return buildReport({
    run_id: 'R-UNIT',
    suite_id: 'SUITE-unit',
    app: 'demo',
    platform: 'web',
    started_at: '2026-01-01T00:00:00.000Z',
    ended_at: '2026-01-01T00:00:01.000Z',
    overall_status: summary.failed > 0 ? 'FAIL' : 'PASS',
    summary,
    cases,
    browser_runs: runs,
    preflight: { result: 'READY' },
    ...overrides,
  });
}

function htmlFor(report: ExecutionReport, outDir: string): string {
  return renderReportHtml(report, REPO_ROOT, outDir);
}

test('M-07 unit: legacy report keeps its fields and explains why there is no comparison', async ({ page }) => {
  const c = makeCase({ test_case_id: 'TC-LEGACY-1', browser: 'chromium' });
  const run = makeRun('chromium', [c]);
  const report = makeReport([run]);
  // A legacy report is not a browser_runs report: remove the matrix metadata.
  delete (report as { browser_runs?: BrowserRun[] }).browser_runs;
  const html = htmlFor(report, runDir('legacy-html'));

  expect(report.browser).toBeUndefined();
  expect(html).toContain('role="tablist"');
  expect(html).toContain('No hay al menos dos ejecuciones comparables');

  await page.setContent(html);
  await expect(page.getByRole('tab', { name: 'Comparativa' })).toBeVisible();
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  await expect(page.locator('#panel-compare')).toBeVisible();
  await expect(page.locator('#panel-compare table')).toHaveCount(0);
  await expect(page.locator('#panel-compare')).toContainText('No hay al menos dos ejecuciones comparables');
});

test('M-07 unit: a one-browser matrix is active but explains that two runs are needed', async ({ page }) => {
  const report = makeReport([
    makeRun('chromium', [makeCase({ test_case_id: 'TC-ONE-1', browser: 'chromium' })]),
  ]);
  expect(report.browser_runs).toHaveLength(1);
  const html = htmlFor(report, runDir('matrix-1-html'));
  expect(html).toContain('No hay al menos dos ejecuciones comparables');
  await page.setContent(html);
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  await expect(page.locator('#panel-compare')).toContainText('No hay al menos dos ejecuciones comparables');
  await expect(page.locator('#panel-compare table')).toHaveCount(0);
});

test('M-07 unit: two browsers render a matrix, a discrepancy and a missing case', async ({ page }) => {
  const a = makeCase({ test_case_id: 'TC-MATRIX-1', browser: 'chromium', status: 'PASS' });
  const b = makeCase({ test_case_id: 'TC-MATRIX-1', browser: 'firefox', status: 'FAIL', error: 'assertion failed' });
  const a2 = makeCase({ test_case_id: 'TC-MATRIX-2', browser: 'chromium', status: 'PASS' });
  const report = makeReport([makeRun('chromium', [a, a2]), makeRun('firefox', [b])]);
  const html = htmlFor(report, runDir('matrix-2-html'));

  expect(html).toContain('Discrepancia');
  expect(html).toContain('discrepancy-row');
  expect(html).toContain('Cobertura incompleta');
  expect(html).toContain('No ejecutado');
  expect(html).toContain('no demuestra por sí sola un defecto del producto');

  await page.setContent(html);
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  const headers = page.locator('#panel-compare table.compare-table thead th');
  await expect(headers).toHaveCount(3); // Test Case + 2 browsers
  await expect(page.locator('#panel-compare tr.discrepancy-row')).toHaveCount(1);
  await expect(page.locator('#panel-compare td.cmp-missing')).toContainText('No ejecutado');
});

test('M-07 unit: three browsers render three columns and mark non-comparable cases', async ({ page }) => {
  const runs = (['chromium', 'firefox', 'webkit'] as BrowserId[]).map((browser, index) =>
    makeRun(browser, [
      makeCase({
        test_case_id: 'TC-THREE-1',
        browser,
        title: browser === 'webkit' ? 'A different test with the same id' : 'Same test',
      }),
      makeCase({ test_case_id: 'TC-THREE-2', browser, status: index === 2 ? 'SKIPPED' : 'PASS' }),
    ]),
  );
  const report = makeReport(runs);
  const html = htmlFor(report, runDir('matrix-3-html'));
  expect(html).toContain('No comparable');

  await page.setContent(html);
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  await expect(page.locator('#panel-compare table.compare-table thead th')).toHaveCount(4);
  await expect(page.locator('#panel-compare tr.not-comparable-row')).toHaveCount(1);
  // The non-equivalent case must not be presented as a browser discrepancy.
  await expect(page.locator('#panel-compare tr.not-comparable-row .tag.discrepancy')).toHaveCount(0);
  // A real status difference between equivalent tests is still flagged.
  await expect(page.locator('#panel-compare tr.discrepancy-row')).toHaveCount(1);
});

test('M-07 unit: captures distinguish missing, scale-explained and real dimension mismatches', async ({ page }) => {
  const dir = runDir('captures');
  const shotA = join(dir, 'chromium.png');
  const shotB = join(dir, 'firefox.png');
  const shotC = join(dir, 'webkit.png');
  const shotD = join(dir, 'small.png');
  writePng(shotA, 1280, 720);
  writePng(shotB, 1280, 720);
  writePng(shotC, 2560, 1440);
  writePng(shotD, 640, 480);

  const cases = [
    makeCase({ test_case_id: 'TC-SHOT-SCALE', browser: 'chromium', evidence: [repoRel(shotA)] }),
    makeCase({ test_case_id: 'TC-SHOT-SCALE', browser: 'webkit', evidence: [repoRel(shotC)] }),
    makeCase({ test_case_id: 'TC-SHOT-MISSING', browser: 'chromium', evidence: [repoRel(shotB)] }),
    makeCase({ test_case_id: 'TC-SHOT-MISSING', browser: 'firefox', evidence: [] }),
    makeCase({ test_case_id: 'TC-SHOT-DIFF', browser: 'chromium', evidence: [repoRel(shotA)] }),
    makeCase({ test_case_id: 'TC-SHOT-DIFF', browser: 'firefox', evidence: [repoRel(shotD)] }),
  ];
  // This synthetic case keeps the DPR-2 scenario to prove the report can still
  // distinguish a scale-only difference. The real matrix now forces DPR 1.
  const runs = (['chromium', 'firefox', 'webkit'] as BrowserId[]).map((browser) => {
    const run = makeRun(browser, cases.filter((c) => c.browser === browser));
    if (browser === 'webkit') run.capture.device_scale_factor = 2;
    return run;
  });
  const report = makeReport(runs);
  const html = htmlFor(report, dir);

  expect(html).toContain('Resolución distinta por deviceScaleFactor');
  expect(html).toContain('El viewport lógico es equivalente');
  expect(html).toContain('Sin captura');
  expect(html).toContain('Dimensiones distintas entre capturas');
  expect(html).toContain('1280×720 px');
  expect(html).toContain('2560×1440 px');

  await page.setContent(html);
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  await expect(page.locator('#panel-compare img')).toHaveCount(5);
  // Every browser without an image for a present case shows the explicit label.
  await expect(page.locator('#panel-compare .no-shot')).toHaveCount(4);
});

test('M-07 unit: dynamic content is escaped and comparison links are relative', async ({ page }) => {
  const dir = runDir('xss');
  const image = join(dir, 'shot.png');
  writePng(image, 1280, 720);
  const payload = '"><script>alert(1)</script>';
  const caseA = makeCase({
    test_case_id: 'TC-XSS-1',
    browser: 'chromium',
    title: payload,
    evidence: [repoRel(image)],
  });
  const caseB = makeCase({
    test_case_id: 'TC-XSS-1',
    browser: 'firefox',
    title: payload,
    evidence: [repoRel(image)],
  });
  const report = makeReport([makeRun('chromium', [caseA]), makeRun('firefox', [caseB])]);
  const html = htmlFor(report, dir);

  expect(html).not.toContain(payload);
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toContain('javascript:');

  await page.setContent(html);
  await page.getByRole('tab', { name: 'Comparativa' }).click();
  const imgs = page.locator('#panel-compare img');
  await expect(imgs).toHaveCount(2);
  for (const src of await imgs.evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''))) {
    expect(src).not.toContain('\\');
    expect(src.startsWith('/') || src.startsWith('file:') || src.includes('://')).toBe(false);
  }
});

test('M-07 unit: tabs support keyboard navigation with ARIA roles', async ({ page }) => {
  const report = makeReport([
    makeRun('chromium', [makeCase({ test_case_id: 'TC-TAB-1', browser: 'chromium' })]),
    makeRun('firefox', [makeCase({ test_case_id: 'TC-TAB-1', browser: 'firefox' })]),
  ]);
  await page.setContent(htmlFor(report, runDir('tabs')));

  const summaryTab = page.getByRole('tab', { name: 'Resumen' });
  const compareTab = page.getByRole('tab', { name: 'Comparativa' });
  await expect(summaryTab).toHaveAttribute('aria-selected', 'true');
  await expect(compareTab).toHaveAttribute('aria-controls', 'panel-compare');

  await compareTab.click();
  await expect(compareTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#panel-compare')).toBeVisible();
  await expect(page.locator('#panel-summary')).toBeHidden();

  await compareTab.press('ArrowLeft');
  await expect(summaryTab).toBeFocused();
  await expect(summaryTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#panel-summary')).toBeVisible();

  const a11yTab = page.getByRole('tab', { name: 'Accesibilidad' });
  await expect(a11yTab).toHaveAttribute('aria-controls', 'panel-a11y');

  await summaryTab.press('End');
  await expect(a11yTab).toBeFocused();
  await expect(a11yTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#panel-a11y')).toBeVisible();
  await expect(page.locator('#panel-summary')).toBeHidden();

  await a11yTab.press('ArrowLeft');
  await expect(compareTab).toBeFocused();
  await expect(compareTab).toHaveAttribute('aria-selected', 'true');

  await compareTab.press('Home');
  await expect(summaryTab).toBeFocused();
});

// ------------------------------------------------------------------------- //
// Unit: JUnit coherence
// ------------------------------------------------------------------------- //

async function parseJUnit(page: Page, xml: string): Promise<{
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  cases: Array<{ name: string; classname: string; failure: boolean; error: boolean; skipped: boolean }>;
  properties: Record<string, string>;
}> {
  return page.evaluate((raw) => {
    const doc = new DOMParser().parseFromString(raw, 'application/xml');
    const suite = doc.querySelector('testsuite');
    const properties: Record<string, string> = {};
    doc.querySelectorAll('testsuite > properties > property').forEach((p) => {
      properties[p.getAttribute('name') ?? ''] = p.getAttribute('value') ?? '';
    });
    return {
      tests: Number(suite?.getAttribute('tests') ?? 0),
      failures: Number(suite?.getAttribute('failures') ?? 0),
      errors: Number(suite?.getAttribute('errors') ?? 0),
      skipped: Number(suite?.getAttribute('skipped') ?? 0),
      cases: [...doc.querySelectorAll('testcase')].map((c) => ({
        name: c.getAttribute('name') ?? '',
        classname: c.getAttribute('classname') ?? '',
        failure: c.querySelector('failure') !== null,
        error: c.querySelector('error') !== null,
        skipped: c.querySelector('skipped') !== null,
      })),
      properties,
    };
  }, xml);
}

test('M-07 unit: JUnit identifies each browser and keeps consolidated counters', async ({ page }) => {
  const runs = (['chromium', 'firefox'] as BrowserId[]).map((browser) =>
    makeRun(browser, [
      makeCase({ test_case_id: 'TC-JU-1', browser }),
      makeCase({ test_case_id: 'TC-JU-2', browser, status: browser === 'firefox' ? 'FAIL' : 'PASS' }),
    ]),
  );
  const report = makeReport(runs);
  const parsed = await parseJUnit(page, renderJUnitXml(report));

  expect(parsed.tests).toBe(4);
  expect(parsed.failures).toBe(1);
  expect(parsed.errors).toBe(0);
  expect(parsed.cases.map((c) => c.classname).sort()).toEqual([
    'SUITE-unit.chromium',
    'SUITE-unit.chromium',
    'SUITE-unit.firefox',
    'SUITE-unit.firefox',
  ]);
  expect(parsed.properties.browsers).toBe('chromium,firefox');
  expect(parsed.properties['browser.firefox.status']).toBe('FAIL');
  expect(parsed.cases.every((c) => c.name.includes('TC-JU-'))).toBe(true);
});

test('M-07 unit: JUnit represents data-verification failures without inventing product cases', async ({ page }) => {
  const runs = (['chromium', 'firefox'] as BrowserId[]).map((browser) =>
    makeRun(browser, [makeCase({ test_case_id: 'TC-DV-1', browser })]),
  );
  const report = makeReport(runs);
  report.summary.failed = 1;
  report.overall_status = 'FAIL';

  const parsed = await parseJUnit(page, renderJUnitXml(report));
  expect(parsed.tests).toBe(3); // 2 product cases + 1 session-level verification failure
  expect(parsed.failures).toBe(1);
  expect(parsed.properties['data_verification.failures']).toBe('1');
  expect(parsed.cases.some((c) => c.name === 'DATA-VERIFICATION-FAIL-1' && c.failure)).toBe(true);
  expect(parsed.cases.every((c) => !c.name.startsWith('TC-DV-1') || !c.failure)).toBe(true);
});

// ------------------------------------------------------------------------- //
// Integration: CLI validation
// ------------------------------------------------------------------------- //

test('M-07 cli: invalid browsers and api suites exit 2 before executing', async () => {
  const out = runDir('cli-invalid');

  const invalid = await runRunner(['--suite', WEB_SUITE, '--out', out, '--browsers', 'chromium,opera']);
  expect(invalid.code).toBe(2);
  expect(`${invalid.stdout}${invalid.stderr}`).toContain("unsupported browser 'opera'");

  const duplicated = await runRunner(['--suite', WEB_SUITE, '--out', out, '--browsers', 'firefox,firefox']);
  expect(duplicated.code).toBe(2);
  expect(`${duplicated.stdout}${duplicated.stderr}`).toContain('duplicate browser');

  const empty = await runRunner(['--suite', WEB_SUITE, '--out', out, '--browsers', '']);
  expect(empty.code).toBe(2);

  const api = await runRunner(['--suite', API_SUITE, '--out', out, '--browsers', 'chromium']);
  expect(api.code).toBe(2);
  expect(`${api.stdout}${api.stderr}`).toContain('only supported for web/pwa');

  const manifest = writeMatrixManifest('undeclared', { browsers: ['chromium'] });
  const undeclared = await runRunner(['--suite', WEB_SUITE, '--manifest', manifest, '--out', runDir('cli-undeclared'), '--browsers', 'firefox']);
  expect(undeclared.code).toBe(2);
  expect(`${undeclared.stdout}${undeclared.stderr}`).toContain('not declared as supported');
  expect(existsSync(join(out, 'report.json'))).toBe(false);
});

test('M-07 cli: a missing browser blocks the whole matrix with exit 3 and explicit causes', async () => {
  test.setTimeout(60_000);
  const manifest = writeMatrixManifest('missing-browser', { browsers: ['chromium', 'firefox'] });
  const out = runDir('cli-blocked');
  const emptyBrowsers = runDir('empty-browsers');
  const res = await runRunner(
    ['--suite', WEB_SUITE, '--manifest', manifest, '--out', out, '--browsers', 'chromium,firefox'],
    { PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers },
  );
  expect(res.code).toBe(3);
  expect(`${res.stdout}${res.stderr}`).toContain('pre-flight BLOCKED');

  const report = readJson<ExecutionReport>(join(out, 'report.json'));
  expect(report.overall_status).toBe('BLOCKED');
  expect(report.browser_runs).toHaveLength(2);
  expect(report.browser_runs?.every((r) => r.status === 'BLOCKED')).toBe(true);
  expect(report.cases.every((c) => c.status === 'BLOCKED')).toBe(true);
  expect(report.browser_runs?.every((r) => r.cases.every((c) => c.status === 'BLOCKED'))).toBe(true);
  expect(report.preflight.result).toBe('BLOCKED');
  expect(report.preflight.blocked_reasons?.join(' ')).toContain('chromium');
  expect(report.preflight.blocked_reasons?.join(' ')).toContain('firefox');
  expect(existsSync(join(out, 'browsers'))).toBe(false);
  expect(existsSync(join(out, 'browsers', 'chromium', 'results.raw.json'))).toBe(false);
  await validateBundle(out);
});

// ------------------------------------------------------------------------- //
// Integration: real matrix (Chromium + Firefox)
// ------------------------------------------------------------------------- //

test('M-07 matrix: Chromium + Firefox pass with isolated evidence and coherent JSON/HTML/JUnit', async ({ page }) => {
  test.skip(!HAS_CHROMIUM_FIREFOX, 'Chromium/Firefox not installed; run npm run browsers:install:all');
  test.setTimeout(120_000);
  const manifest = writeMatrixManifest('matrix2');
  const out = runDir('matrix2');
  try {
    const res = await runRunner(['--suite', WEB_SUITE, '--manifest', manifest, '--out', out, '--browsers', 'chromium,firefox', '--junit']);
    expect(res.code, `${res.stdout}\n${res.stderr}`).toBe(0);

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('PASS');
    expect(report.summary).toMatchObject({ selected: 4, executed: 4, passed: 4, failed: 0, errors: 0, omitted: 0 });
    expect(report.browser_runs?.map((r) => r.browser)).toEqual(['chromium', 'firefox']);
    expect(report.browser_runs?.every((r) => r.status === 'PASS')).toBe(true);
    expect(report.browser_runs?.flatMap((r) => r.cases).every((c) => c.browser !== undefined)).toBe(true);
    expect(new Set(report.browser_runs?.map((r) => r.run_id)).size).toBe(2);

    const screenshots = report.browser_runs?.flatMap((r) =>
      r.cases.flatMap((c) => c.evidence.filter((e) => e.endsWith('.png')))) ?? [];
    expect(screenshots).toHaveLength(4);
    expect(new Set(screenshots).size).toBe(4); // no overwrite between cases/browsers
    for (const ev of screenshots) expect(existsSync(resolve(REPO_ROOT, ev))).toBe(true);
    for (const run of report.browser_runs ?? []) {
      expect(run.report_json).toContain(`/browsers/${run.browser}/report.json`);
      expect(run.report_html).toContain(`/browsers/${run.browser}/report.html`);
      expect(run.evidence_dir).toContain(`/browsers/${run.browser}/evidence`);
      for (const c of run.cases) {
        expect(c.evidence.some((e) => e.includes(`/browsers/${run.browser}/evidence/`))).toBe(true);
        expect(c.evidence.some((e) => e.split('/').pop()?.startsWith(`${c.test_case_id}_`))).toBe(true);
        expect(readImageSize(resolve(REPO_ROOT, c.evidence.find((e) => e.endsWith('.png')) as string))).toEqual({ width: 1280, height: 720 });
      }
      expect(readJson<{ browser?: string }>(resolve(REPO_ROOT, run.report_json as string)).browser).toBe(run.browser);
    }

    const trace = readJson<{ traces: Array<{ trace_id: string; browser?: string; run_id: string }> }>(join(out, 'execution_trace.json'));
    expect(trace.traces).toHaveLength(4);
    expect(new Set(trace.traces.map((t) => t.trace_id)).size).toBe(4);
    expect(new Set(trace.traces.map((t) => t.run_id)).size).toBe(2);
    expect(trace.traces.every((t) => t.browser !== undefined)).toBe(true);

    const html = readFileSync(join(out, 'report.html'), 'utf8');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('compare-table');
    expect(html).toContain('Dimensiones coincidentes');
    expect((html.match(/<img /g) ?? []).length).toBe(4);
    expect(missingHrefs(join(out, 'report.html'))).toEqual([]);

    const perBrowserHtml = readFileSync(resolve(REPO_ROOT, report.browser_runs![0].report_html as string), 'utf8');
    expect(perBrowserHtml).toContain('role="tablist"');
    expect(perBrowserHtml).toContain('No hay al menos dos ejecuciones comparables');

    const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
    const parsed = await parseJUnit(page, junit);
    expect(parsed.tests).toBe(4);
    expect(parsed.failures).toBe(0);
    expect(parsed.properties.browsers).toBe('chromium,firefox');
    expect(parsed.cases.map((c) => c.classname).sort()).toEqual([
      'SUITE-demo-qaa-web.chromium',
      'SUITE-demo-qaa-web.chromium',
      'SUITE-demo-qaa-web.firefox',
      'SUITE-demo-qaa-web.firefox',
    ]);
    expect(parsed.cases.every((c) => c.name.includes('TC-DEMO-WEB-'))).toBe(true);

    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------- //
// Integration: three real engines
// ------------------------------------------------------------------------- //

test('M-07 matrix: Chromium + Firefox + WebKit pass and document real capture conditions', async () => {
  test.skip(!HAS_ALL, 'Firefox/WebKit not installed; run npm run browsers:install:all');
  test.setTimeout(180_000);
  const manifest = writeMatrixManifest('matrix3');
  const out = runDir('matrix3');
  try {
    const res = await runRunner([
      '--suite', WEB_SUITE, '--manifest', manifest, '--out', out,
      '--browsers', 'chromium,firefox,webkit', '--junit',
    ]);
    expect(res.code, `${res.stdout}\n${res.stderr}`).toBe(0);

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('PASS');
    expect(report.summary).toMatchObject({ selected: 6, executed: 6, passed: 6, failed: 0, omitted: 0 });
    expect(report.browser_runs).toHaveLength(3);
    expect(report.browser_runs?.map((r) => r.engine)).toEqual(['Blink', 'Gecko', 'WebKit']);

    for (const run of report.browser_runs ?? []) {
      expect(run.capture.screenshot).toBe('on');
      expect(run.capture.viewport).toEqual({ width: 1280, height: 720 });
      expect(run.capture.device_scale_factor).toBe(1);
      for (const c of run.cases) {
        const png = c.evidence.find((e) => e.endsWith('.png')) as string;
        const size = readImageSize(resolve(REPO_ROOT, png));
        expect(size).toEqual({ width: 1280, height: 720 });
      }
    }

    const html = readFileSync(join(out, 'report.html'), 'utf8');
    expect(html).toContain('Dimensiones coincidentes');
    expect(html).not.toContain('Resolución distinta por deviceScaleFactor');
    expect(html).not.toContain('2560×1440 px');
    expect((html.match(/<img /g) ?? []).length).toBe(6);
    expect(missingHrefs(join(out, 'report.html'))).toEqual([]);

    const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
    const parsedCases = (junit.match(/<testcase /g) ?? []).length;
    expect(parsedCases).toBe(6);
    for (const browser of ['chromium', 'firefox', 'webkit']) {
      expect(junit).toContain(`classname="SUITE-demo-qaa-web.${browser}"`);
    }
    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------- //
// Integration: infrastructure error isolation
// ------------------------------------------------------------------------- //

test('M-07 matrix: an infrastructure error in one browser is recorded and the remaining browser still runs', async () => {
  test.skip(!HAS_CHROMIUM_FIREFOX, 'Chromium/Firefox not installed; run npm run browsers:install:all');
  test.setTimeout(120_000);
  const spec = join(ARTIFACTS_ROOT, `infra-probe-${Date.now()}.spec.ts`);
  mkdirSync(dirname(spec), { recursive: true });
  writeFileSync(
    spec,
    [
      "import { test, expect } from '@playwright/test';",
      "if (process.env.QAA_BROWSER === 'firefox') {",
      "  throw new Error('simulated infrastructure failure at spec load (firefox)');",
      '}',
      "test('m07 infra probe', async () => { expect(1).toBe(1); });",
      '',
    ].join('\n'),
    'utf8',
  );
  const testCase = {
    test_case_id: 'TC-M07-INFRA-1',
    title: 'M07 infrastructure probe',
    spec: repoRel(spec),
    test_name: 'm07 infra probe',
    expected_result: 'probe passes',
  };
  const manifest = writeMatrixManifest('infra', { browsers: ['firefox', 'webkit'], testCases: [testCase] });
  const out = runDir('infra');
  try {
    const res = await runRunner([
      '--suite', WEB_SUITE, '--manifest', manifest, '--out', out,
      '--browsers', 'firefox,webkit', '--junit',
    ]);
    expect(res.code).toBe(1);
    expect(`${res.stdout}${res.stderr}`).toContain('infrastructure error');

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('FAIL');
    expect(report.summary).toMatchObject({ selected: 2, executed: 1, passed: 1, failed: 0, omitted: 1 });
    const firefox = report.browser_runs?.find((r) => r.browser === 'firefox');
    const webkit = report.browser_runs?.find((r) => r.browser === 'webkit');
    expect(firefox?.status).toBe('FAIL');
    expect(firefox?.cases).toHaveLength(0);
    expect(firefox?.infrastructure_errors?.join(' ')).toContain('simulated infrastructure failure');
    expect(webkit?.status).toBe('PASS');
    expect(webkit?.cases).toHaveLength(1);
    expect(report.infrastructure_errors.join(' ')).toContain('[firefox]');
    expect(report.infrastructure_errors.join(' ')).toContain('simulated infrastructure failure');

    const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
    expect(junit).toContain('INFRASTRUCTURE-ERROR-1');
    expect(junit).toContain('SUITE-demo-qaa-web.webkit');
    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('M-07 matrix: a selected Test Case without a result fails the browser instead of a global PASS', async () => {
  test.skip(!HAS_CHROMIUM_FIREFOX, 'Chromium/Firefox not installed; run npm run browsers:install:all');
  test.setTimeout(120_000);
  const base = readJson<{ test_cases: Array<Record<string, any>> }>(
    join(REPO_ROOT, 'automation', 'manifests', `${WEB_SUITE}.json`),
  );
  // The suite still declares both cases, but Playwright will only run the
  // first one: the runner must not turn the missing result into an omission
  // that leaves the matrix green.
  const testCases = base.test_cases.map((tc, index) => (
    index === 1 ? { ...tc, test_name: `${tc.test_name} (not present in the spec)` } : tc
  ));
  const manifest = writeMatrixManifest('missing-result', {
    browsers: ['chromium', 'firefox'],
    testCases,
  });
  const out = runDir('missing-result');
  try {
    const res = await runRunner([
      '--suite', WEB_SUITE, '--manifest', manifest, '--out', out,
      '--browsers', 'chromium,firefox', '--junit',
    ]);
    expect(res.code).toBe(1);

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('FAIL');
    // The runner refuses to map a partial result: the whole browser execution
    // is treated as an infrastructure error instead of reporting one PASS.
    expect(report.summary).toMatchObject({ selected: 4, executed: 0, passed: 0, failed: 0, omitted: 4 });
    expect(report.browser_runs).toHaveLength(2);
    for (const run of report.browser_runs ?? []) {
      expect(run.status).toBe('FAIL');
      expect(run.cases).toHaveLength(0);
      expect(run.summary.omitted).toBe(2);
      expect(run.infrastructure_errors?.join(' ')).toContain("no automated test matched Test Case 'TC-DEMO-WEB-2'");
    }
    expect(report.infrastructure_errors.join(' ')).toContain('[chromium]');
    expect(report.infrastructure_errors.join(' ')).toContain('[firefox]');
    expect(report.infrastructure_errors.join(' ')).toContain('TC-DEMO-WEB-2');

    const html = readFileSync(join(out, 'report.html'), 'utf8');
    expect(html).toContain('No hay Test Cases ejecutados para comparar.');
    expect(html).not.toContain('class="compare-table"');

    const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
    expect(junit).toContain('INFRASTRUCTURE-ERROR-1');
    expect(junit).toContain('INFRASTRUCTURE-ERROR-2');
    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------- //
// Integration: M-06 once per session
// ------------------------------------------------------------------------- //

test('M-07 matrix: M-06 data verifications execute once and do not distort per-browser counters', async () => {
  test.skip(!HAS_CHROMIUM_FIREFOX, 'Chromium/Firefox not installed; run npm run browsers:install:all');
  test.setTimeout(120_000);
  const out = runDir('m06');
  const dbPath = join(out, 'demo.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);');
  db.exec("INSERT INTO items (name) VALUES ('a'), ('b'), ('c');");
  db.close();

  const manifest = writeMatrixManifest('m06', {
    dataVerifications: [
      {
        verification_id: 'DV-M07-PASS',
        description: 'M-07 session probe: items count is 3',
        test_case_id: 'TC-DEMO-WEB-1',
        database: repoRel(dbPath),
        query: 'SELECT COUNT(*) as cnt FROM items',
        expected: { type: 'column_value', column: 'cnt', value: 3, operator: '=' },
      },
      {
        verification_id: 'DV-M07-FAIL',
        description: 'M-07 session probe: declared count is wrong on purpose',
        test_case_id: 'TC-DEMO-WEB-2',
        database: repoRel(dbPath),
        query: 'SELECT COUNT(*) as cnt FROM items',
        expected: { type: 'column_value', column: 'cnt', value: 99, operator: '=' },
      },
    ],
  });
  try {
    const res = await runRunner(['--suite', WEB_SUITE, '--manifest', manifest, '--out', out, '--browsers', 'chromium,firefox', '--junit']);
    expect(res.code).toBe(1);

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('FAIL');
    expect(report.summary).toMatchObject({ selected: 4, executed: 4, passed: 4, failed: 1, errors: 0, omitted: 0 });
    expect(report.browser_runs?.every((r) => r.status === 'PASS')).toBe(true);
    expect(report.browser_runs?.every((r) => r.summary.failed === 0 && r.summary.errors === 0)).toBe(true);

    expect(existsSync(join(out, 'data_verification.json'))).toBe(true);
    for (const browser of ['chromium', 'firefox']) {
      expect(existsSync(join(out, 'browsers', browser, 'data_verification.json'))).toBe(false);
    }

    const consolidated = readJson<{ traces: Array<{ browser: string; data_verifications?: Array<{ verification_id: string; status: string }> }> }>(
      join(out, 'execution_trace.json'),
    );
    expect(consolidated.traces).toHaveLength(4);
    expect(consolidated.traces.filter((t) => t.data_verifications?.length).length).toBe(4);
    const passVerification = consolidated.traces.find((t) => t.data_verifications?.some((d) => d.verification_id === 'DV-M07-PASS'));
    expect(passVerification?.data_verifications?.find((d) => d.verification_id === 'DV-M07-PASS')?.status).toBe('PASS');

    for (const browser of ['chromium', 'firefox']) {
      const browserTrace = readJson<{ traces: Array<{ data_verifications?: unknown[] }> }>(
        join(out, 'browsers', browser, 'execution_trace.json'),
      );
      expect(browserTrace.traces.every((t) => !t.data_verifications)).toBe(true);
    }

    const junit = readFileSync(join(out, 'junit.xml'), 'utf8');
    expect(junit).toContain('DATA-VERIFICATION-FAIL-1');
    expect(junit).toContain('data_verification.failures');
    expect((junit.match(/<failure /g) ?? []).length).toBe(1);
    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------- //
// Integration: M-05 compatibility + store isolation
// ------------------------------------------------------------------------- //

test('M-07 matrix: M-05 auto-healing works per browser and an explicit store is namespaced', async () => {
  test.skip(!HAS_CHROMIUM_FIREFOX, 'Chromium/Firefox not installed; run npm run browsers:install:all');
  test.setTimeout(240_000);
  const manifest = writeHealMatrixManifest('heal');
  const out = runDir('heal');
  const sharedStore = join(out, 'shared-store.json');
  try {
    const res = await runRunner([
      '--suite', 'SUITE-heal-demo-hc', '--manifest', manifest, '--out', out,
      '--browsers', 'chromium,firefox', '--autoheal-store', sharedStore, '--junit',
    ]);
    expect(res.code, `${res.stdout}\n${res.stderr}`).toBe(0);

    const report = readJson<ExecutionReport>(join(out, 'report.json'));
    expect(report.overall_status).toBe('PASS');
    expect(report.summary).toMatchObject({ selected: 16, executed: 16, passed: 16, failed: 0, omitted: 0 });
    expect(report.browser_runs).toHaveLength(2);
    expect(report.browser_runs?.every((r) => r.cases.length === 8 && r.status === 'PASS')).toBe(true);
    expect(report.auto_healing?.mode).toBe('HIGH_CONFIDENCE');
    expect(report.auto_healing?.recoveries_used).toBeGreaterThan(0);

    // An explicit store shared across runs is still isolated per engine.
    expect(existsSync(`${sharedStore.replace(/\.json$/, '')}.chromium.json`)).toBe(true);
    expect(existsSync(`${sharedStore.replace(/\.json$/, '')}.firefox.json`)).toBe(true);
    expect(existsSync(sharedStore)).toBe(false);
    for (const browser of ['chromium', 'firefox']) {
      const store = readJson<{ alternatives?: Record<string, unknown> }>(
        `${sharedStore.replace(/\.json$/, '')}.${browser}.json`,
      );
      expect(store).toBeTruthy();
    }
    await validateBundle(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
