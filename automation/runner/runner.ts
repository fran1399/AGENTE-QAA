#!/usr/bin/env node
/**
 * M-03 — Reusable automation runner for the QA Agent.
 *
 * Executes persisted automated Test Cases (Playwright Test, Web + API) through
 * reproducible CLI commands, without requiring an AI model for each step.
 *
 * Flow per run (documented in docs/architecture/RUNNER-M03.md):
 *   1. load + validate a suite manifest (automation/manifests/<suite_id>.json);
 *   2. resolve the selected Test Cases and their spec files;
 *   3. start the suite's isolated web server (if declared);
 *   4. run the M-04 pre-flight detector (python) — READY or BLOCKED with causes;
 *   5. run Playwright Test with the selected spec files (custom config);
 *   6. map raw results to Test Case traces and promote evidence;
 *   7. write `execution_trace.json` (execution-trace contract, M-01 valid),
 *      `preflight_record.json` (pre-flight-record, M-01 valid) and
 *      `summary.json` under `<out>`.
 *
 * The runner records status PASS/FAIL/SKIPPED and the evidence; it NEVER
 * classifies a FAIL as an APP_BUG (that is Bug Analyst's responsibility).
 * Exit codes: 0 = all PASS, 1 = any FAIL/SKIPPED, 2 = usage/fatal,
 *             3 = pre-flight BLOCKED (automation not started).
 */

import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateReports,
  type BrowserRun,
  type ReportCase,
  type ReportInput,
  type ReportStatus,
  type ReportSummary,
  type ReportCaseVisual,
} from './report.js';
import { writeJUnitXml } from './junit.js';
import { executeDataVerification, type DataVerificationRequest } from './sqlite-adapter.js';
import {
  BROWSER_INFO,
  browserStorePath,
  declaredBrowsers,
  isBrowserId,
  parseBrowserSelection,
  type BrowserId,
} from './browsers.js';
import {
  compareAgainstBaseline,
  type VisualComparisonResult,
} from './image-comparison.js';
import {
  baselineExists,
  createBaseline,
  getBaselinesRoot,
  type BaselineListing,
} from './baseline-manager.js';
import {
  loadGlobalContext,
  isModuleEnabled,
  type GlobalContext,
} from './global-context.js';
import {
  getProjectContext,
  createProject,
  listProjects,
  projectExists,
  projectContextPath,
  getProjectEvidenceDir,
  getProjectReportsDir,
  getProjectStoresDir,
  getProjectBaselinesDir,
} from './project-context.js';
import type { ProjectContext as ProjectContextType } from './project-types.js';
import {
  loadRegistry,
  saveRegistry,
  registerProject,
  getActiveProjectId,
  setActiveProject,
  hasActiveProject,
  listRegisteredProjects,
} from './project-registry.js';
import {
  scanAccessibility,
  type A11yScanResult,
  type ReportCaseA11y,
} from './accessibility.js';

const HERE = fileURLToPath(new URL('.', import.meta.url)); // <root>/automation/.dist/runner/
const REPO_ROOT = resolve(HERE, '..', '..', '..');
const MANIFESTS_DIR = join(REPO_ROOT, 'automation', 'manifests');
const PREFLIGHT_PY = join(REPO_ROOT, 'qa', 'tools', 'preflight.py');
const VALIDATE_CONTRACTS_PY = join(REPO_ROOT, 'qa', 'tools', 'validate_contracts.py');
const PLAYWRIGHT_CLI = join(REPO_ROOT, 'node_modules', 'playwright', 'cli.js');
const RUNNER_CONFIG = join(REPO_ROOT, 'automation', 'runner', 'config.ts');

const EXIT_OK = 0;
const EXIT_FAILURES = 1;
const EXIT_USAGE = 2;
const EXIT_PREFLIGHT_BLOCKED = 3;

const PLATFORMS = ['web', 'pwa', 'api', 'hybrid', 'native', 'static'];
const ADAPTERS = ['playwright'];

// M-07 capture policies. Matrix runs capture every Test Case in every browser
// (equivalent conditions); the legacy mode keeps the existing only-on-failure
// policy untouched.
const MATRIX_SCREENSHOT = 'on' as const;
const LEGACY_SCREENSHOT = 'only-on-failure' as const;

interface TcDef {
  test_case_id: string;
  title: string;
  spec: string;
  test_name: string;
  expected_result: string;
}

interface Manifest {
  suite_id: string;
  app: string;
  platform: string;
  adapter: string;
  description?: string;
  web_server?: { command: string; url: string; timeout_ms?: number };
  requirements: { task?: string; scope?: string; platform?: string; need: Record<string, unknown> };
  test_cases: TcDef[];
  data_verifications?: DataVerificationRequest[];
}

interface PreflightRecord {
  preflight_id?: string;
  result?: string;
  blocked_reasons?: unknown[];
  checks?: unknown[];
}

interface RawAttachment {
  name?: string;
  contentType?: string;
  path?: string;
  body?: string;
}

interface RawAttempt {
  status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
  startTime: string;
  duration: number;
  errors: Array<{ message?: string }>;
  attachments: RawAttachment[];
}

interface RawTestDef {
  title?: string;
  expectedStatus?: string;
  results?: RawAttempt[];
}

interface RawSpec {
  title?: string;
  ok?: boolean;
  tests?: RawTestDef[];
}

interface RawSuite {
  title?: string;
  file?: string;
  suites?: RawSuite[];
  specs?: RawSpec[];
}

interface RawReport {
  suites: RawSuite[];
  /**
   * Errors reported by Playwright that are NOT attached to a specific test
   * (e.g. an unhandled rejection, a worker crash or a global hook failure).
   * They make the Playwright process exit non-zero even when every mapped test
   * result is `passed`, so they must not be ignored.
   */
  errors?: Array<{ message?: string }>;
}

interface FlatTest { file: string; title: string; attempt: RawAttempt }

interface RunnerArgs {
  suite?: string;
  manifest?: string;
  tc: string[];
  out?: string;
  noPreflight: boolean;
  python: string;
  autohealStore?: string;
  junit: boolean;
  junitPath?: string;
  browsers?: string;
  visualBaseline?: boolean;
  visualThreshold?: number;
  createBaseline?: boolean;
  a11y?: boolean;
  project?: string;
  help: boolean;
}

interface BrowserPlan {
  /** False when `--browsers` was not supplied (legacy Chromium behaviour). */
  matrix: boolean;
  browsers: BrowserId[];
}

class FatalError extends Error {
  constructor(message: string, readonly exitCode: number) {
    super(message);
  }
}

// -- helpers ----------------------------------------------------------------//

function isStr(v: unknown): v is string {
  return typeof v === 'string';
}

function normPath(p: string): string {
  return p.split(sep).join('/');
}

function makeRunId(): string {
  return `R-${new Date().toISOString().replace(/[^A-Za-z0-9]/g, '')}`;
}

function fail(message: string, code: number): never {
  throw new FatalError(message, code);
}

function parseArgs(argv: string[]): RunnerArgs {
  const args: RunnerArgs = { tc: [], noPreflight: false, python: 'python', junit: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--help':
      case '-h':
        args.help = true;
        break;
      case '--suite':
        args.suite = argv[++i];
        break;
      case '--manifest':
        args.manifest = argv[++i];
        break;
      case '--tc': {
        const list = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        args.tc.push(...list);
        break;
      }
      case '--out':
        args.out = argv[++i];
        break;
      case '--no-preflight':
        args.noPreflight = true;
        break;
      case '--python':
        args.python = argv[++i];
        break;
      case '--autoheal-store':
        args.autohealStore = argv[++i];
        break;
      case '--junit': {
        // Opt-in export. `--junit` alone writes <out>/junit.xml; an explicit
        // path may follow (any value not starting with `--`).
        args.junit = true;
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          args.junitPath = argv[++i];
        }
        break;
      }
      case '--browsers': {
        // M-07: opt-in browser matrix. The value is validated later against the
        // browser vocabulary and the suite declaration.
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          fail('--browsers requires a comma-separated list (e.g. --browsers chromium,firefox)', EXIT_USAGE);
        }
        args.browsers = argv[++i];
        break;
      }
      case '--visual-baseline': {
        // M-08: enable visual comparison against approved baselines.
        args.visualBaseline = true;
        break;
      }
      case '--visual-threshold': {
        // M-08: tolerance threshold (0-100) for visual comparison.
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          fail('--visual-threshold requires a number (0-100)', EXIT_USAGE);
        }
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          fail('--visual-threshold must be between 0 and 100', EXIT_USAGE);
        }
        args.visualThreshold = n;
        break;
      }
      case '--create-baseline': {
        // M-08: create baselines from current captures (explicit, never automatic).
        args.createBaseline = true;
        break;
      }
      case '--a11y': {
        // M-09: enable automated accessibility scanning on rendered pages.
        args.a11y = true;
        break;
      }
      case '--project': {
        // M-10: select a project context for isolated execution.
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          fail('--project requires a project ID (e.g. --project PROJ-001)', EXIT_USAGE);
        }
        args.project = argv[++i];
        break;
      }
      default:
        fail(`unknown argument: ${a}`, EXIT_USAGE);
    }
  }
  return args;
}

function printUsage(): void {
  console.log(`M-03 reusable automation runner

Usage: node automation/.dist/runner/runner.js --suite <suite_id> [options]

Options:
  --suite <id>          Suite id registered in automation/manifests/<id>.json
  --manifest <path>     Load the manifest from an explicit path instead (repo-relative or absolute)
  --tc <a,b>            Run only the given Test Case ids (default: all in the suite)
  --out <dir>           Run output dir (default: automation/.runs/<suite_id>/<run_id>)
  --no-preflight        Debug only: skip the M-04 pre-flight gate
  --python <exe>        Python executable used for the pre-flight detector (default: python)
  --autoheal-store <p>  Persistent auto-healing reuse store (M-05) shared across runs.
                        Default: <out>/autoheal_store.json (per-run, no cross-run reuse)
  --junit [path]        Also export JUnit XML (default: <out>/junit.xml). Opt-in:
                        report.json/report.html are always generated and never replaced.
  --browsers <list>     M-07: run the same suite in several browsers and produce a
                        consolidated report with the Comparativa tab. Only web/pwa;
                        allowed: chromium, firefox, webkit. Every browser must be
                        declared in requirements.need.browsers. Without this flag the
                        runner keeps the legacy single-Chromium behaviour.
  --visual-baseline     M-08: enable visual comparison against approved baselines.
                        Compares each capture with its baseline (same Test Case,
                        browser, viewport, scale). Results are added to the report.
  --visual-threshold <n> M-08: tolerance threshold 0-100 for visual comparison
                        (default: 5). A diff percentage above the threshold yields
                        status DIFF.
  --create-baseline     M-08: create baselines from current captures (explicit).
                        Requires --visual-baseline. Never automatic in CI.
  --a11y                M-09: enable automated accessibility scanning on rendered
                        pages. WCAG-based heuristic checks (image alt text, button
                        names, form labels, heading order, page title, landmarks).
                        Results are added to the report; findings do not change the
                        functional PASS/FAIL status.
  --project <id>        M-10: select a project context for isolated execution.
                        Uses the project's baselines, stores, evidence dir and
                        report dir. If not specified, runs in global context
                        (legacy behavior).
  -h, --help            Show this help

Exit codes:
  0  all selected Test Cases PASS
  1  at least one FAIL or SKIPPED
  2  usage / fatal (missing suite, invalid manifest, missing spec or report)
  3  pre-flight BLOCKED (automation was not started; traces record the block)

M-07 output layout (with --browsers):
  <out>/report.json|report.html      consolidated (browser_runs[] + Comparativa)
  <out>/browsers/<browser>/          isolated per-browser run (report, trace, evidence)
  <out>/data_verification.json       M-06 verifications, executed once per session`);
}

function loadManifest(args: RunnerArgs): Manifest {
  if (!args.suite) fail('missing required argument: --suite <suite_id>', EXIT_USAGE);
  const file = args.manifest
    ? resolve(REPO_ROOT, args.manifest)
    : join(MANIFESTS_DIR, `${args.suite}.json`);
  if (!existsSync(file)) {
    fail(`suite not found: '${args.suite}' (expected manifest at ${normPath(relative(REPO_ROOT, file))})`, EXIT_USAGE);
  }
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    fail(`invalid JSON in suite manifest '${file}': ${(e as Error).message}`, EXIT_USAGE);
  }
  const errors: string[] = [];
  const suiteId = data.suite_id;
  if (!isStr(suiteId) || suiteId.length === 0) errors.push('suite_id (non-empty string) is required');
  else if (suiteId !== args.suite) errors.push(`suite_id mismatch: manifest declares '${suiteId}' but --suite is '${args.suite}'`);
  if (!isStr(data.app) || data.app.length === 0) errors.push('app (non-empty string) is required');
  if (!isStr(data.platform) || !PLATFORMS.includes(data.platform)) errors.push(`platform must be one of: ${PLATFORMS.join(', ')}`);
  if (data.adapter !== 'playwright') errors.push("adapter must be 'playwright' (M-03 stage)");
  const need = (data.requirements as Record<string, unknown> | undefined)?.need;
  if (!need || typeof need !== 'object' || Array.isArray(need)) errors.push('requirements.need (object) is required');
  const autoHealing = need && typeof need === 'object' ? (need as Record<string, unknown>).auto_healing : undefined;
  if (autoHealing !== undefined) {
    if (typeof autoHealing !== 'object' || Array.isArray(autoHealing)) {
      errors.push('requirements.need.auto_healing (object) is required when declared');
    } else {
      const ah = autoHealing as Record<string, unknown>;
      if (!['OFF', 'OBSERVE', 'HIGH_CONFIDENCE'].includes(String(ah.mode ?? ''))) {
        errors.push(`requirements.need.auto_healing.mode must be OFF|OBSERVE|HIGH_CONFIDENCE (got '${String(ah.mode)}')`);
      }
      if (ah.store !== undefined && !isStr(ah.store)) {
        errors.push('requirements.need.auto_healing.store must be a string path');
      }
    }
  }
  if (need && typeof need === 'object') {
    // M-07: `need.browsers` is the declared support list of the suite. It must
    // only contain known browser ids; the actual selection is validated in
    // resolveBrowserPlan.
    const declared = declaredBrowsers((need as Record<string, unknown>).browsers);
    errors.push(...declared.errors);
  }
  if (!Array.isArray(data.test_cases) || data.test_cases.length === 0) errors.push('test_cases (non-empty array) is required');
  for (const [i, tc] of (data.test_cases as unknown[] | undefined)?.entries() ?? []) {
    const t = tc as Record<string, unknown> | undefined;
    if (!t) { errors.push(`test_cases[${i}] must be an object`); continue; }
    if (!isStr(t.test_case_id) || !/^TC-[\w.-]+$/.test(t.test_case_id)) errors.push(`test_cases[${i}].test_case_id must match ^TC-[\\w.-]+$`);
    if (!isStr(t.title) || t.title.length === 0) errors.push(`test_cases[${i}].title is required`);
    if (!isStr(t.spec) || t.spec.length === 0) errors.push(`test_cases[${i}].spec is required`);
    if (!isStr(t.test_name) || t.test_name.length === 0) errors.push(`test_cases[${i}].test_name is required (exact Playwright test title)`);
    if (!isStr(t.expected_result) || t.expected_result.length === 0) errors.push(`test_cases[${i}].expected_result is required`);
  }
  if (errors.length > 0) {
    fail(`invalid suite manifest '${normPath(relative(REPO_ROOT, file))}': ${errors.join('; ')}`, EXIT_USAGE);
  }
  return data as unknown as Manifest;
}

function selectTestCases(manifest: Manifest, requested: string[]): TcDef[] {
  if (requested.length === 0) return [...manifest.test_cases];
  const byId = new Map(manifest.test_cases.map((tc) => [tc.test_case_id, tc]));
  const missing = requested.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    fail(`unknown test case(s) in suite '${manifest.suite_id}': ${missing.join(', ')}`, EXIT_USAGE);
  }
  return requested.map((id) => byId.get(id)!);
}

/**
 * M-07: resolves the browser plan of the run.
 *
 * Without `--browsers` the legacy behaviour is preserved exactly: Chromium,
 * single report, existing output paths and capture policy. With `--browsers`
 * the flag is validated (platform, vocabulary, suite declaration) and every
 * invalid value exits with code 2 before anything is executed.
 */
function resolveBrowserPlan(manifest: Manifest, args: RunnerArgs): BrowserPlan {
  if (args.browsers === undefined) return { matrix: false, browsers: ['chromium'] };
  if (!['web', 'pwa'].includes(manifest.platform)) {
    fail(`--browsers is only supported for web/pwa suites (suite '${manifest.suite_id}' declares platform '${manifest.platform}')`, EXIT_USAGE);
  }
  const selection = parseBrowserSelection(args.browsers);
  if (selection.errors.length > 0) {
    fail(`invalid --browsers '${args.browsers}': ${selection.errors.join('; ')}`, EXIT_USAGE);
  }
  const declared = declaredBrowsers(manifest.requirements.need.browsers);
  if (declared.errors.length > 0) {
    fail(`invalid requirements.need.browsers in suite '${manifest.suite_id}': ${declared.errors.join('; ')}`, EXIT_USAGE);
  }
  const unsupported = selection.browsers.filter((b) => !declared.browsers.includes(b));
  if (unsupported.length > 0) {
    const listed = declared.browsers.length > 0 ? declared.browsers.join(', ') : 'none';
    fail(
      `browser(s) not declared as supported by suite '${manifest.suite_id}': ${unsupported.join(', ')} (declared: ${listed})`,
      EXIT_USAGE,
    );
  }
  return { matrix: true, browsers: selection.browsers };
}

// -- external processes ----------------------------------------------------//

function runCapture(cmd: string, args: string[], cwd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('error', (err) => resolvePromise({ code: null, stdout: '', stderr: `spawn error: ${err.message}` }));
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

async function runPreflight(
  manifest: Manifest,
  evidenceDir: string,
  outDir: string,
  python: string,
  browsersOverride?: BrowserId[],
): Promise<PreflightRecord> {
  const need: Record<string, unknown> = { ...manifest.requirements.need, evidence_dir: evidenceDir, requires_evidence: true };
  // M-07: the detector checks every requested browser; a missing one blocks the
  // whole matrix (exit 3) before any browser is executed.
  if (browsersOverride) need.browsers = browsersOverride;
  const reqFile = join(outDir, 'preflight.requirements.json');
  writeFileSync(reqFile, JSON.stringify({
    task: manifest.requirements.task ?? manifest.suite_id,
    scope: manifest.requirements.scope ?? `suite ${manifest.suite_id}`,
    platform: manifest.requirements.platform ?? manifest.platform,
    need,
  }, null, 2), 'utf8');
  const res = await runCapture(python, [PREFLIGHT_PY, '--requirements', reqFile, '--json'], REPO_ROOT);
  if (res.code === null || res.code === 2) {
    fail(`pre-flight fatal (exit ${res.code}): ${res.stderr.trim() || res.stdout.trim()}`, EXIT_USAGE);
  }
  let record: PreflightRecord;
  try {
    record = JSON.parse(res.stdout.trim()) as PreflightRecord;
  } catch {
    fail(`pre-flight produced an unparseable record (exit ${res.code}): ${res.stdout.trim()} ${res.stderr.trim()}`, EXIT_USAGE);
  }
  writeFileSync(join(outDir, 'preflight_record.json'), JSON.stringify(record, null, 2), 'utf8');
  return record;
}

function startServer(cfg: { command: string; url: string; timeout_ms?: number }): Promise<() => void> {
  const parts = cfg.command.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) fail(`invalid web_server.command: '${cfg.command}'`, EXIT_USAGE);
  const [cmd, ...cmdArgs] = parts;
  const child = spawn(cmd, cmdArgs, { cwd: REPO_ROOT, stdio: 'ignore', windowsHide: true });
  const stop = (): void => {
    try { child.kill(); } catch { /* already gone */ }
  };
  const deadline = Date.now() + (cfg.timeout_ms ?? 15_000);
  return new Promise((resolvePromise) => {
    const poll = async (): Promise<void> => {
      if (Date.now() > deadline || child.exitCode !== null) {
        stop();
        fail(`web server did not become reachable at ${cfg.url} (command: ${cfg.command})`, EXIT_USAGE);
      }
      try {
        const res = await fetch(cfg.url, { signal: AbortSignal.timeout(2_000) });
        if (res.status < 500) { resolvePromise(stop); return; }
      } catch { /* keep polling */ }
      setTimeout(() => void poll(), 300);
    };
    void poll();
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Directorio comun de los specs seleccionados.
 *
 * Playwright descubre archivos recorriendo `testDir`. Si se usa la raiz del repo
 * mientras otros tests crean/borran directorios de artefactos concurrentes, el
 * escaneo puede fallar con ENOENT en un directorio ajeno a esta ejecucion. Se
 * limita el descubrimiento al ancestro comun de los specs de ESTA corrida.
 */
function commonSpecDir(specFiles: string[]): string {
  if (specFiles.length === 0) return REPO_ROOT;
  const normalized = specFiles.map((file) => resolve(file));
  const lower = (value: string): string => (process.platform === 'win32' ? value.toLowerCase() : value);
  const contains = (parent: string, child: string): boolean => {
    const p = lower(parent).replace(/[\\/]+$/, '');
    const c = lower(child);
    return c === p || c.startsWith(`${p}${sep}`);
  };
  let ancestor = dirname(normalized[0]);
  for (const file of normalized.slice(1)) {
    while (!contains(ancestor, file) && dirname(ancestor) !== ancestor) {
      ancestor = dirname(ancestor);
    }
  }
  return ancestor;
}

function runPlaywright(
  specFiles: string[],
  outDir: string,
  targetUrl: string,
  autoheal: { mode: string; store: string; runId: string; app: string; suiteId: string },
  testNames: string[],
  browser?: BrowserId,
  screenshot?: 'on' | 'only-on-failure',
): Promise<number> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    QAA_TARGET_URL: targetUrl,
    QAA_RUNNER_OUT: outDir,
    QAA_AUTOHEAL_MODE: autoheal.mode,
    QAA_AUTOHEAL_STORE: autoheal.store,
    QAA_AUTOHEAL_OUT: outDir,
    QAA_AUTOHEAL_RUN_ID: autoheal.runId,
    QAA_APP: autoheal.app,
    QAA_SUITE_ID: autoheal.suiteId,
    // Acota el descubrimiento de Playwright a los specs de esta ejecucion.
    QAA_TEST_DIR: commonSpecDir(specFiles),
  };
  // M-07: the per-browser project and capture policy are injected through the
  // environment (the config never hardcodes them). Legacy calls omit both and
  // the config falls back to Chromium + only-on-failure.
  if (browser) {
    env.QAA_BROWSER = browser;
    // Each engine is a separate process already; running its cases with one
    // worker keeps context teardown deterministic (Firefox can race when
    // several contexts close at once under system load).
    env.QAA_WORKERS = '1';
  }
  if (screenshot) env.QAA_SCREENSHOT = screenshot;
  // Playwright CLI positional args are filters over test files: relative
  // repo-root paths (forward slashes) match the files in the runner config
  // (testDir = <root>/automation). Spawn cwd is the repo root.
  // Selection must also filter at Playwright level: otherwise a spec file with
  // several Test Cases would execute them all, and unselected tests could have
  // side effects (e.g. an M-05 store chain invalidating a verified entry). The
  // exact test titles are passed as an anchored --grep alternation.
  const filters = Array.from(new Set(specFiles.map((f) => normPath(relative(REPO_ROOT, f)))));
  const grep = testNames.map((t) => `${escapeRegExp(t)}$`).join('|');
  const args = ['test', '--config', RUNNER_CONFIG, ...(grep ? ['--grep', grep] : []), ...filters];
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, ...args], { cwd: REPO_ROOT, env, stdio: 'inherit', windowsHide: true });
    child.on('error', (err) => fail(`failed to start Playwright: ${err.message}`, EXIT_USAGE));
    child.on('close', (code) => resolvePromise(code ?? EXIT_USAGE));
  });
}

// -- raw report mapping ----------------------------------------------------//

function flattenReport(raw: RawReport): FlatTest[] {
  const out: FlatTest[] = [];
  const walk = (suite: RawSuite): void => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const attempts = t.results ?? [];
        const attempt = attempts.length > 0 ? attempts[attempts.length - 1] : undefined;
        if (attempt) out.push({ file: suite.file ?? '', title: spec.title ?? '', attempt });
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of raw.suites ?? []) walk(s);
  return out;
}

function readRawReport(outDir: string): RawReport {
  const file = join(outDir, 'results.raw.json');
  if (!existsSync(file)) fail(`Playwright produced no JSON report at ${normPath(relative(REPO_ROOT, file))} (infrastructure error)`, EXIT_USAGE);
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as RawReport;
  } catch (e) {
    fail(`cannot parse Playwright JSON report: ${(e as Error).message}`, EXIT_USAGE);
  }
}

function copyAttachment(target: string, outDir: string, evidenceDir: string, testCaseId: string): string | null {
  if (!existsSync(target)) return null;
  const rel = normPath(relative(REPO_ROOT, outDir));
  const destDir = resolve(evidenceDir);
  // Playwright names every screenshot `test-finished-1.png`, so without the
  // Test Case prefix two cases of the same run would overwrite each other and
  // the report would link both to the same image (M-07 evidence isolation).
  const fileName = `${testCaseId}_${basename(target)}`;
  const dest = join(destDir, fileName);
  try {
    copyFileSync(target, dest);
    return `${rel}/evidence/${fileName}`;
  } catch {
    return null;
  }
}

function decodeAssertions(attempt: RawAttempt): Array<{ assertion: string; passed: boolean; detail?: string }> {
  const att = attempt.attachments?.find((a) => a.name === 'assertions.json');
  if (!att?.body) return [];
  try {
    const parsed = JSON.parse(Buffer.from(att.body, 'base64').toString('utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildEvidence(attempt: RawAttempt, evidenceDir: string, outDir: string, tc: TcDef): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const att of attempt.attachments ?? []) {
    if (att.path && existsSync(att.path) && !seen.has(att.path)) {
      seen.add(att.path);
      const rel = copyAttachment(att.path, outDir, evidenceDir, tc.test_case_id);
      if (rel) paths.push(rel);
    }
  }
  const extra = join(evidenceDir, `${tc.test_case_id}_assertions.json`);
  const assertions = decodeAssertions(attempt);
  if (assertions.length > 0) {
    writeFileSync(extra, JSON.stringify(assertions, null, 2), 'utf8');
    paths.push(`${normPath(relative(REPO_ROOT, outDir))}/evidence/${tc.test_case_id}_assertions.json`);
  }
  return paths;
}

function errorText(attempt: RawAttempt): string {
  const text = (attempt.errors ?? []).map((e) => e?.message ?? '').filter(Boolean).join(' | ');
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

/**
 * Builds the infrastructure-error message recorded when the Playwright process
 * exits non-zero but no mapped Test Case (or data verification) explains the
 * failure. Only the exit code and the first line of the first global error are
 * included: enough to act on it without dumping unrelated text into the report.
 */
function firstGlobalError(raw: RawReport | undefined): string {
  return (raw?.errors ?? [])
    .map((e) => (e?.message ?? '').split('\n')[0].trim())
    .filter(Boolean)[0] ?? '';
}

function playwrightFailureMessage(code: number, raw: RawReport): string {
  const first = firstGlobalError(raw);
  const detail = first ? ` First error: ${first.slice(0, 200)}` : '';
  return `Playwright process exited with code ${code}, but no mapped Test Case recorded FAIL or SKIPPED: ` +
    `the failure is not represented in the consolidated result.${detail}`;
}

function mapTests(
  manifest: Manifest,
  selected: TcDef[],
  raw: RawReport,
  outDir: string,
  runId: string,
  browser?: BrowserId,
): { traces: Record<string, unknown>[]; passed: number; failed: number; skipped: number; unmatched: number } {
  const flat = flattenReport(raw);
  const traces: Record<string, unknown>[] = [];
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const matchedFiles = new Set<string>();
  // El JSON reporter expresa `file` relativo al testDir efectivo de la corrida.
  const effectiveTestDir = commonSpecDir(selected.map((tc) => resolve(REPO_ROOT, tc.spec)));

  for (const tc of selected) {
    const specRel = normPath(tc.spec);
    const specAbs = normPath(resolve(REPO_ROOT, tc.spec));
    const matches = flat.filter((f) => {
      const fileNorm = normPath(f.file);
      return (
        fileNorm === specRel ||
        fileNorm === specAbs ||
        fileNorm.endsWith(specRel) ||
        normPath(resolve(REPO_ROOT, fileNorm)) === specAbs ||
        normPath(resolve(effectiveTestDir, fileNorm)) === specAbs
      );
    });
    const byTitle = matches.filter((f) => f.title === tc.test_name);
    if (byTitle.length === 0) {
      fail(`no automated test matched Test Case '${tc.test_case_id}' (spec ${tc.spec}, test_name '${tc.test_name}')`, EXIT_USAGE);
    }
    if (byTitle.length > 1) {
      fail(`ambiguous match for Test Case '${tc.test_case_id}': ${byTitle.length} tests named '${tc.test_name}'`, EXIT_USAGE);
    }
    const attempt = byTitle[0].attempt;
    matchedFiles.add(byTitle[0].file);
    traces.push(buildTrace(manifest, runId, tc, attempt, outDir, browser));
    if (attempt.status === 'passed') passed += 1;
    else if (attempt.status === 'skipped' || attempt.status === 'interrupted') skipped += 1;
    else failed += 1;
  }
  const unmatched = flat.filter((f) => !matchedFiles.has(f.file)).length;
  return { traces, passed, failed, skipped, unmatched };
}

function buildTrace(manifest: Manifest, runId: string, tc: TcDef, attempt: RawAttempt, outDir: string, browser?: BrowserId): Record<string, unknown> {
  const evidenceDir = join(outDir, 'evidence');
  const status = attempt.status === 'passed' ? 'PASS' : (attempt.status === 'skipped' || attempt.status === 'interrupted' ? 'SKIPPED' : 'FAIL');
  const executed = attempt.status !== 'skipped' && attempt.status !== 'interrupted';
  const executionSuccess = attempt.status === 'passed';
  const validationPerformed = executed;
  const assertions = decodeAssertions(attempt);
  const evidence = buildEvidence(attempt, evidenceDir, outDir, tc);
  const startedAt = attempt.startTime || new Date().toISOString();
  const endedAt = new Date(new Date(startedAt).getTime() + (attempt.duration ?? 0)).toISOString();
  const err = status === 'FAIL' ? errorText(attempt) : undefined;

  let resultObtained: string;
  let resultValidated: string | undefined;
  let actualResult: string;
  let notes: string | undefined;

  if (status === 'PASS') {
    resultObtained = `PASS — '${tc.title}' produced the Expected Result`;
    actualResult = `Expected outcome observed; ${assertions.length} assertion(s) recorded`;
    resultValidated = `Validated against Expected Result with ${assertions.length} assertion(s); evidence attached`;
  } else if (status === 'FAIL') {
    resultObtained = `FAIL — ${err || 'assertion/steps failed'}`;
    actualResult = `Expected Result not met; ${assertions.length} assertion(s) recorded, ${assertions.filter((a) => !a.passed).length} failed`;
    resultValidated = 'Validation performed: expected vs observed mismatch recorded (evidence attached). Failure Classification pending (Bug Analyst); FAIL does not imply APP_BUG.';
    notes = 'Status FAIL is execution evidence only; classification (APP_BUG/TEST_DATA/TEST_INFRASTRUCTURE/BLOCKED/INSUFFICIENT_EVIDENCE) is decided later, never by the runner.';
  } else {
    resultObtained = 'SKIPPED — test skipped by the automation, no assertion performed';
    actualResult = 'Not executed';
    notes = 'Skipped tests carry no validation (validation_performed=false).';
  }

  return {
    trace_id: `TR-${runId}-${tc.test_case_id}`,
    context: `${tc.test_case_id} ${tc.title}`,
    tool_requested: `runner:${manifest.suite_id}:${basename(tc.spec)}:${tc.test_name}`,
    tool_executed: `runner:playwright:${tc.spec}`,
    executed,
    execution_success: executionSuccess,
    result_obtained: resultObtained,
    ...(resultValidated ? { result_validated: resultValidated } : {}),
    expected_result: tc.expected_result,
    actual_result: actualResult,
    evidence,
    validation_performed: validationPerformed,
    confidence: status === 'PASS' ? 'HIGH' : (status === 'FAIL' ? 'MEDIUM' : 'LOW'),
    test_case_id: tc.test_case_id,
    title: tc.title,
    status,
    suite_id: manifest.suite_id,
    app: manifest.app,
    platform: manifest.platform,
    spec: tc.spec,
    run_id: runId,
    started_at: startedAt,
    ended_at: endedAt,
    assertions,
    ...(browser ? { browser } : {}),
    ...(err ? { error: err } : {}),
    ...(notes ? { notes } : {}),
  };
}

function blockedTrace(manifest: Manifest, runId: string, tc: TcDef, causes: unknown[], browser?: BrowserId): Record<string, unknown> {
  const now = new Date().toISOString();
  return {
    trace_id: `TR-${runId}-${tc.test_case_id}`,
    context: `${tc.test_case_id} ${tc.title}`,
    tool_requested: `runner:${manifest.suite_id}:${tc.test_case_id}:preflight`,
    tool_executed: `runner:preflight:${manifest.suite_id}`,
    executed: false,
    execution_success: false,
    result_obtained: 'Blocked by pre-flight; automation not executed',
    expected_result: tc.expected_result,
    actual_result: 'Not executed (pre-flight BLOCKED)',
    evidence: [],
    validation_performed: false,
    confidence: 'MEDIUM',
    test_case_id: tc.test_case_id,
    title: tc.title,
    status: 'BLOCKED',
    suite_id: manifest.suite_id,
    app: manifest.app,
    platform: manifest.platform,
    spec: tc.spec,
    ...(browser ? { browser } : {}),
    run_id: runId,
    started_at: now,
    ended_at: now,
    assertions: [],
    notes: `Pre-flight BLOCKED: ${(causes ?? []).join(' | ')}`,
    block_reason: (causes ?? []).map((c) => String(c)).join(' | '),
  };
}

function traceWrapper(manifest: Manifest, runId: string, traces: Record<string, unknown>[]): Record<string, unknown> {
  return {
    suite_id: manifest.suite_id,
    rule: 'tool_requested -> tool_executed -> execution_success -> result_obtained -> result_validated. Un intento de ejecucion no equivale a ejecucion exitosa, y una ejecucion exitosa no equivale a resultado validado.',
    run_id: runId,
    app: manifest.app,
    platform: manifest.platform,
    traces,
  };
}

function writeSummary(
  outDir: string,
  manifest: Manifest,
  runId: string,
  counts: { selected: number; passed: number; failed: number; errors: number; skipped: number; blocked: number; preflight: string; evidence: number; playwright_exit_code?: number; infrastructure_errors?: number },
  heal?: AutoHealStats,
  browser?: BrowserId,
): void {
  const payload: Record<string, unknown> = {
    run_id: runId,
    suite_id: manifest.suite_id,
    app: manifest.app,
    platform: manifest.platform,
    ...(browser ? { browser } : {}),
    preflight: counts.preflight,
    selected: counts.selected,
    passed: counts.passed,
    failed: counts.failed,
    errors: counts.errors,
    skipped: counts.skipped,
    blocked: counts.blocked,
    evidence_files: counts.evidence,
    ...(counts.playwright_exit_code !== undefined ? { playwright_exit_code: counts.playwright_exit_code } : {}),
    ...(counts.infrastructure_errors !== undefined ? { infrastructure_errors: counts.infrastructure_errors } : {}),
    generated_at: new Date().toISOString(),
  };
  if (heal && (heal.attempts > 0 || heal.mode !== 'OFF')) {
    payload.auto_healing = {
      mode: heal.mode,
      attempts: heal.attempts,
      recoveries_used: heal.recoveries_used,
      reused: heal.reused,
      duplicate_prevented: heal.duplicate_prevented,
      ai_calls: 0,
    };
  }
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(payload, null, 2), 'utf8');
}

function printResults(traces: Record<string, unknown>[]): void {
  for (const t of traces) {
    console.log(`[${t.status}] ${t.test_case_id} ${t.title} (${t.spec})`);
  }
}

// -- M-02 report generation -------------------------------------------------//

/**
 * Computes the duration of a Test Case from its started_at/ended_at trace
 * timestamps. Returns 0 when either timestamp is missing, unparsable, or when
 * the computed duration would be negative (clock skew). Never invents a value.
 */
function caseDurationMs(startedAt: unknown, endedAt: unknown): number {
  if (typeof startedAt !== 'string' || typeof endedAt !== 'string') return 0;
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  const delta = end - start;
  if (!Number.isFinite(delta) || delta < 0) return 0;
  return Math.round(delta);
}

/**
 * Maps a trace to the report model. The browser is carried through when present
 * (M-07) so the consolidated report can tell apart the same Test Case executed
 * in different engines. Nothing is invented: absent fields stay absent.
 */
function caseFromTrace(trace: Record<string, unknown>, outDir: string): ReportCase {
  const evidence = (trace.evidence as string[]) ?? [];
  const autoHealing = trace.auto_healing as Record<string, unknown> | undefined;
  const visual = trace.visual as ReportCaseVisual | undefined;

  // M-09: look for accessibility evidence attachments and parse them.
  const a11yEvidence = evidence.find((e) => e.endsWith('.json') && basename(e).startsWith('a11y-'));
  let a11y: ReportCaseA11y | undefined;
  if (a11yEvidence) {
    // Try the path as-is first, then relative to repo root (matrix runs may
    // store evidence in browser subdirectories).
    const candidatePaths = [a11yEvidence, resolve(REPO_ROOT, a11yEvidence)];
    let abs: string | undefined;
    for (const p of candidatePaths) {
      if (existsSync(p)) {
        abs = p;
        break;
      }
    }
    if (abs) {
      try {
        const parsed = JSON.parse(readFileSync(abs, 'utf8')) as A11yScanResult;
        a11y = {
          test_case_id: String(trace.test_case_id ?? ''),
          browser: typeof trace.browser === 'string' ? trace.browser : '',
          scan: parsed,
        };
      } catch {
        // Corrupt a11y attachment: skip silently, evidence path still recorded.
      }
    }
  }

  return {
    test_case_id: String(trace.test_case_id ?? ''),
    title: String(trace.title ?? ''),
    status: trace.status as 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED',
    duration_ms: caseDurationMs(trace.started_at, trace.ended_at),
    spec: String(trace.spec ?? ''),
    ...(trace.browser ? { browser: String(trace.browser) } : {}),
    ...(trace.error ? { error: String(trace.error) } : {}),
    ...(trace.block_reason ? { block_reason: String(trace.block_reason) } : {}),
    evidence,
    ...(autoHealing ? { auto_healing: autoHealing } : {}),
    ...(visual ? { visual } : {}),
    ...(a11y ? { a11y } : {}),
  };
}

function buildReportInput(
  manifest: Manifest,
  runId: string,
  outDir: string,
  startedAt: string,
  overallStatus: 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED' | 'PARTIAL',
  counts: { selected: number; passed: number; failed: number; errors: number; skipped: number; blocked: number },
  preflightResult: string,
  blockedReasons: string[],
  traces: Record<string, unknown>[],
  infraErrors: string[] = [],
  heal?: AutoHealStats,
  extra: { browser?: string; browserRuns?: BrowserRun[] } = {},
): ReportInput {
  const endedAt = new Date().toISOString();
  const cases = traces.map((t) => caseFromTrace(t, outDir));
  // `executed` and `omitted` describe Test Case executions. Data-verification
  // failures/errors are session-level and are counted in `failed`/`errors`, not
  // as extra executions (otherwise executed could exceed selected).
  const executed = cases.filter((c) => c.status === 'PASS' || c.status === 'FAIL').length;
  const skippedCases = cases.filter((c) => c.status === 'SKIPPED').length;
  const blockedCases = cases.filter((c) => c.status === 'BLOCKED').length;
  const omitted = Math.max(0, counts.selected - executed - skippedCases - blockedCases);

  const evidenceIndex = traces.flatMap((t) => {
    const tc = t as Record<string, unknown>;
    const tcId = String(tc.test_case_id ?? '');
    const browser = typeof tc.browser === 'string' ? tc.browser : undefined;
    return ((tc.evidence as string[]) ?? []).map((path) => ({
      path,
      type: 'screenshot' as const,
      test_case_id: tcId,
      ...(browser ? { browser } : {}),
    }));
  });

  const input: ReportInput = {
    run_id: runId,
    suite_id: manifest.suite_id,
    app: manifest.app,
    platform: manifest.platform,
    ...(extra.browser ? { browser: extra.browser } : {}),
    ...(extra.browserRuns ? { browser_runs: extra.browserRuns } : {}),
    started_at: startedAt,
    ended_at: endedAt,
    overall_status: overallStatus,
    summary: {
      selected: counts.selected,
      executed,
      passed: counts.passed,
      failed: counts.failed,
      errors: counts.errors,
      blocked: counts.blocked,
      skipped: counts.skipped,
      omitted,
    },
    cases,
    preflight: {
      result: preflightResult as 'READY' | 'BLOCKED' | 'SKIPPED',
      ...(preflightResult === 'BLOCKED' ? { blocked_reasons: blockedReasons } : {}),
    },
    evidence_index: evidenceIndex,
  };

  // M-08: collect visual comparison results from traces that carry them.
  const visualComparisons = cases.filter((c) => c.visual).map((c) => c.visual!);
  if (visualComparisons.length > 0) {
    input.visual_comparisons = visualComparisons;
  }

  // M-09: collect accessibility scan results from traces that carry them.
  const a11yScans = cases.filter((c) => c.a11y).map((c) => c.a11y!);
  if (a11yScans.length > 0) {
    input.a11y_scans = a11yScans;
  }

  if (infraErrors.length > 0) {
    input.infrastructure_errors = infraErrors;
  }

  if (heal && (heal.attempts > 0 || heal.mode !== 'OFF')) {
    input.auto_healing = {
      mode: heal.mode as 'OFF' | 'OBSERVE' | 'HIGH_CONFIDENCE',
      attempts: heal.attempts,
      recoveries_used: heal.recoveries_used,
      reused: heal.reused,
      duplicate_prevented: heal.duplicate_prevented,
      ai_calls: 0,
    };
  }

  return input;
}

function writeExecutionReports(
  outDir: string,
  manifest: Manifest,
  runId: string,
  startedAt: string,
  overallStatus: 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED' | 'PARTIAL',
  counts: { selected: number; passed: number; failed: number; errors: number; skipped: number; blocked: number },
  preflightResult: string,
  blockedReasons: string[],
  traces: Record<string, unknown>[],
  infraErrors: string[] = [],
  heal?: AutoHealStats,
  junitPath?: string,
  extra: { browser?: string; browserRuns?: BrowserRun[] } = {},
): void {
  const input = buildReportInput(manifest, runId, outDir, startedAt, overallStatus, counts, preflightResult, blockedReasons, traces, infraErrors, heal, extra);
  const { json, html, report } = generateReports(outDir, input, REPO_ROOT);
  console.log(`reports: ${normPath(relative(REPO_ROOT, json))}`);
  console.log(`reports: ${normPath(relative(REPO_ROOT, html))}`);
  if (junitPath) {
    const junit = writeJUnitXml(junitPath, report);
    console.log(`reports: ${normPath(relative(REPO_ROOT, junit))}`);
  }
}

// -- M-08 visual comparison --------------------------------------------------//

/**
 * Runs visual comparison for traces that have screenshot evidence.
 *
 * For each trace with a .png evidence file:
 *   - If --create-baseline: creates a baseline from the capture (if none exists).
 *   - If --visual-baseline: compares the capture against the approved baseline
 *     for the same Test Case, browser, viewport and device scale factor.
 *
 * Results are attached to each trace as `visual` (ReportCaseVisual) and
 * collected into a flat list for the consolidated report.
 *
 * Never auto-approves or auto-updates baselines: a missing baseline yields
 * status NO_BASELINE, not MATCH.
 */
async function runVisualComparison(
  traces: Record<string, unknown>[],
  manifest: Manifest,
  outDir: string,
  runId: string,
  args: RunnerArgs,
): Promise<{ visualComparisons: ReportCaseVisual[] }> {
  if (!args.visualBaseline && !args.createBaseline) {
    return { visualComparisons: [] };
  }

  const threshold = args.visualThreshold ?? 5;
  const suiteId = manifest.suite_id;
  const visualComparisons: ReportCaseVisual[] = [];

  for (const trace of traces) {
    const tcId = String(trace.test_case_id ?? '');
    const browser = typeof trace.browser === 'string' ? trace.browser : undefined;
    if (!browser) continue;

    const evidence = (trace.evidence as string[]) ?? [];
    const screenshot = evidence.find((e) => e.toLowerCase().endsWith('.png'));
    if (!screenshot) continue;

    const info = BROWSER_INFO[browser as BrowserId];
    const viewport = info.viewport;
    const dpr = info.deviceScaleFactor;

    // Resolve baseline path.
    const listing = baselineExists(suiteId, tcId, browser, viewport, dpr);

    // --create-baseline: create from current capture if none exists.
    if (args.createBaseline) {
      if (!listing.exists) {
        try {
          createBaseline(
            suiteId, tcId, browser, viewport, dpr,
            resolve(REPO_ROOT, screenshot),
            'sistema',
          );
          console.log(`[M-08] baseline creada: ${suiteId}/${tcId} (${browser}, ${viewport.width}x${viewport.height}@${dpr})`);
        } catch (e) {
          console.error(`[M-08] no se pudo crear baseline para ${tcId}: ${(e as Error).message}`);
        }
      }
      // Record that a baseline now exists (or already existed).
      visualComparisons.push({
        test_case_id: tcId,
        browser,
        baseline_exists: true,
        baseline_approved: listing.approved,
        comparison: null,
      });
      continue;
    }

    // --visual-baseline: compare against baseline.
    if (!args.visualBaseline) continue;

    if (!listing.exists) {
      visualComparisons.push({
        test_case_id: tcId,
        browser,
        baseline_exists: false,
        baseline_approved: false,
        comparison: null,
      });
      (trace as Record<string, unknown>).visual = visualComparisons[visualComparisons.length - 1];
      continue;
    }

    // Compare current capture against baseline.
    const diffOutputPath = join(outDir, 'visual-diff', `${tcId}_${browser}.png`);
    try {
      const result = await compareAgainstBaseline(
        listing.baselinePath!,
        resolve(REPO_ROOT, screenshot),
        diffOutputPath,
        {
          test_case_id: tcId,
          browser,
          viewport,
          device_scale_factor: dpr,
          threshold,
          generateDiff: true,
          baselineMeta: listing.meta ?? undefined,
        },
      );

      const visual: ReportCaseVisual = {
        test_case_id: tcId,
        browser,
        baseline_exists: true,
        baseline_approved: result.baseline?.approved ?? false,
        comparison: {
          baseline_path: result.baselinePath,
          current_path: result.currentPath,
          diff_path: result.diffPath,
          status: result.status,
          metrics: result.metrics ? {
            total_pixels: result.metrics.totalPixels,
            different_pixels: result.metrics.differentPixels,
            diff_percentage: result.metrics.diffPercentage,
            max_channel_diff: result.metrics.maxChannelDiff,
            mean_channel_diff: result.metrics.meanChannelDiff,
            diff_bounds: result.metrics.diffBounds ? {
              min_x: result.metrics.diffBounds.minX,
              min_y: result.metrics.diffBounds.minY,
              max_x: result.metrics.diffBounds.maxX,
              max_y: result.metrics.diffBounds.maxY,
            } : null,
          } : null,
          threshold: result.threshold,
          baseline: result.baseline ? {
            test_case_id: result.baseline.test_case_id,
            browser: result.baseline.browser,
            viewport: result.baseline.viewport,
            device_scale_factor: result.baseline.device_scale_factor,
            approved: result.baseline.approved,
            approved_at: result.baseline.approved_at,
            approved_by: result.baseline.approved_by,
          } : null,
          current: result.current,
          error: result.error,
        },
      };
      visualComparisons.push(visual);
      (trace as Record<string, unknown>).visual = visual;

      const statusLabel = result.status === 'MATCH' ? 'MATCH' :
        result.status === 'DIFF' ? `DIFF (${result.metrics?.diffPercentage.toFixed(2)}% > ${threshold}%)` :
        result.status === 'DIMENSION_MISMATCH' ? 'DIMENSION_MISMATCH' :
        result.status === 'INVALID_IMAGE' ? 'INVALID_IMAGE' : 'NO_BASELINE';
      console.log(`[M-08] ${tcId} (${browser}): ${statusLabel}`);
    } catch (e) {
      console.error(`[M-08] error comparando ${tcId} (${browser}): ${(e as Error).message}`);
      visualComparisons.push({
        test_case_id: tcId,
        browser,
        baseline_exists: true,
        baseline_approved: listing.approved,
        comparison: null,
      });
    }
  }

  return { visualComparisons };
}

// -- M-05 auto-healing enrichment ----------------------------------------------//

interface AutoHealStats {
  mode: string;
  attempts: number;
  recoveries_used: number;
  reused: number;
  duplicate_prevented: number;
}

function ehMode(manifest: Manifest): string {
  const ah = manifest.requirements.need.auto_healing as Record<string, unknown> | undefined;
  return String(ah?.mode ?? 'OFF');
}

/**
 * Enriches the execution traces and the run record with the M-05 auto-healing
 * data produced by the adapter. The enrichment is read-only over results: it
 * never changes statuses; it only ADDS traceability. Attempts that do not
 * belong to a selected Test Case are dropped from the record (they are not part
 * of the suite), and every kept attempt is tagged with its test_case_id.
 */
function enrichAutoHealing(outDir: string, manifest: Manifest, selected: TcDef[], traces: Record<string, unknown>[]): AutoHealStats {
  const recordPath = join(outDir, 'autoheal_record.json');
  const mode = ehMode(manifest);
  const stats: AutoHealStats = { mode, attempts: 0, recoveries_used: 0, reused: 0, duplicate_prevented: 0 };
  if (!existsSync(recordPath)) return stats;
  let raw: unknown[];
  try {
    const parsed = JSON.parse(readFileSync(recordPath, 'utf8'));
    raw = Array.isArray(parsed) ? parsed : [];
  } catch {
    return stats; // a corrupt record stays untouched; the raw report still stands
  }
  const byTc = new Map(selected.map((tc) => [tc.test_case_id, tc]));
  const kept: Record<string, unknown>[] = [];
  for (const trace of traces) {
    const tcId = String((trace as Record<string, unknown>).test_case_id ?? '');
    const tc = byTc.get(tcId);
    if (!tc) continue;
    const key = `${normPath(tc.spec)}::${tc.test_name}`;
    const matched = raw.filter((a) => {
      const ar = a as Record<string, unknown>;
      return `${normPath(String(ar.spec ?? ''))}::${String(ar.test_title ?? '')}` === key;
    });
    if (matched.length === 0) continue;
    for (const a of matched) {
      const ar = a as Record<string, unknown>;
      ar.test_case_id = tcId;
      kept.push(ar);
      stats.attempts += 1;
      if (ar.used_recovery === true) stats.recoveries_used += 1;
      if (ar.reused_from_store === true) stats.reused += 1;
      if (ar.duplicate_prevented === true) stats.duplicate_prevented += 1;
    }
    const used = matched.some((a) => (a as Record<string, unknown>).used_recovery === true);
    const traceHeal: Record<string, unknown> = {
      mode,
      attempts: matched.length,
      heal_ids: matched.map((a) => (a as Record<string, unknown>).heal_id).filter((v): v is string => typeof v === 'string'),
      used_recovery: used,
      reused_from_store: matched.some((a) => (a as Record<string, unknown>).reused_from_store === true),
      duplicate_prevented: matched.some((a) => (a as Record<string, unknown>).duplicate_prevented === true),
      record: normPath(relative(REPO_ROOT, recordPath)),
      ai_calls: 0,
    };
    if (used) {
      traceHeal.evidence = matched.flatMap((a) => {
        const ev = (a as Record<string, unknown>).evidence;
        return Array.isArray(ev) ? (ev as string[]) : [];
      });
    }
    (trace as Record<string, unknown>).auto_healing = traceHeal;
    if (used) {
      const recovered = matched.filter((a) => (a as Record<string, unknown>).used_recovery === true).length;
      const note = `Auto-healing (M-05): ${matched.length} attempt(s), ${recovered} selector(s) recovered/reused. ` +
        'Recovery only selects locators: it never changes Expected Results, never converts FAIL into PASS; ' +
        'status stays as produced by the assertions. Classification pending (Bug Analyst).';
      const prev = (trace as Record<string, unknown>).notes as string | undefined;
      (trace as Record<string, unknown>).notes = prev ? `${prev} ${note}` : note;
    }
  }
  if (kept.length > 0 || raw.length > 0) {
    // only attempts of the selected Test Cases remain in the record
    writeFileSync(recordPath, JSON.stringify(kept, null, 2), 'utf8');
  }
  return stats;
}

/** Adds test_case_id provenance to the reuse store entries (machine state, best-effort). */
function enrichStore(storePath: string, selected: TcDef[]): void {
  if (!existsSync(storePath)) return;
  try {
    const store = JSON.parse(readFileSync(storePath, 'utf8')) as { entries?: Array<Record<string, unknown>> };
    if (!Array.isArray(store.entries)) return;
    const byKey = new Map(selected.map((tc) => [`${normPath(tc.spec)}::${tc.test_name}`, tc]));
    let changed = false;
    for (const entry of store.entries) {
      const tc = byKey.get(`${normPath(String(entry.spec ?? ''))}::${String(entry.test_title ?? '')}`);
      if (tc && entry.test_case_id !== tc.test_case_id) {
        entry.test_case_id = tc.test_case_id;
        changed = true;
      }
    }
    if (changed) writeFileSync(storePath, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // machine state enrichment is best-effort and never blocks the run
  }
}

function resolveTarget(manifest: Manifest): string {
  const need = manifest.requirements.need as { target?: { url?: string } } | undefined;
  const declared = need?.target?.url;
  const url = declared ?? manifest.web_server?.url ?? process.env.QAA_TARGET_URL ?? '';
  return url.replace(/\/+$/, '');
}

// -- M-06 data verification ------------------------------------------------//

interface DataVerificationTrace {
  verification_id: string;
  description: string;
  status: 'PASS' | 'FAIL' | 'ERROR';
  query: string;
  params?: unknown[];
  rows_returned: number;
  duration_ms: number;
  expected: Record<string, unknown>;
  actual: Record<string, unknown>;
  error?: string;
  evidence: string[];
}

/**
 * Executes all data verification requests declared in the suite manifest.
 * Returns the verification results and a summary count.
 */
function runDataVerifications(
  manifest: Manifest,
  outDir: string,
  runId: string,
): { results: DataVerificationTrace[]; passed: number; failed: number; errors: number } {
  const requests = manifest.data_verifications ?? [];
  const results: DataVerificationTrace[] = [];
  let passed = 0;
  let failed = 0;
  let errors = 0;

  for (const req of requests) {
    console.log(`data verification: ${req.verification_id} — ${req.description}`);
    const result = executeDataVerification(req, REPO_ROOT);

    const trace: DataVerificationTrace = {
      verification_id: result.verification_id,
      description: result.description,
      status: result.status,
      query: result.query,
      params: result.params,
      rows_returned: result.rows_returned,
      duration_ms: result.duration_ms,
      expected: result.expected as unknown as Record<string, unknown>,
      actual: result.actual as Record<string, unknown>,
      ...(result.error ? { error: result.error } : {}),
      evidence: result.evidence,
    };

    results.push(trace);

    if (result.status === 'PASS') {
      passed += 1;
      console.log(`  [PASS] ${req.verification_id}`);
    } else if (result.status === 'FAIL') {
      failed += 1;
      console.log(`  [FAIL] ${req.verification_id}: ${result.error}`);
    } else {
      errors += 1;
      console.log(`  [ERROR] ${req.verification_id}: ${result.error}`);
    }
  }

  // Write data_verification.json (M-01 contract: data-verification)
  if (results.length > 0) {
    writeFileSync(
      join(outDir, 'data_verification.json'),
      JSON.stringify(results, null, 2),
      'utf8',
    );
  }

  return { results, passed, failed, errors };
}

/**
 * Validates a generated artifact against its contract using the canonical M-01
 * validator (qa/tools/validate_contracts.py) — the same gate the QA bundle uses.
 *
 * This replaces a previous partial TypeScript check that reimplemented a weaker
 * subset of the schema and could therefore accept artifacts the contract rejects
 * (e.g. a verification_id without the `DV-` prefix). Delegating keeps a single
 * source of truth: no duplicated schema logic and no lighter runtime gate.
 */
async function validateArtifactM01(
  filePath: string,
  contract: string,
  python: string,
): Promise<{ ok: boolean; detail: string }> {
  const res = await runCapture(
    python,
    [VALIDATE_CONTRACTS_PY, '--contract', contract, '--file', filePath, '--json'],
    REPO_ROOT,
  );
  if (res.code === 0) return { ok: true, detail: '' };
  return { ok: false, detail: (res.stdout || res.stderr || '').trim() };
}

// -- M-07 browser matrix -----------------------------------------------------//

interface BrowserExecution {
  browser: BrowserId;
  runId: string;
  outDir: string;
  startedAt: string;
  endedAt: string;
  traces: Record<string, unknown>[];
  counts: { selected: number; passed: number; failed: number; errors: number; skipped: number; blocked: number };
  status: ReportStatus;
  infraErrors: string[];
  healStats: AutoHealStats;
  evidenceFiles: number;
  playwrightExitCode: number | null;
}

function repoRel(absolute: string): string {
  return normPath(relative(REPO_ROOT, absolute));
}

function captureConfig(browser: BrowserId): BrowserRun['capture'] {
  const info = BROWSER_INFO[browser];
  return {
    screenshot: MATRIX_SCREENSHOT,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    device: info.device,
    viewport: info.viewport,
    device_scale_factor: info.deviceScaleFactor,
  };
}

function browserStatus(infraErrors: string[], counts: { failed: number; skipped: number }): ReportStatus {
  if (infraErrors.length > 0 || counts.failed > 0) return 'FAIL';
  if (counts.skipped > 0) return 'PARTIAL';
  return 'PASS';
}

function evidenceCount(traces: Record<string, unknown>[]): number {
  return traces.reduce((n, t) => n + ((t.evidence as string[] | undefined)?.length ?? 0), 0);
}

/**
 * Runs the selected Test Cases in one browser, inside its own output directory.
 *
 * Isolation guarantees: results.raw.json, Playwright output, evidence, traces,
 * auto-healing record and store live under `<out>/browsers/<browser>/`, so two
 * engines can never overwrite each other. An infrastructure error of one
 * browser is recorded in its own report and does not abort the other engines;
 * the consolidated result will never be PASS in that case.
 */
async function runBrowserExecution(
  manifest: Manifest,
  selected: TcDef[],
  browser: BrowserId,
  browserOut: string,
  browserRunId: string,
  targetUrl: string,
  python: string,
  healMode: string,
  healStore: string,
  visualBaseline?: boolean,
  visualThreshold?: number,
  createBaseline?: boolean,
): Promise<BrowserExecution> {
  const startedAt = new Date().toISOString();
  mkdirSync(join(browserOut, 'evidence'), { recursive: true });

  let traces: Record<string, unknown>[] = [];
  let counts = { selected: selected.length, passed: 0, failed: 0, errors: 0, skipped: 0, blocked: 0 };
  let infraErrors: string[] = [];
  let healStats: AutoHealStats = { mode: healMode, attempts: 0, recoveries_used: 0, reused: 0, duplicate_prevented: 0 };
  let playwrightExitCode: number | null = null;
  let raw: RawReport | undefined;

  try {
    const specFiles = selected.map((tc) => resolve(REPO_ROOT, tc.spec));
    playwrightExitCode = await runPlaywright(
      specFiles,
      browserOut,
      targetUrl,
      { mode: healMode, store: healStore, runId: browserRunId, app: manifest.app, suiteId: manifest.suite_id },
      selected.map((tc) => tc.test_name),
      browser,
      MATRIX_SCREENSHOT,
    );
    raw = readRawReport(browserOut);
    const mapped = mapTests(manifest, selected, raw, browserOut, browserRunId, browser);
    if (mapped.unmatched > 0) {
      console.warn(`[${browser}] warning: ${mapped.unmatched} raw test(s) not registered in the suite manifest (ignored)`);
    }
    traces = mapped.traces;
    healStats = enrichAutoHealing(browserOut, manifest, selected, traces);
    if (healStats.mode === 'HIGH_CONFIDENCE') {
      enrichStore(healStore, selected);
    }
    counts = {
      selected: selected.length,
      passed: mapped.passed,
      failed: mapped.failed,
      errors: 0,
      skipped: mapped.skipped,
      blocked: 0,
    };
    // Same authoritative rule as the legacy path: a non-zero Playwright exit
    // unexplained by a mapped FAIL/SKIPPED is an infrastructure error, never a
    // success. It is scoped to this browser.
    if (playwrightExitCode !== 0 && mapped.failed + mapped.skipped === 0) {
      infraErrors.push(playwrightFailureMessage(playwrightExitCode, raw));
    }

    // M-08: Visual comparison against approved baselines for this browser.
    if (visualBaseline || createBaseline) {
      const visualResult = await runVisualComparison(
        traces, manifest, browserOut, browserRunId,
        { ...(visualBaseline !== undefined ? { visualBaseline } : {}),
          ...(visualThreshold !== undefined ? { visualThreshold } : {}),
          ...(createBaseline !== undefined ? { createBaseline } : {}) } as RunnerArgs,
      );
      if (visualResult.visualComparisons.length > 0) {
        console.log(`[${browser}] visual comparison: ${visualResult.visualComparisons.length} caso(s) evaluado(s)`);
      }
    }
  } catch (e) {
    const cause = e instanceof Error ? e.message : String(e);
    const globalError = firstGlobalError(raw);
    const message = globalError && !cause.includes(globalError)
      ? `${cause} (Playwright: ${globalError})`
      : cause;
    infraErrors.push(message);
    counts = { selected: selected.length, passed: 0, failed: 0, errors: 0, skipped: 0, blocked: 0 };
    traces = [];
    console.error(`[${browser}] infrastructure error: ${message}`);
  }

  const endedAt = new Date().toISOString();
  const status = browserStatus(infraErrors, counts);
  const evidenceFiles = evidenceCount(traces);

  writeFileSync(
    join(browserOut, 'execution_trace.json'),
    JSON.stringify(traceWrapper(manifest, browserRunId, traces), null, 2),
    'utf8',
  );
  writeSummary(browserOut, manifest, browserRunId, {
    selected: counts.selected,
    passed: counts.passed,
    failed: counts.failed,
    errors: counts.errors,
    skipped: counts.skipped,
    blocked: counts.blocked,
    preflight: 'READY',
    evidence: evidenceFiles,
    ...(playwrightExitCode !== null ? { playwright_exit_code: playwrightExitCode } : {}),
    infrastructure_errors: infraErrors.length,
  }, healStats, browser);
  writeExecutionReports(
    browserOut, manifest, browserRunId, startedAt, status, counts, 'READY', [], traces, infraErrors, healStats, undefined, { browser },
  );

  return {
    browser, runId: browserRunId, outDir: browserOut, startedAt, endedAt, traces, counts, status,
    infraErrors, healStats, evidenceFiles, playwrightExitCode,
  };
}

function attachDataVerifications(
  manifest: Manifest,
  traces: Record<string, unknown>[],
  results: DataVerificationTrace[],
): void {
  for (const trace of traces) {
    const tcId = String(trace.test_case_id);
    const related = results.filter((v) => {
      const req = manifest.data_verifications?.find((r) => r.verification_id === v.verification_id);
      if (req?.test_case_id) return req.test_case_id === tcId;
      return v.description.includes(tcId) || v.verification_id.includes(tcId);
    });
    if (related.length > 0) {
      (trace as Record<string, unknown>).data_verifications = related;
    }
  }
}

async function ensureDataVerificationContract(outDir: string, python: string): Promise<void> {
  const dvPath = join(outDir, 'data_verification.json');
  if (!existsSync(dvPath)) return;
  const check = await validateArtifactM01(dvPath, 'data-verification', python);
  if (!check.ok) {
    console.error('data_verification.json failed M-01 validation against the data-verification contract');
    if (check.detail) console.error(check.detail);
    fail('data_verification.json does not conform to the data-verification contract', EXIT_USAGE);
  }
}

function aggregateHealStats(mode: string, executions: BrowserExecution[]): AutoHealStats {
  return {
    mode,
    attempts: executions.reduce((n, e) => n + e.healStats.attempts, 0),
    recoveries_used: executions.reduce((n, e) => n + e.healStats.recoveries_used, 0),
    reused: executions.reduce((n, e) => n + e.healStats.reused, 0),
    duplicate_prevented: executions.reduce((n, e) => n + e.healStats.duplicate_prevented, 0),
  };
}

/**
 * Writes the consolidated artifacts of a matrix blocked by pre-flight. Nothing
 * is executed: every requested browser is recorded as BLOCKED with the causes,
 * the consolidated report is BLOCKED and the exit code is 3.
 */
function writeMatrixBlocked(
  outDir: string,
  manifest: Manifest,
  runId: string,
  startedAt: string,
  selected: TcDef[],
  plan: BrowserPlan,
  preflightResult: string,
  causes: string[],
  junitPath?: string,
): void {
  const traces: Record<string, unknown>[] = [];
  const browserRuns: BrowserRun[] = plan.browsers.map((browser) => {
    const browserRunId = `${runId}-${browser}`;
    const browserTraces = selected.map((tc) => blockedTrace(manifest, browserRunId, tc, causes, browser));
    traces.push(...browserTraces);
    return {
      browser,
      engine: BROWSER_INFO[browser].engine,
      run_id: browserRunId,
      status: 'BLOCKED' as const,
      summary: {
        selected: selected.length, executed: 0, passed: 0, failed: 0, errors: 0,
        blocked: selected.length, skipped: 0, omitted: 0,
      },
      duration_ms: 0,
      capture: captureConfig(browser),
      cases: browserTraces.map((t) => caseFromTrace(t, outDir)).map((c) => ({ ...c, browser })),
    };
  });

  writeFileSync(join(outDir, 'execution_trace.json'), JSON.stringify(traceWrapper(manifest, runId, traces), null, 2), 'utf8');
  writeSummary(outDir, manifest, runId, {
    selected: plan.browsers.length * selected.length,
    passed: 0,
    failed: 0,
    errors: 0,
    skipped: 0,
    blocked: plan.browsers.length * selected.length,
    preflight: preflightResult,
    evidence: 0,
  });
  writeExecutionReports(outDir, manifest, runId, startedAt, 'BLOCKED', {
    selected: plan.browsers.length * selected.length,
    passed: 0,
    failed: 0,
    errors: 0,
    skipped: 0,
    blocked: plan.browsers.length * selected.length,
  }, preflightResult, causes, traces, [], undefined, junitPath, { browserRuns });
}

interface MatrixContext {
  manifest: Manifest;
  selected: TcDef[];
  args: RunnerArgs;
  plan: BrowserPlan;
  runId: string;
  outDir: string;
  junitPath?: string;
  healMode: string;
  /** Explicit/declared store base shared across runs; undefined means per-run. */
  sharedStore?: string;
  targetUrl: string;
  startedAt: string;
  python: string;
}

/**
 * Executes the browser matrix: one Playwright process per browser inside its own
 * output directory, then a consolidated report. M-06 data verifications are
 * browser-independent SQLite reads, so they run exactly once per session and
 * are attached to the consolidated trace only (never duplicated per browser).
 */
async function executeMatrix(ctx: MatrixContext): Promise<number> {
  const { manifest, selected, plan, runId, outDir, junitPath, healMode, sharedStore } = ctx;
  const executions: BrowserExecution[] = [];

  for (const browser of plan.browsers) {
    const browserOut = join(outDir, 'browsers', browser);
    const browserRunId = `${runId}-${browser}`;
    const healStore = sharedStore
      ? browserStorePath(sharedStore, browser)
      : join(browserOut, 'autoheal_store.json');
    console.log(`browser ${browser}: ${BROWSER_INFO[browser].engine} -> ${repoRel(browserOut)}`);
    const execution = await runBrowserExecution(
      manifest, selected, browser, browserOut, browserRunId, ctx.targetUrl, ctx.python, healMode, healStore,
      ctx.args.visualBaseline, ctx.args.visualThreshold, ctx.args.createBaseline,
    );
    executions.push(execution);
    console.log(`[${browser}] ${execution.status}: ${execution.counts.passed} PASS / ${execution.counts.failed} FAIL / ${execution.counts.skipped} SKIPPED` +
      (execution.infraErrors.length > 0 ? ` / ${execution.infraErrors.length} infrastructure error(s)` : ''));
  }

  // M-06: run once per session; attach to the consolidated trace only.
  const dataVerifications = runDataVerifications(manifest, outDir, runId);
  if (dataVerifications.results.length > 0) {
    await ensureDataVerificationContract(outDir, ctx.python);
  }
  const consolidatedTraces = executions.flatMap((e) => e.traces.map((t) => ({ ...t })));
  attachDataVerifications(manifest, consolidatedTraces, dataVerifications.results);
  writeFileSync(join(outDir, 'execution_trace.json'), JSON.stringify(traceWrapper(manifest, runId, consolidatedTraces), null, 2), 'utf8');

  const infraErrors = executions.flatMap((e) => e.infraErrors.map((m) => `[${e.browser}] ${m}`));
  const counts = {
    selected: plan.browsers.length * selected.length,
    passed: executions.reduce((n, e) => n + e.counts.passed, 0),
    failed: executions.reduce((n, e) => n + e.counts.failed, 0) + dataVerifications.failed,
    errors: dataVerifications.errors,
    skipped: executions.reduce((n, e) => n + e.counts.skipped, 0),
    blocked: executions.reduce((n, e) => n + e.counts.blocked, 0),
  };
  const hardFailure = counts.failed > 0 || counts.errors > 0 || infraErrors.length > 0;
  const partial = executions.some((e) => e.status === 'PARTIAL') || counts.skipped > 0;
  const overall: ReportStatus = hardFailure ? 'FAIL' : partial ? 'PARTIAL' : 'PASS';

  const healStats = aggregateHealStats(healMode, executions);
  const browserRuns: BrowserRun[] = executions.map((e) => ({
    browser: e.browser,
    engine: BROWSER_INFO[e.browser].engine,
    run_id: e.runId,
    status: e.status,
    summary: {
      selected: e.counts.selected,
      executed: e.counts.passed + e.counts.failed + e.counts.errors,
      passed: e.counts.passed,
      failed: e.counts.failed,
      errors: e.counts.errors,
      blocked: e.counts.blocked,
      skipped: e.counts.skipped,
      omitted: Math.max(0, e.counts.selected - e.counts.passed - e.counts.failed - e.counts.errors - e.counts.skipped - e.counts.blocked),
    },
    duration_ms: Math.max(0, new Date(e.endedAt).getTime() - new Date(e.startedAt).getTime()),
    capture: captureConfig(e.browser),
    cases: e.traces.map((t) => caseFromTrace(t, e.outDir)),
    report_json: repoRel(join(e.outDir, 'report.json')),
    report_html: repoRel(join(e.outDir, 'report.html')),
    execution_trace: repoRel(join(e.outDir, 'execution_trace.json')),
    summary_json: repoRel(join(e.outDir, 'summary.json')),
    evidence_dir: repoRel(join(e.outDir, 'evidence')),
    ...(e.infraErrors.length > 0 ? { infrastructure_errors: e.infraErrors } : {}),
  }));

  writeSummary(outDir, manifest, runId, {
    selected: counts.selected,
    passed: counts.passed,
    failed: counts.failed,
    errors: counts.errors,
    skipped: counts.skipped,
    blocked: counts.blocked,
    preflight: 'READY',
    evidence: executions.reduce((n, e) => n + e.evidenceFiles, 0),
    infrastructure_errors: infraErrors.length,
  }, healStats);
  writeExecutionReports(
    outDir, manifest, runId, ctx.startedAt, overall, counts, 'READY', [], consolidatedTraces,
    infraErrors, healStats, junitPath, { browserRuns },
  );

  console.log(`matrix ${runId}: ${overall} — ${counts.passed} PASS / ${counts.failed} FAIL / ${counts.skipped} SKIPPED across ${plan.browsers.length} browser(s)`);
  if (dataVerifications.results.length > 0) {
    console.log(`data verifications: ${dataVerifications.passed} PASS / ${dataVerifications.failed} FAIL / ${dataVerifications.errors} ERROR (session-level, executed once)`);
  }
  return overall === 'PASS' ? EXIT_OK : EXIT_FAILURES;
}

// -- main --------------------------------------------------------------------//

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return EXIT_OK;
  }

  // M-10: Load global context and project context (if --project specified).
  // Project context provides isolated baselines, stores, evidence and reports.
  const globalContext = loadGlobalContext();
  let projectContext: ProjectContextType | null = null;
  let projectId: string | null = null;

  if (args.project) {
    projectId = args.project;
    if (!projectExists(projectId)) {
      console.warn(`Proyecto no encontrado: ${projectId}. Creando nuevo contexto.`);
      // Auto-create project context on first use
      createProject(projectId, projectId, `Proyecto creado automáticamente en ejecución`, 'sistema');
      registerProject(projectId, projectId, relative(REPO_ROOT, projectContextPath(projectId)));
    }
    projectContext = getProjectContext(projectId)!;
    setActiveProject(projectId);
    console.log(`Contexto de proyecto activo: ${projectId} (${projectContext.name})`);
  } else if (hasActiveProject()) {
    // Use previously active project if no --project specified but one is active
    const activeId = getActiveProjectId();
    if (activeId) {
      projectId = activeId;
      projectContext = getProjectContext(projectId)!;
      console.log(`Contexto de proyecto activo (previo): ${projectId} (${projectContext.name})`);
    }
  }

  const manifest = loadManifest(args);
  const selected = selectTestCases(manifest, args.tc);
  const browserPlan = resolveBrowserPlan(manifest, args);
  const runId = makeRunId();
  // Default out lives OUTSIDE qa/ on purpose: the M-01 bundle (`--bundle qa`)
  // must keep discovering only the curated business artifacts. Run
  // dirs are validated individually with `--bundle <out>`.
  const projectOutDir = projectContext && projectId
    ? resolve(projectContextPath(projectId), 'reports', runId)
    : resolve(args.out ?? join(REPO_ROOT, 'automation', '.runs', manifest.suite_id, runId));
  const outDir = projectOutDir;
  // M-02 adapter: JUnit XML is opt-in (`--junit [path]`) and derives from the
  // same ExecutionReport as report.json/report.html. No flag -> no new file.
  const junitPath = args.junit ? resolve(args.junitPath ?? join(outDir, 'junit.xml')) : undefined;
  // M-05: mode from the manifest need (OFF by default). The store defaults to
  // <out>/autoheal_store.json (per-run); --autoheal-store opts into cross-run
  // reuse. OFF never touches the store (M-03 only-writes-under-<out> guarantee).
  const ahNeed = manifest.requirements.need.auto_healing as Record<string, unknown> | undefined;
  const healMode = String(ahNeed?.mode ?? 'OFF');
  const declaredStore = typeof ahNeed?.store === 'string' ? (ahNeed.store as string) : '';
  // M-07: a store shared across runs must never be shared across engines. The
  // matrix namespaces the explicit base per browser; without an explicit base
  // each browser gets its own store inside its isolated output directory.
  const sharedStore = args.autohealStore ?? (declaredStore ? resolve(REPO_ROOT, declaredStore) : undefined);
  const healStore = resolve(sharedStore ?? join(outDir, 'autoheal_store.json'));
  mkdirSync(join(outDir, 'evidence'), { recursive: true });
  for (const tc of selected) {
    const spec = resolve(REPO_ROOT, tc.spec);
    if (!existsSync(spec)) {
      fail(`test case '${tc.test_case_id}' references a missing spec file: ${tc.spec}`, EXIT_USAGE);
    }
  }

  let stopServer: (() => void) | null = null;
  const startedAt = new Date().toISOString();
  try {
    let targetUrl = resolveTarget(manifest);
    if (manifest.web_server) {
      stopServer = await startServer(manifest.web_server);
      targetUrl = (manifest.web_server.url ?? targetUrl).replace(/\/+$/, '');
    }

    let preflightResult = 'SKIPPED';
    if (args.noPreflight) {
      console.log('pre-flight: SKIPPED (--no-preflight, debug only)');
    } else {
      const record = await runPreflight(
        manifest,
        join(outDir, 'evidence'),
        outDir,
        args.python,
        browserPlan.matrix ? browserPlan.browsers : undefined,
      );
      preflightResult = record.result ?? '?';
      console.log(`pre-flight: ${preflightResult}`);
      if (preflightResult !== 'READY') {
        const causes = Array.isArray(record.blocked_reasons) ? record.blocked_reasons : [];
        console.error('pre-flight BLOCKED (automation NOT started):');
        for (const c of causes) console.error(`  - ${c}`);
        if (browserPlan.matrix) {
          // M-07: a missing browser blocks the whole matrix. Nothing runs, no
          // partial success is reported, and every requested browser is recorded.
          writeMatrixBlocked(
            outDir, manifest, runId, startedAt, selected, browserPlan, preflightResult,
            causes.map((c) => String(c)), junitPath,
          );
          return EXIT_PREFLIGHT_BLOCKED;
        }
        const traces = selected.map((tc) => blockedTrace(manifest, runId, tc, causes));
        writeFileSync(join(outDir, 'execution_trace.json'), JSON.stringify(traceWrapper(manifest, runId, traces), null, 2), 'utf8');
        writeSummary(outDir, manifest, runId, {
          selected: selected.length, passed: 0, failed: 0, errors: 0, skipped: 0, blocked: selected.length,
          preflight: preflightResult, evidence: 0,
        });
        writeExecutionReports(outDir, manifest, runId, startedAt, 'BLOCKED', {
          selected: selected.length, passed: 0, failed: 0, errors: 0, skipped: 0, blocked: selected.length,
        }, preflightResult, causes.map((c) => String(c)), traces, [], undefined, junitPath);
        return EXIT_PREFLIGHT_BLOCKED;
      }
    }

    if (browserPlan.matrix) {
      return await executeMatrix({
        manifest,
        selected,
        args,
        plan: browserPlan,
        runId,
        outDir,
        junitPath,
        healMode,
        sharedStore,
        targetUrl,
        startedAt,
        python: args.python,
      });
    }

    const specFiles = selected.map((tc) => resolve(REPO_ROOT, tc.spec));
    const pwCode = await runPlaywright(specFiles, outDir, targetUrl, {
      mode: healMode, store: healStore, runId, app: manifest.app, suiteId: manifest.suite_id,
    }, selected.map((tc) => tc.test_name));
    const raw = readRawReport(outDir);
    const mapped = mapTests(manifest, selected, raw, outDir, runId);
    if (mapped.unmatched > 0) {
      console.warn(`warning: ${mapped.unmatched} raw test(s) not registered in the suite manifest (ignored)`);
    }
    const traces = mapped.traces;
    const healStats = enrichAutoHealing(outDir, manifest, selected, traces);
    // Only HIGH_CONFIDENCE owns the reuse store. OFF and OBSERVE must not read
    // or write it, so enrichStore() is never invoked for them.
    if (healStats.mode === 'HIGH_CONFIDENCE') {
      enrichStore(healStore, selected);
    }

    // M-08: Visual comparison against approved baselines (only when requested).
    const visualResult = await runVisualComparison(traces, manifest, outDir, runId, args);
    if (visualResult.visualComparisons.length > 0) {
      console.log(`visual comparison: ${visualResult.visualComparisons.length} caso(s) evaluado(s)`);
    }

    // M-06: Execute data verifications declared in the manifest
    const dataVerifications = runDataVerifications(manifest, outDir, runId);
    if (dataVerifications.results.length > 0) {
      console.log(`data verifications: ${dataVerifications.passed} PASS / ${dataVerifications.failed} FAIL / ${dataVerifications.errors} ERROR`);

      // Validate data_verification.json against its M-01 contract using the
      // canonical validator (same rules as the bundle gate; no partial copy).
      const dvPath = join(outDir, 'data_verification.json');
      const dvCheck = await validateArtifactM01(dvPath, 'data-verification', args.python);
      if (!dvCheck.ok) {
        console.error('data_verification.json failed M-01 validation against the data-verification contract');
        if (dvCheck.detail) console.error(dvCheck.detail);
        fail('data_verification.json does not conform to the data-verification contract', EXIT_USAGE);
      }

      // Attach verification results to traces using explicit test_case_id when available
      for (const trace of traces) {
        const tcId = String(trace.test_case_id);
        const related = dataVerifications.results.filter((v) => {
          // Prefer explicit test_case_id from the request
          const req = manifest.data_verifications?.find((r) => r.verification_id === v.verification_id);
          if (req?.test_case_id) {
            return req.test_case_id === tcId;
          }
          // Fallback to text matching only when no explicit link exists
          return v.description.includes(tcId) || v.verification_id.includes(tcId);
        });
        if (related.length > 0) {
          (trace as Record<string, unknown>).data_verifications = related;
        }
      }
    }

    writeFileSync(join(outDir, 'execution_trace.json'), JSON.stringify(traceWrapper(manifest, runId, traces), null, 2), 'utf8');
    printResults(traces);
    // Playwright's process exit code is authoritative: a non-zero code that no
    // mapped FAIL/SKIPPED explains (e.g. a global/unhandled error while every
    // selected Test Case passed) must never be reported as a successful run.
    const testDataFailures = mapped.failed + dataVerifications.failed + dataVerifications.errors;
    const mappedOutcomes = testDataFailures + mapped.skipped;
    const infrastructureErrors: string[] = [];
    if (pwCode !== 0 && mappedOutcomes === 0) {
      infrastructureErrors.push(playwrightFailureMessage(pwCode, raw));
      console.error(`playwright: exit ${pwCode} with no mapped FAIL/SKIPPED — recording an infrastructure error`);
    }
    const evidenceFiles = traces.reduce((n, t) => n + ((t.evidence as string[] | undefined)?.length ?? 0), 0);
    writeSummary(outDir, manifest, runId, {
      selected: selected.length,
      passed: mapped.passed,
      failed: mapped.failed + dataVerifications.failed,
      errors: dataVerifications.errors,
      skipped: mapped.skipped,
      blocked: 0,
      preflight: preflightResult,
      evidence: evidenceFiles,
      playwright_exit_code: pwCode,
      infrastructure_errors: infrastructureErrors.length,
    }, healStats);
    const overallStatus =
      testDataFailures > 0 ? 'FAIL'
        : infrastructureErrors.length > 0 ? 'FAIL'
          : mapped.skipped > 0 ? 'PARTIAL' : 'PASS';
    writeExecutionReports(outDir, manifest, runId, startedAt, overallStatus, {
      selected: selected.length,
      passed: mapped.passed,
      failed: mapped.failed + dataVerifications.failed,
      errors: dataVerifications.errors,
      skipped: mapped.skipped,
      blocked: 0,
    }, preflightResult, [], traces, infrastructureErrors, healStats, junitPath);
    console.log(`run ${runId}: ${mapped.passed} PASS / ${mapped.failed} FAIL / ${mapped.skipped} SKIPPED (playwright exit ${pwCode})`);
    if (dataVerifications.results.length > 0) {
      console.log(`data verifications: ${dataVerifications.passed} PASS / ${dataVerifications.failed} FAIL / ${dataVerifications.errors} ERROR`);
    }
    if (healStats.attempts > 0 || healStats.mode !== 'OFF') {
      console.log(`auto-healing: mode=${healStats.mode}, attempts=${healStats.attempts}, recoveries_used=${healStats.recoveries_used}, reused=${healStats.reused}, duplicate_prevented=${healStats.duplicate_prevented}, ai_calls=0`);
    }
    return (mappedOutcomes > 0 || infrastructureErrors.length > 0) ? EXIT_FAILURES : EXIT_OK;
  } finally {
    if (stopServer) stopServer();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    const e = err as FatalError;
    console.error(`runner error: ${e.message}`);
    process.exitCode = e.exitCode ?? EXIT_USAGE;
  },
);