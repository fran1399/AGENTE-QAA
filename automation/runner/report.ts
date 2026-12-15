// M-02 — Execution report generator (JSON + HTML).
//
// Generates a structured JSON report and a human-readable HTML report from
// the same execution data. The HTML is always derived from the JSON (never
// from a separate source), so both formats stay consistent by construction.
//
// The generator is pure: it receives the execution data and returns/writes
// the reports. It never re-runs tests, never invents results, and never
// exposes credentials or environment secrets.
//
// M-07 adds the browser matrix additively:
//   - `browser` on a single-browser run / case;
//   - `browser_runs[]` on the consolidated run, with per-browser summaries,
//     case data, artifact paths and capture configuration;
//   - a `Comparativa` tab that is always present. It renders the functional
//     matrix and the side-by-side screenshots when at least two comparable
//     runs exist; otherwise it explains why the comparison is not available.
// The comparison is descriptive only: it never claims a product defect and
// never performs pixel diffing (that belongs to M-08).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import type { A11yScanResult } from './accessibility.js';

// --------------------------------------------------------------------------- //
// Types
// --------------------------------------------------------------------------- //

export type ReportStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED' | 'PARTIAL';

export interface ReportCase {
  test_case_id: string;
  title: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'SKIPPED';
  duration_ms: number;
  spec: string;
  /** M-07: browser that produced this case (absent in legacy reports). */
  browser?: string;
  error?: string;
  block_reason?: string;
  evidence: string[];
  auto_healing?: Record<string, unknown>;
  /** M-08: visual comparison result attached to this Test Case. */
  visual?: ReportCaseVisual;
  /** M-09: accessibility scan result attached to this Test Case. */
  a11y?: ReportCaseA11y;
}

export interface ReportSummary {
  selected: number;
  executed: number;
  passed: number;
  failed: number;
  errors: number;
  blocked: number;
  skipped: number;
  omitted: number;
}

export interface ReportPreflight {
  result: 'READY' | 'BLOCKED' | 'SKIPPED';
  blocked_reasons?: string[];
  record_path?: string;
}

export interface ReportAutoHealing {
  mode: 'OFF' | 'OBSERVE' | 'HIGH_CONFIDENCE';
  attempts: number;
  recoveries_used: number;
  reused: number;
  duplicate_prevented: number;
  ai_calls: number;
}

export interface ReportEvidenceIndex {
  path: string;
  type?: string;
  test_case_id?: string;
  /** M-07: browser that produced the evidence. */
  browser?: string;
}

/** M-08: result of comparing a capture against its approved baseline. */
export interface VisualComparisonResult {
  baseline_path: string;
  current_path: string;
  diff_path: string | null;
  status: 'MATCH' | 'DIFF' | 'NO_BASELINE' | 'INVALID_IMAGE' | 'DIMENSION_MISMATCH';
  metrics: {
    total_pixels: number;
    different_pixels: number;
    diff_percentage: number;
    max_channel_diff: number;
    mean_channel_diff: number;
    diff_bounds: { min_x: number; min_y: number; max_x: number; max_y: number } | null;
  } | null;
  threshold: number;
  baseline: {
    test_case_id: string;
    browser: string;
    viewport: { width: number; height: number };
    device_scale_factor: number;
    approved: boolean;
    approved_at?: string;
    approved_by?: string;
  } | null;
  current: {
    test_case_id: string;
    browser: string;
    viewport: { width: number; height: number };
    device_scale_factor: number;
  };
  error?: string;
}

/** M-08: visual comparison block attached to a ReportCase. */
export interface ReportCaseVisual {
  test_case_id: string;
  browser: string;
  baseline_exists: boolean;
  baseline_approved: boolean;
  comparison: VisualComparisonResult | null;
}

/** M-09: accessibility finding attached to a ReportCase. */
export interface ReportCaseA11y {
  test_case_id: string;
  browser: string;
  scan: A11yScanResult | null;
}

/** M-07: capture conditions of a browser run (equivalent across the matrix). */
export interface BrowserCapture {
  screenshot: 'on' | 'only-on-failure';
  trace: string;
  video: string;
  device: string;
  viewport: { width: number; height: number };
  device_scale_factor: number;
}

/** M-07: one browser execution inside the consolidated report. */
export interface BrowserRun {
  browser: string;
  engine: string;
  run_id: string;
  status: ReportStatus;
  summary: ReportSummary;
  duration_ms: number;
  capture: BrowserCapture;
  cases: ReportCase[];
  /** Repo-relative paths (same convention as evidence). */
  report_json?: string;
  report_html?: string;
  execution_trace?: string;
  summary_json?: string;
  evidence_dir?: string;
  infrastructure_errors?: string[];
}

export interface ExecutionReport {
  report_id: string;
  run_id: string;
  suite_id: string;
  app: string;
  platform: string;
  /** M-07: browser of a single-browser report (absent in legacy reports). */
  browser?: string;
  /** M-07: per-browser executions of a consolidated matrix report. */
  browser_runs?: BrowserRun[];
  started_at: string;
  ended_at: string;
  duration_ms: number;
  overall_status: ReportStatus;
  summary: ReportSummary;
  cases: ReportCase[];
  preflight: ReportPreflight;
  auto_healing?: ReportAutoHealing;
  infrastructure_errors: string[];
  evidence_index: ReportEvidenceIndex[];
  /** M-08: visual comparison results for the consolidated report. */
  visual_comparisons?: ReportCaseVisual[];
  /** M-09: accessibility scan results for the consolidated report. */
  a11y_scans?: ReportCaseA11y[];
  generated_at: string;
}

export interface ReportInput {
  run_id: string;
  suite_id: string;
  app: string;
  platform: string;
  browser?: string;
  browser_runs?: BrowserRun[];
  started_at: string;
  ended_at: string;
  overall_status: ExecutionReport['overall_status'];
  summary: ReportSummary;
  cases: ReportCase[];
  preflight: ReportPreflight;
  auto_healing?: ReportAutoHealing;
  infrastructure_errors?: string[];
  evidence_index?: ReportEvidenceIndex[];
  /** M-08: visual comparison results for the consolidated report. */
  visual_comparisons?: ReportCaseVisual[];
  /** M-09: accessibility scan results for the consolidated report. */
  a11y_scans?: ReportCaseA11y[];
}

// --------------------------------------------------------------------------- //
// HTML escaping (XSS prevention)
// --------------------------------------------------------------------------- //

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// --------------------------------------------------------------------------- //
// Report-relative evidence links
// --------------------------------------------------------------------------- //
//
// Evidence paths inside the report are expressed relative to the repository
// root (e.g. `automation/.runs/<run>/evidence/x.json`), but report.html is
// written into `outDir` and opened from there. A browser resolves a relative
// href against the document location, so a repo-relative href would point to
// `<outDir>/automation/.runs/...` and 404. This builds a POSIX, percent-encoded
// href relative to the report's own directory: portable across machines and
// safe for names with spaces or non-ASCII characters.

function reportHref(reportDir: string, absolute: string): string {
  const rel = relative(reportDir, absolute);
  return rel.split(sep).map(encodeURIComponent).join('/');
}

function caseAnchor(testCaseId: string, browser?: string): string {
  return `case-${testCaseId}${browser ? `-${browser}` : ''}`;
}

// --------------------------------------------------------------------------- //
// Report ID
// --------------------------------------------------------------------------- //

function makeReportId(runId: string): string {
  return `ER-${runId.replace(/^R-/, '')}`;
}

// --------------------------------------------------------------------------- //
// JSON report
// --------------------------------------------------------------------------- //

export function buildReport(input: ReportInput): ExecutionReport {
  const durationMs = new Date(input.ended_at).getTime() - new Date(input.started_at).getTime();
  return {
    report_id: makeReportId(input.run_id),
    run_id: input.run_id,
    suite_id: input.suite_id,
    app: input.app,
    platform: input.platform,
    ...(input.browser ? { browser: input.browser } : {}),
    ...(input.browser_runs ? { browser_runs: input.browser_runs } : {}),
    started_at: input.started_at,
    ended_at: input.ended_at,
    duration_ms: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
    overall_status: input.overall_status,
    summary: input.summary,
    cases: input.cases,
    preflight: input.preflight,
    ...(input.auto_healing ? { auto_healing: input.auto_healing } : {}),
    infrastructure_errors: input.infrastructure_errors ?? [],
    evidence_index: input.evidence_index ?? [],
    ...(input.visual_comparisons ? { visual_comparisons: input.visual_comparisons } : {}),
    ...(input.a11y_scans ? { a11y_scans: input.a11y_scans } : {}),
    generated_at: new Date().toISOString(),
  };
}

export function writeReportJson(outDir: string, report: ExecutionReport): string {
  const file = join(outDir, 'report.json');
  writeFileSync(file, JSON.stringify(report, null, 2), 'utf8');
  return file;
}

// --------------------------------------------------------------------------- //
// HTML report (generated from the JSON report — single source of truth)
// --------------------------------------------------------------------------- //

function statusColor(status: string): string {
  switch (status) {
    case 'PASS': return '#10b981';
    case 'FAIL': return '#ef4444';
    case 'BLOCKED': return '#f59e0b';
    case 'PARTIAL': return '#3b82f6';
    case 'SKIPPED': return '#6b7280';
    default: return '#6b7280';
  }
}

function statusIcon(status: string): string {
  switch (status) {
    case 'PASS': return '✓';
    case 'FAIL': return '✗';
    case 'BLOCKED': return '⊘';
    case 'PARTIAL': return '◐';
    case 'SKIPPED': return '○';
    default: return '?';
  }
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function isImagePath(path: string): boolean {
  return ['.png', '.jpg', '.jpeg', '.webp'].includes(extname(path).toLowerCase());
}

// Plain-language outcome derived from the execution data only (never invented):
// it lists the non-PASS signals actually present in the report.
function describeOutcome(report: ExecutionReport): string {
  const s = report.summary;
  const bits: string[] = [];
  if (s.failed > 0) bits.push(`${s.failed} FAIL`);
  if (s.errors > 0) bits.push(`${s.errors} error(es)`);
  if (s.blocked > 0) bits.push(`${s.blocked} BLOCKED`);
  if (s.skipped > 0) bits.push(`${s.skipped} omitido(s)`);
  if (report.infrastructure_errors.length > 0) bits.push(`${report.infrastructure_errors.length} error(es) de infraestructura`);
  if (report.preflight.result === 'BLOCKED') bits.push('pre-flight BLOCKED');
  return bits.length > 0 ? bits.join(' · ') : 'sin señales de fallo';
}

// One-line conclusion derived from the execution state. It never claims a Bug
// or a validation that the runner cannot establish.
function buildConclusion(report: ExecutionReport): string {
  const s = report.summary;
  const clean =
    report.overall_status === 'PASS' &&
    s.failed === 0 &&
    s.errors === 0 &&
    s.blocked === 0 &&
    report.infrastructure_errors.length === 0;
  if (clean) {
    return 'La ejecución terminó en PASS, sin errores de infraestructura. Los resultados se derivan de esta corrida; la confirmación de Bugs y la validación independiente corresponden al análisis de QA (Bug Analyst / QA Reviewer).';
  }
  return `La ejecución terminó en ${report.overall_status} (${describeOutcome(report)}). Un FAIL no equivale a Bug: debe clasificarse (Failure Classification) antes de confirmar cualquier defecto. Este reporte cubre únicamente la ejecución de la suite.`;
}

// --------------------------------------------------------------------------- //
// M-07 — image dimensions (real files, no dependency)
// --------------------------------------------------------------------------- //

interface ImageSize { width: number; height: number }

function pngSize(buf: Buffer): ImageSize | null {
  if (buf.length < 24) return null;
  // 89 50 4E 47 0D 0A 1A 0A + IHDR length/type
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegSize(buf: Buffer): ImageSize | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) { offset += 1; continue; }
    const marker = buf[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
    const length = buf.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf &&
      marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

function webpSize(buf: Buffer): ImageSize | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return {
      width: 1 + buf.readUIntLE(24, 3),
      height: 1 + buf.readUIntLE(27, 3),
    };
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
}

/**
 * Reads the real dimensions of a capture from its file header. Returns null when
 * the format is unsupported or the file is unreadable: the report then says
 * "dimensiones no disponibles" instead of inventing a size.
 */
export function readImageSize(file: string): ImageSize | null {
  try {
    const buf = readFileSync(file);
    const ext = extname(file).toLowerCase();
    if (ext === '.png') return pngSize(buf);
    if (ext === '.jpg' || ext === '.jpeg') return jpegSize(buf);
    if (ext === '.webp') return webpSize(buf);
    return null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------- //
// M-07 — functional comparison (rows = Test Cases, columns = browsers)
// --------------------------------------------------------------------------- //

interface ComparisonCell {
  run: BrowserRun;
  testCase?: ReportCase;
}

interface ComparisonRow {
  test_case_id: string;
  title: string;
  spec: string;
  comparable: boolean;
  discrepancy: boolean;
  incomplete: boolean;
  cells: ComparisonCell[];
}

function comparisonRows(runs: BrowserRun[]): ComparisonRow[] {
  const order: string[] = [];
  const byRun = runs.map((run) => {
    const map = new Map<string, ReportCase>();
    for (const c of run.cases) {
      if (!map.has(c.test_case_id)) map.set(c.test_case_id, c);
    }
    return map;
  });
  for (const run of runs) {
    for (const c of run.cases) {
      if (!order.includes(c.test_case_id)) order.push(c.test_case_id);
    }
  }

  return order.map((id) => {
    const cells: ComparisonCell[] = runs.map((run, index) => ({
      run,
      testCase: byRun[index].get(id),
    }));
    const present = cells.map((c) => c.testCase).filter((c): c is ReportCase => c !== undefined);
    const identities = new Set(present.map((c) => `${c.title}\u0000${c.spec}`));
    const statuses = new Set(present.map((c) => c.status));
    return {
      test_case_id: id,
      title: present[0]?.title ?? '',
      spec: present[0]?.spec ?? '',
      comparable: identities.size <= 1,
      // A status difference between non-equivalent tests is not evidence of a
      // browser discrepancy; "No comparable" already states the limitation.
      discrepancy: identities.size <= 1 && present.length >= 2 && statuses.size > 1,
      incomplete: present.length < runs.length,
      cells,
    };
  });
}

function reportCaseLink(run: BrowserRun, c: ReportCase, outDir: string, repoRoot: string): string {
  if (!run.report_html) return '';
  const base = reportHref(outDir, resolve(repoRoot, run.report_html));
  return `${base}#${encodeURIComponent(caseAnchor(c.test_case_id, c.browser))}`;
}

function comparisonCellHtml(row: ComparisonRow, cell: ComparisonCell, outDir: string, repoRoot: string): string {
  const c = cell.testCase;
  if (!c) {
    const label = row.comparable ? 'No ejecutado' : 'No comparable';
    return `<td class="cmp-missing"><span>${escapeHtml(label)}</span></td>`;
  }
  const detail = reportCaseLink(cell.run, c, outDir, repoRoot);
  const evidence = c.evidence.map((ev, index) => {
    const abs = resolve(repoRoot, ev);
    const href = existsSync(abs) ? reportHref(outDir, abs) : '#';
    return `<a class="link ev-link" href="${escapeHtml(href)}" title="${escapeHtml(ev)}">Evidencia ${index + 1}</a>`;
  }).join('');
  const images = c.evidence.filter(isImagePath);
  const shot = images.length > 0
    ? (() => {
      const abs = resolve(repoRoot, images[0]);
      const href = existsSync(abs) ? reportHref(outDir, abs) : '#';
      return `<a class="link" href="${escapeHtml(href)}" title="${escapeHtml(images[0])}">Captura</a>`;
    })()
    : '';
  const links = [
    detail ? `<a class="link" href="${escapeHtml(detail)}">Detalle</a>` : '',
    shot,
    evidence,
  ].filter(Boolean).join(' ');
  const error = c.error
    ? `<div class="cmp-error" title="${escapeHtml(c.error)}">${escapeHtml(c.error.length > 120 ? `${c.error.slice(0, 120)}…` : c.error)}</div>`
    : '';
  return `<td>
    <span class="badge ${escapeHtml(c.status.toLowerCase())}">${statusIcon(c.status)} ${escapeHtml(c.status)}</span>
    <div class="mini">${formatDuration(c.duration_ms)}</div>
    ${links ? `<div class="cell-links">${links}</div>` : ''}
    ${error}
  </td>`;
}

function captureSummary(run: BrowserRun): string {
  const viewport = `${run.capture.viewport.width}×${run.capture.viewport.height} @${run.capture.device_scale_factor}x`;
  return `${run.capture.device} · viewport ${viewport} · captura ${run.capture.screenshot} · trace ${run.capture.trace} · video ${run.capture.video}`;
}

function comparisonRunStrip(runs: BrowserRun[], outDir: string, repoRoot: string): string {
  return `<div class="run-strip">${runs.map((run) => {
    const link = run.report_html
      ? `<a class="link" href="${escapeHtml(reportHref(outDir, resolve(repoRoot, run.report_html)))}">Abrir reporte</a>`
      : '<span class="mini">sin reporte</span>';
    const errors = run.infrastructure_errors && run.infrastructure_errors.length > 0
      ? `<div class="cmp-error" title="${escapeHtml(run.infrastructure_errors.join(' | '))}">${escapeHtml(run.infrastructure_errors[0])}</div>`
      : '';
    return `<div class="run-card">
      <div class="run-card-head">
        <span class="badge ${escapeHtml(run.status.toLowerCase())}">${statusIcon(run.status)} ${escapeHtml(run.status)}</span>
        <strong>${escapeHtml(run.browser)}</strong>
        <span class="mini">${escapeHtml(run.engine)}</span>
      </div>
      <div class="mini">${run.summary.passed}/${run.summary.selected} PASS · ${formatDuration(run.duration_ms)}</div>
      <div class="mini">${escapeHtml(captureSummary(run))}</div>
      <div class="mini mono">${escapeHtml(run.run_id)}</div>
      ${link}
      ${errors}
    </div>`;
  }).join('')}</div>`;
}

function comparisonMatrix(runs: BrowserRun[], outDir: string, repoRoot: string): string {
  const rows = comparisonRows(runs);
  const discrepancies = rows.filter((row) => row.discrepancy).length;
  const incomplete = rows.filter((row) => row.incomplete).length;
  const body = rows.map((row) => {
    const tags = [
      row.discrepancy ? '<span class="tag discrepancy">Discrepancia</span>' : '',
      !row.comparable ? '<span class="tag not-comparable">No comparable</span>' : '',
      row.incomplete ? '<span class="tag incomplete">Cobertura incompleta</span>' : '',
    ].filter(Boolean).join(' ');
    const cells = row.cells.map((cell) => comparisonCellHtml(row, cell, outDir, repoRoot)).join('');
    return `<tr class="${row.discrepancy ? 'discrepancy-row' : ''} ${!row.comparable ? 'not-comparable-row' : ''}">
      <th scope="row" class="cmp-case">
        <span class="mono">${escapeHtml(row.test_case_id)}</span>
        <div>${escapeHtml(row.title)}</div>
        <div class="mini mono">${escapeHtml(row.spec)}</div>
        ${tags ? `<div class="tags">${tags}</div>` : ''}
      </th>
      ${cells}
    </tr>`;
  }).join('\n');

  return `
    ${comparisonRunStrip(runs, outDir, repoRoot)}
    <p class="compare-note">Cada fila es un Test Case y cada columna un navegador. Una <strong>discrepancia</strong> indica estados distintos entre navegadores; no demuestra por sí sola un defecto del producto: requiere Failure Classification y análisis de QA. <strong>No ejecutado</strong> indica que esa ejecución no produjo resultado para el caso; <strong>No comparable</strong> indica que el ID aparece con título o spec distintos y no son pruebas equivalentes.</p>
    <p class="compare-note">Resumen: ${runs.length} navegador(es) · ${rows.length} Test Case(s) · ${discrepancies} discrepancia(s) · ${incomplete} caso(s) con cobertura incompleta.</p>
    <div class="table-wrapper">
      <table class="compare-table">
        <thead><tr><th scope="col">Test Case</th>${runs.map((run) => `<th scope="col">${escapeHtml(run.browser)}<div class="mini">${escapeHtml(run.engine)}</div></th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function screenshotGallery(runs: BrowserRun[], outDir: string, repoRoot: string): string {
  const rows = comparisonRows(runs);
  const cards: string[] = [];

  for (const row of rows) {
    const shots = row.cells.map((cell) => {
      if (!cell.testCase) return { run: cell.run, testCase: undefined, path: '', size: null as ImageSize | null };
      const image = cell.testCase.evidence.find(isImagePath);
      const size = image ? readImageSize(resolve(repoRoot, image)) : null;
      return { run: cell.run, testCase: cell.testCase, path: image ?? '', size };
    });
    // A case with no image in any browser still needs an explicit "Sin captura"
    // (the capture failed); only cases absent from every run are skipped.
    if (!shots.some((s) => s.testCase)) continue;

    const present = shots.filter((s) => s.path);
    const sizes = present.map((s) => s.size).filter((s): s is ImageSize => s !== null);
    const uniqueSizes = new Set(sizes.map((s) => `${s.width}x${s.height}`));
    // The Playwright device profile name is browser-specific by definition; the
    // conditions that must match are the capture policy, the logical viewport
    // and the real image dimensions, not the profile label.
    const capturePolicies = new Set(shots.map((s) => `${s.run.capture.screenshot}|${s.run.capture.trace}|${s.run.capture.video}`));
    const viewports = new Set(present.map((s) => `${s.run.capture.viewport.width}x${s.run.capture.viewport.height}`));
    const scales = new Set(present.map((s) => s.run.capture.device_scale_factor));
    // A larger image is not a different layout when it is exactly the logical
    // viewport multiplied by the recorded device scale factor (for example, a
    // profile with DPR 2). The matrix forces DPR 1 for equivalent captures,
    // but the report keeps this distinction for other configurations.
    const scaleExplained = sizes.length === present.length && present.length > 0 && viewports.size === 1 &&
      present.every((s) => s.size !== null &&
        s.size.width === s.run.capture.viewport.width * s.run.capture.device_scale_factor &&
        s.size.height === s.run.capture.viewport.height * s.run.capture.device_scale_factor);

    let warning = '';
    if (uniqueSizes.size > 1) {
      if (scaleExplained) {
        warning = `<div class="mini">Resolución distinta por deviceScaleFactor (${Array.from(scales).map((x) => `${x}x`).join(' vs ')}): ${Array.from(uniqueSizes).join(' · ')}. El viewport lógico es equivalente (${Array.from(viewports)[0]}); las imágenes se muestran ajustadas y no se modifican.</div>`;
      } else {
        warning = `<div class="compare-warning">Dimensiones distintas entre capturas (${Array.from(uniqueSizes).join(' · ')}): la comparación visual lado a lado no es equivalente.</div>`;
      }
    } else if (capturePolicies.size > 1 || viewports.size > 1) {
      warning = '<div class="compare-warning">Las condiciones de captura difieren entre navegadores: la comparación visual lado a lado no es equivalente.</div>';
    } else if (sizes.length > 0) {
      warning = `<div class="mini">Dimensiones coincidentes: ${Array.from(uniqueSizes)[0]} · condiciones de captura equivalentes (screenshot/trace/video).</div>`;
    }
    // A missing image compromises the visual comparison: state it explicitly
    // instead of letting the remaining dimensions look like full equivalence.
    const missingShots = shots.filter((s) => s.testCase && (!s.path || !existsSync(resolve(repoRoot, s.path)))).length;
    if (missingShots > 0) {
      warning += `<div class="compare-warning">Falta captura en ${missingShots} navegador(es): la comparación visual está incompleta.</div>`;
    }

    const figures = shots.map((shot) => {
      const label = `<figcaption><strong>${escapeHtml(shot.run.browser)}</strong> <span class="mini">${escapeHtml(shot.run.engine)}</span></figcaption>`;
      if (!shot.testCase) {
        const absent = row.comparable ? 'No ejecutado' : 'No comparable';
        return `<figure class="shot-card missing-shot">${label}<div class="no-shot">${escapeHtml(absent)}</div></figure>`;
      }
      if (!shot.path) return `<figure class="shot-card missing-shot">${label}<div class="no-shot">Sin captura</div></figure>`;
      const abs = resolve(repoRoot, shot.path);
      const exists = existsSync(abs);
      if (!exists) return `<figure class="shot-card missing-shot">${label}<div class="no-shot">Sin captura (archivo faltante)</div></figure>`;
      const href = reportHref(outDir, abs);
      const capture = shot.run.capture;
      const dims = shot.size
        ? `${shot.size.width}×${shot.size.height} px · viewport ${capture.viewport.width}×${capture.viewport.height} @${capture.device_scale_factor}x`
        : `dimensiones no disponibles · viewport ${capture.viewport.width}×${capture.viewport.height} @${capture.device_scale_factor}x`;
      return `<figure class="shot-card">
        ${label}
        <a href="${escapeHtml(href)}" target="_blank" rel="noopener"><img src="${escapeHtml(href)}" alt="${escapeHtml(`${shot.run.browser} — ${row.test_case_id} — ${row.title}`)}" loading="lazy"></a>
        <div class="mini">${escapeHtml(dims)} · <a class="link" href="${escapeHtml(href)}" target="_blank" rel="noopener">Abrir original</a></div>
        <div class="mini mono">${escapeHtml(shot.run.run_id)} · ${escapeHtml(shot.path)}</div>
      </figure>`;
    }).join('');

    cards.push(`<section class="shot-group">
      <h3><span class="mono">${escapeHtml(row.test_case_id)}</span> ${escapeHtml(row.title)}</h3>
      ${warning}
      <div class="shot-grid">${figures}</div>
    </section>`);
  }

  if (cards.length === 0) {
    return '<p class="compare-note">No hay capturas correspondientes para comparar. En modo multi-navegador las capturas se generan automáticamente con <span class="mono">screenshot: on</span>.</p>';
  }
  return `<h3 class="shot-title">Capturas lado a lado</h3>
    <p class="compare-note">Las imágenes son los archivos originales de cada ejecución: no se modifican ni se genera un diff. La comparación automática de imágenes corresponde a M-08.</p>
    ${cards.join('\n')}`;
}

function comparisonSection(report: ExecutionReport, outDir: string, repoRoot: string): string {
  const runs = report.browser_runs ?? [];
  const hasCases = runs.some((run) => run.cases.length > 0);
  if (runs.length < 2 || !hasCases) {
    const detail = runs.length === 1
      ? `Esta corrida incluyó un solo navegador (${escapeHtml(runs[0].browser)}).`
      : runs.length >= 2
        ? `Hay ${runs.length} ejecuciones, pero ninguna produjo Test Cases (${escapeHtml(runs.map((run) => `${run.browser}: ${run.status}`).join(', '))}). Revisá los errores de infraestructura de cada navegador.`
        : 'Esta corrida no incluye una matriz de navegadores (modo predeterminado: Chromium).';
    const heading = runs.length >= 2 && !hasCases
      ? 'No hay Test Cases ejecutados para comparar.'
      : 'No hay al menos dos ejecuciones comparables.';
    return `<div class="comparison-empty">
      <p><strong>${escapeHtml(heading)}</strong></p>
      <p>${detail} La comparación funcional y de capturas necesita dos o más ejecuciones de la misma suite en navegadores distintos con resultados de Test Cases.</p>
      <p>Para habilitarla, ejecutá la suite con <span class="mono">--browsers chromium,firefox</span> (o <span class="mono">--browsers chromium,firefox,webkit</span>). La pestaña permanece disponible siempre, pero no se muestra una tabla vacía.</p>
      <p class="mini">Esta vista no inventa resultados ni relaciones entre pruebas que no sean equivalentes.</p>
    </div>`;
  }

  return `${comparisonMatrix(runs, outDir, repoRoot)}
    ${screenshotGallery(runs, outDir, repoRoot)}
    <p class="compare-note mini">Alcance M-07: comparación funcional y visualización lado a lado. No se detectan diferencias píxel por píxel, no se generan imágenes diff y no se resuelven baselines visuales (M-08).</p>
    ${visualComparisonSection(report, outDir, repoRoot)}`;
}

function visualComparisonSection(
  report: ExecutionReport,
  outDir: string,
  repoRoot: string,
): string {
  const comparisons = report.visual_comparisons ?? [];
  if (comparisons.length === 0) {
    return '';
  }

  const matchCount = comparisons.filter((c) => c.comparison?.status === 'MATCH').length;
  const diffCount = comparisons.filter((c) => c.comparison?.status === 'DIFF').length;
  const noBaselineCount = comparisons.filter((c) => c.comparison?.status === 'NO_BASELINE').length;
  const errorCount = comparisons.filter((c) => c.comparison?.status === 'INVALID_IMAGE' || c.comparison?.status === 'DIMENSION_MISMATCH').length;

  const cards = comparisons.map((c) => {
    const comp = c.comparison;
    if (!comp) {
      return `<div class="visual-card">
        <h4>${escapeHtml(c.test_case_id)}</h4>
        <div class="mini">${escapeHtml(c.browser)}</div>
        <p class="compare-warning">Sin resultado de comparación disponible.</p>
      </div>`;
    }

    let statusBadge: string;
    let statusText: string;
    switch (comp.status) {
      case 'MATCH':
        statusBadge = '<span class="badge pass">✓ MATCH</span>';
        statusText = 'La captura coincide con la referencia aprobada dentro del umbral.';
        break;
      case 'DIFF':
        statusBadge = '<span class="badge fail">✗ DIFF</span>';
        statusText = `Diferencia visual detectada (${comp.metrics?.diff_percentage.toFixed(2) ?? 0}% > umbral ${comp.threshold}%).`;
        break;
      case 'NO_BASELINE':
        statusBadge = '<span class="badge blocked">⊘ SIN REFERENCIA</span>';
        statusText = 'No existe baseline aprobada para este Test Case, navegador y condiciones de captura.';
        break;
      case 'DIMENSION_MISMATCH':
        statusBadge = '<span class="badge fail">✗ DIMENSIONES</span>';
        statusText = 'Las dimensiones de la captura y la baseline no coinciden.';
        break;
      case 'INVALID_IMAGE':
      default:
        statusBadge = '<span class="badge error">⚠ IMAGEN INVÁLIDA</span>';
        statusText = comp.error ?? 'No se pudo leer una de las imágenes.';
    }

    const diffLink = comp.diff_path
      ? `<a class="link" href="${escapeHtml(reportHref(outDir, resolve(repoRoot, comp.diff_path)))}" target="_blank" rel="noopener">Ver imagen de diferencia</a>`
      : '';
    const currentLink = existsSync(resolve(repoRoot, comp.current_path))
      ? `<a class="link" href="${escapeHtml(reportHref(outDir, resolve(repoRoot, comp.current_path)))}" target="_blank" rel="noopener">Ver captura actual</a>`
      : `<span class="missing">Captura actual no disponible</span>`;
    const baselineLink = existsSync(resolve(repoRoot, comp.baseline_path))
      ? `<a class="link" href="${escapeHtml(reportHref(outDir, resolve(repoRoot, comp.baseline_path)))}" target="_blank" rel="noopener">Ver baseline</a>`
      : `<span class="missing">Baseline no disponible</span>`;

    const metricsHtml = comp.metrics
      ? `<div class="visual-metrics">
        <div class="metric"><div class="metric-value">${comp.metrics.diff_percentage.toFixed(2)}%</div><div class="metric-label">Diferencia</div></div>
        <div class="metric"><div class="metric-value">${comp.metrics.different_pixels}</div><div class="metric-label">Px diferentes</div></div>
        <div class="metric"><div class="metric-value">${comp.metrics.total_pixels}</div><div class="metric-label">Px totales</div></div>
        <div class="metric"><div class="metric-value">${comp.threshold}%</div><div class="metric-label">Umbral</div></div>
      </div>`
      : '';

    const imagesHtml = comp.status === 'DIFF' && comp.diff_path
      ? `<div class="visual-images">
        <div class="visual-image">
          <div class="mini">Baseline (referencia aprobada)</div>
          ${baselineLink}
        </div>
        <div class="visual-image">
          <div class="mini">Actual (captura de esta corrida)</div>
          ${currentLink}
        </div>
        <div class="visual-image">
          <div class="mini">Diferencia (áreas resaltadas en rojo)</div>
          ${diffLink}
        </div>
      </div>`
      : '';

    const boundsHtml = comp.metrics?.diff_bounds
      ? `<div class="mini">Región diferente: x[${comp.metrics.diff_bounds.min_x}-${comp.metrics.diff_bounds.max_x}], y[${comp.metrics.diff_bounds.min_y}-${comp.metrics.diff_bounds.max_y}]</div>`
      : '';

    const approvedInfo = comp.baseline
      ? `<div class="mini">Baseline aprobada: ${comp.baseline.approved ? 'Sí' : 'No'} · ${comp.baseline.approved_by ?? '—'} · ${comp.baseline.approved_at ?? '—'}</div>`
      : '';

    return `<div class="visual-card">
      <div class="visual-card-head">
        <span class="mono">${escapeHtml(c.test_case_id)}</span>
        ${statusBadge}
      </div>
      <div class="mini">${escapeHtml(c.browser)} · viewport ${comp.current.viewport.width}×${comp.current.viewport.height} @${comp.current.device_scale_factor}x</div>
      <p>${escapeHtml(statusText)}</p>
      ${metricsHtml}
      ${boundsHtml}
      ${approvedInfo}
      ${imagesHtml}
    </div>`;
  }).join('');

  const summaryTag = diffCount > 0 || noBaselineCount > 0 || errorCount > 0
    ? `<span class="badge fail">${diffCount} DIFF · ${noBaselineCount} sin referencia · ${errorCount} error(es)</span>`
    : `<span class="badge pass">${matchCount} coinciden con baseline</span>`;

  return `
    <section class="card-section">
      <h2><span class="section-icon">🖼️</span> Comparación visual (M-08)</h2>
      <div class="summary-grid">
        <div class="summary-card total"><div class="value">${comparisons.length}</div><div class="label">Comparaciones</div></div>
        <div class="summary-card pass"><div class="value">${matchCount}</div><div class="label">MATCH</div></div>
        <div class="summary-card fail"><div class="value">${diffCount}</div><div class="label">DIFF</div></div>
        <div class="summary-card blocked"><div class="value">${noBaselineCount}</div><div class="label">Sin referencia</div></div>
        <div class="summary-card error"><div class="value">${errorCount}</div><div class="label">Errores</div></div>
      </div>
      <p class="compare-note">Cada tarjeta compara la captura actual contra la baseline aprobada para el mismo Test Case, navegador, viewport y escala. Una diferencia visual no confirma por sí sola un defecto del producto: requiere análisis de QA y Failure Classification. Las capturas originales y las imágenes de diferencia no se modifican automáticamente.</p>
      <p class="summary-tag">${summaryTag}</p>
      <div class="visual-grid">${cards}</div>
    </section>`;
}

// --------------------------------------------------------------------------- //
// M-09 — Accessibility section
// --------------------------------------------------------------------------- //

function accessibilitySection(
  report: ExecutionReport,
  outDir: string,
  repoRoot: string,
): string {
  const scans = report.a11y_scans ?? [];
  if (scans.length === 0) {
    return '';
  }

  const passCount = scans.filter((s) => s.scan?.status === 'PASS').length;
  const failCount = scans.filter((s) => s.scan?.status === 'FAIL').length;
  const incompleteCount = scans.filter((s) => s.scan?.scanCompleted === false).length;

  let totalFindings = 0;
  const findingsBySeverity = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  for (const s of scans) {
    if (s.scan) {
      totalFindings += s.scan.total_findings;
      for (const sev of ['critical', 'serious', 'moderate', 'minor'] as const) {
        findingsBySeverity[sev] += s.scan.findings_by_severity[sev];
      }
    }
  }

  const cards = scans.map((s) => {
    const scan = s.scan;
    if (!scan) {
      return `<div class="a11y-card">
        <h4>${escapeHtml(s.test_case_id)}</h4>
        <div class="mini">${escapeHtml(s.browser)}</div>
        <p class="compare-warning">Sin resultado de accesibilidad disponible.</p>
      </div>`;
    }

    let statusBadge: string;
    let statusText: string;
    if (scan.status === 'PASS') {
      statusBadge = '<span class="badge pass">✓ PASS</span>';
      statusText = 'Sin problemas de accesibilidad detectados automáticamente.';
    } else {
      statusBadge = '<span class="badge fail">✗ FAIL</span>';
      statusText = `${scan.total_findings} hallazgo(s) de accesibilidad detectado(s).`;
    }

    const findingsHtml = scan.findings.map((f) => `
      <div class="a11y-finding ${f.severity}">
        <div class="a11y-finding-severity">${f.severity}</div>
        <div class="a11y-rule-id">${escapeHtml(f.rule_id)}</div>
        <div><strong>${escapeHtml(f.rule_name)}</strong></div>
        <div>${escapeHtml(f.description)}</div>
        ${f.wcag_reference ? `<div class="mini">WCAG: ${escapeHtml(f.wcag_reference)}</div>` : ''}
        ${f.evidence ? `<div class="mini">Evidencia: ${escapeHtml(f.evidence)}</div>` : ''}
        ${f.remediation ? `<div class="a11y-remediation">Remediación: ${escapeHtml(f.remediation)}</div>` : ''}
      </div>
    `).join('');

    const manualReviewHtml = scan.manual_review_required.length > 0
      ? `<div class="a11y-manual">Revisión manual requerida: ${scan.manual_review_required.join(', ')}</div>`
      : '';

    return `<div class="a11y-card">
      <div class="a11y-card-head">
        <span class="mono">${escapeHtml(s.test_case_id)}</span>
        ${statusBadge}
      </div>
      <div class="mini">${escapeHtml(s.browser)} · ${escapeHtml(scan.url)}</div>
      <p>${escapeHtml(statusText)}</p>
      <div class="a11y-metrics">
        <div class="a11y-metric">
          <div class="a11y-metric-value">${scan.total_findings}</div>
          <div class="a11y-metric-label">Hallazgos</div>
        </div>
        <div class="a11y-metric">
          <div class="a11y-metric-value">${scan.findings_by_severity.critical}</div>
          <div class="a11y-metric-label">Críticos</div>
        </div>
        <div class="a11y-metric">
          <div class="a11y-metric-value">${scan.findings_by_severity.serious}</div>
          <div class="a11y-metric-label">Serios</div>
        </div>
        <div class="a11y-metric">
          <div class="a11y-metric-value">${scan.findings_by_severity.moderate}</div>
          <div class="a11y-metric-label">Moderados</div>
        </div>
        <div class="a11y-metric">
          <div class="a11y-metric-value">${scan.findings_by_severity.minor}</div>
          <div class="a11y-metric-label">Menores</div>
        </div>
      </div>
      ${findingsHtml}
      ${manualReviewHtml}
      ${scan.error ? `<p class="compare-warning">Error de escaneo: ${escapeHtml(scan.error)}</p>` : ''}
      <p class="a11y-manual">Nota: Los hallazgos de accesibilidad no confirman por sí solos un defecto del producto. Requieren análisis de QA y Failure Classification.</p>
    </div>`;
  }).join('');

  const summaryTag = failCount > 0 || incompleteCount > 0
    ? `<span class="badge fail">${failCount} con hallazgos · ${incompleteCount} escaneo(s) incompleto(s)</span>`
    : `<span class="badge pass">${passCount} sin hallazgos automáticos</span>`;

  return `
    <section class="card-section">
      <h2><span class="section-icon">♿</span> Accesibilidad (M-09)</h2>
      <div class="summary-grid">
        <div class="summary-card total"><div class="value">${scans.length}</div><div class="label">Escaneos</div></div>
        <div class="summary-card pass"><div class="value">${passCount}</div><div class="label">PASS</div></div>
        <div class="summary-card fail"><div class="value">${failCount}</div><div class="label">Con hallazgos</div></div>
        <div class="summary-card blocked"><div class="value">${totalFindings}</div><div class="label">Total hallazgos</div></div>
        <div class="summary-card error"><div class="value">${incompleteCount}</div><div class="label">Incompletos</div></div>
      </div>
      <p class="compare-note">Cada tarjeta muestra el resultado del escaneo de accesibilidad para un Test Case y navegador. Los hallazgos son problemas detectados automáticamente, no defectos confirmados. Algunas reglas requieren revisión manual.</p>
      <p class="summary-tag">${summaryTag}</p>
      <div class="a11y-grid">${cards}</div>
    </section>`;
}

// --------------------------------------------------------------------------- //
// HTML rendering
// --------------------------------------------------------------------------- //

export function renderReportHtml(report: ExecutionReport, repoRoot: string, outDir: string): string {
  const r = report;
  const s = r.summary;
  const hasInfraErrors = r.infrastructure_errors.length > 0;
  const hasAutoHealing = r.auto_healing !== undefined;
  const hasPreflight = r.preflight.result !== 'SKIPPED';
  const showBrowser = r.cases.some((c) => c.browser) || (r.browser_runs?.length ?? 0) > 0;
  const browserNames = (r.browser_runs ?? []).map((run) => run.browser);

  const casesRows = r.cases.map((c) => {
    const evLinks = c.evidence.map((ev) => {
      const abs = resolve(repoRoot, ev);
      const exists = existsSync(abs);
      const href = exists ? reportHref(outDir, abs) : '#';
      const label = exists ? ev : `${ev} (faltante)`;
      return `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a>${exists ? '' : ' <span class="missing">(faltante)</span>'}</li>`;
    }).join('');
    const errorCell = c.error ? `<td class="error" title="${escapeHtml(c.error)}">${escapeHtml(c.error)}</td>` : '<td>—</td>';
    const blockCell = c.block_reason ? `<td class="error" title="${escapeHtml(c.block_reason)}">${escapeHtml(c.block_reason)}</td>` : '<td>—</td>';
    return `<tr id="${escapeHtml(caseAnchor(c.test_case_id, c.browser))}">
      <td class="mono">${escapeHtml(c.test_case_id)}</td>
      ${showBrowser ? `<td>${escapeHtml(c.browser ?? '—')}</td>` : ''}
      <td class="title-cell">${escapeHtml(c.title)}</td>
      <td><span class="badge ${escapeHtml(c.status.toLowerCase())}">${statusIcon(c.status)} ${escapeHtml(c.status)}</span></td>
      <td class="mono">${formatDuration(c.duration_ms)}</td>
      ${errorCell}
      ${blockCell}
      <td>${evLinks ? `<ul class="ev">${evLinks}</ul>` : '—'}</td>
    </tr>`;
  }).join('\n');

  const preflightSection = hasPreflight ? `
  <section class="card-section">
    <h2><span class="section-icon">🛫</span> Verificación previa (pre-flight)</h2>
    <div class="detail-grid">
      <div class="detail-item">
        <span class="detail-label">Resultado</span>
        <span class="badge ${escapeHtml(r.preflight.result.toLowerCase())}">${statusIcon(r.preflight.result)} ${escapeHtml(r.preflight.result)}</span>
      </div>
      ${r.preflight.record_path ? `
      <div class="detail-item">
        <span class="detail-label">Registro</span>
        <a href="${escapeHtml(reportHref(outDir, resolve(repoRoot, r.preflight.record_path)))}" class="link">${escapeHtml(r.preflight.record_path)}</a>
      </div>
      ` : ''}
    </div>
    ${r.preflight.blocked_reasons && r.preflight.blocked_reasons.length > 0 ? `
    <div class="blocked-reasons">
      <span class="detail-label">Motivos del bloqueo</span>
      <ul>${r.preflight.blocked_reasons.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
    </div>
    ` : ''}
    ${r.preflight.result === 'BLOCKED' ? `
    <p class="blocked-hint">La ejecución no se inició: la verificación previa (pre-flight) bloqueó la suite. Resolvé los motivos indicados y volvé a ejecutar.</p>
    ` : ''}
  </section>` : '';

  const autoHealingSection = hasAutoHealing ? `
  <section class="card-section">
    <h2><span class="section-icon">🔄</span> Auto-healing (M-05)</h2>
    <div class="metrics-row">
      <div class="metric"><span class="metric-value">${escapeHtml(r.auto_healing!.mode)}</span><span class="metric-label">Modo</span></div>
      <div class="metric"><span class="metric-value">${r.auto_healing!.attempts}</span><span class="metric-label">Intentos</span></div>
      <div class="metric"><span class="metric-value">${r.auto_healing!.recoveries_used}</span><span class="metric-label">Recuperaciones usadas</span></div>
      <div class="metric"><span class="metric-value">${r.auto_healing!.reused}</span><span class="metric-label">Reutilizadas</span></div>
      <div class="metric"><span class="metric-value">${r.auto_healing!.duplicate_prevented}</span><span class="metric-label">Duplicados evitados</span></div>
      <div class="metric"><span class="metric-value">${r.auto_healing!.ai_calls}</span><span class="metric-label">Llamadas IA</span></div>
    </div>
  </section>` : '';

  const infraErrorsSection = hasInfraErrors ? `
  <section class="card-section">
    <h2><span class="section-icon">⚠️</span> Errores de infraestructura</h2>
    <ul class="error-list">${r.infrastructure_errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
  </section>` : '';

  const evidenceIndexSection = r.evidence_index.length > 0 ? `
  <section class="card-section">
    <h2><span class="section-icon">📎</span> Índice de evidencia</h2>
    <div class="table-wrapper">
      <table>
        <thead><tr><th>Ruta</th><th>Tipo</th><th>Caso de prueba</th>${showBrowser ? '<th>Navegador</th>' : ''}</tr></thead>
        <tbody>
          ${r.evidence_index.map((e) => {
            const href = reportHref(outDir, resolve(repoRoot, e.path));
            return `<tr>
            <td class="mono"><a href="${escapeHtml(href)}" class="link">${escapeHtml(e.path)}</a></td>
            <td>${escapeHtml(e.type ?? '—')}</td>
            <td class="mono">${escapeHtml(e.test_case_id ?? '—')}</td>
            ${showBrowser ? `<td>${escapeHtml(e.browser ?? '—')}</td>` : ''}
          </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  </section>` : '';

  const browserMeta = r.browser
    ? `<div class="meta-item"><span class="meta-label">Navegador:</span> ${escapeHtml(r.browser)}</div>`
    : (browserNames.length > 0
      ? `<div class="meta-item"><span class="meta-label">Navegadores:</span> ${escapeHtml(browserNames.join(', '))}</div>`
      : '');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Reporte de ejecución — ${escapeHtml(r.suite_id)}</title>
  <style>
    :root {
      --bg-primary: #0f172a;
      --bg-secondary: #1e293b;
      --bg-card: #1e293b;
      --bg-hover: #334155;
      --text-primary: #f1f5f9;
      --text-secondary: #94a3b8;
      --text-muted: #64748b;
      --border: #334155;
      --accent: #3b82f6;
      --pass: #10b981;
      --fail: #ef4444;
      --blocked: #f59e0b;
      --skipped: #6b7280;
      --shadow: 0 1px 3px rgba(0,0,0,0.3);
      --radius: 0.75rem;
    }
    [data-theme="light"] {
      --bg-primary: #f8fafc;
      --bg-secondary: #ffffff;
      --bg-card: #ffffff;
      --bg-hover: #f1f5f9;
      --text-primary: #0f172a;
      --text-secondary: #475569;
      --text-muted: #64748b;
      --border: #e2e8f0;
      --shadow: 0 1px 3px rgba(0,0,0,0.1);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-size: 16px; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
      background: var(--bg-primary);
      color: var(--text-primary);
      line-height: 1.6;
      transition: background-color 0.3s ease, color 0.3s ease;
    }
    .container { max-width: 1200px; margin: 0 auto; padding: 1.5rem; }

    /* Header */
    .header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 1rem 1.5rem; background: var(--bg-card);
      border: 1px solid var(--border); border-radius: var(--radius);
      margin-bottom: 1.5rem; box-shadow: var(--shadow);
      position: sticky; top: 0; z-index: 100;
    }
    .brand { display: flex; align-items: center; gap: 0.75rem; }
    .brand-icon { font-size: 1.5rem; }
    .brand-text { font-weight: 700; font-size: 1.1rem; color: var(--text-primary); }
    .theme-toggle {
      display: flex; align-items: center; gap: 0.5rem;
      padding: 0.5rem 1rem; background: var(--bg-hover); border: 1px solid var(--border);
      border-radius: var(--radius); cursor: pointer; font-size: 0.875rem;
      color: var(--text-primary); transition: all 0.2s ease;
    }
    .theme-toggle:hover { background: var(--border); }
    .theme-toggle:focus { outline: 2px solid var(--accent); outline-offset: 2px; }

    /* Hero */
    .hero {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 2rem; margin-bottom: 1.5rem;
      box-shadow: var(--shadow);
    }
    .hero-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 1rem; margin-bottom: 1.5rem; }
    .suite-name { font-size: 1.5rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.25rem; }
    .run-ref { font-family: 'SF Mono', 'Consolas', monospace; font-size: 0.875rem; color: var(--text-muted); }
    .status-badge {
      display: inline-flex; align-items: center; gap: 0.5rem;
      padding: 0.75rem 1.5rem; border-radius: var(--radius);
      font-weight: 700; font-size: 1.125rem; text-transform: uppercase; letter-spacing: 0.05em;
    }
    .status-badge.pass { background: rgba(16, 185, 129, 0.15); color: var(--pass); border: 1px solid var(--pass); }
    .status-badge.fail { background: rgba(239, 68, 68, 0.15); color: var(--fail); border: 1px solid var(--fail); }
    .status-badge.blocked { background: rgba(245, 158, 11, 0.15); color: var(--blocked); border: 1px solid var(--blocked); }
    .status-badge.skipped { background: rgba(107, 114, 128, 0.15); color: var(--skipped); border: 1px solid var(--skipped); }
    .status-badge.partial { background: rgba(59, 130, 246, 0.15); color: var(--accent); border: 1px solid var(--accent); }
    .meta-row { display: flex; gap: 1.5rem; flex-wrap: wrap; font-size: 0.875rem; color: var(--text-secondary); }
    .meta-item { display: flex; align-items: center; gap: 0.35rem; }
    .meta-label { color: var(--text-muted); }

    /* Tabs */
    .tabs { margin-bottom: 1.5rem; }
    .tablist {
      display: flex; gap: 0.5rem; border-bottom: 1px solid var(--border);
      overflow-x: auto; padding-bottom: 0;
    }
    .tab {
      appearance: none; border: 1px solid transparent; border-bottom: none;
      background: transparent; color: var(--text-secondary);
      padding: 0.75rem 1.25rem; font-size: 0.95rem; font-weight: 600;
      border-radius: var(--radius) var(--radius) 0 0; cursor: pointer;
      white-space: nowrap;
    }
    .tab:hover { background: var(--bg-hover); color: var(--text-primary); }
    .tab[aria-selected="true"] {
      background: var(--bg-card); color: var(--text-primary);
      border-color: var(--border); border-bottom: 1px solid var(--bg-card);
      margin-bottom: -1px;
    }
    .tab:focus { outline: 2px solid var(--accent); outline-offset: -2px; }
    [role="tabpanel"] { outline: none; }
    [role="tabpanel"]:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
    [hidden] { display: none !important; }

    /* Summary cards */
    .summary-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 1rem; margin-bottom: 1.5rem;
    }
    .summary-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 1.25rem; box-shadow: var(--shadow);
      transition: transform 0.2s ease, box-shadow 0.2s ease;
    }
    .summary-card:hover { transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
    .summary-card .value { font-size: 2.25rem; font-weight: 700; line-height: 1; margin-bottom: 0.5rem; }
    .summary-card .label { font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .summary-card.total .value { color: var(--accent); }
    .summary-card.pass .value { color: var(--pass); }
    .summary-card.fail .value { color: var(--fail); }
    .summary-card.blocked .value { color: var(--blocked); }
    .summary-card.skipped .value { color: var(--skipped); }
    .summary-card.error .value { color: #f97316; }

    /* Sections */
    .card-section {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 1.5rem; margin-bottom: 1.5rem;
      box-shadow: var(--shadow);
    }
    .card-section h2 {
      font-size: 1.125rem; font-weight: 600; margin-bottom: 1rem;
      display: flex; align-items: center; gap: 0.5rem;
    }
    .section-icon { font-size: 1.25rem; }

    /* Table */
    .table-wrapper { overflow-x: auto; border-radius: var(--radius); border: 1px solid var(--border); }
    table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
    th, td { padding: 0.875rem 1rem; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { background: var(--bg-hover); font-weight: 600; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); }
    tr:last-child td { border-bottom: none; }
    tr:hover { background: var(--bg-hover); }
    .mono { font-family: 'SF Mono', 'Consolas', monospace; font-size: 0.8rem; }
    .title-cell { max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .error { color: var(--fail); }
    .error[title] { cursor: help; }

    /* Badges */
    .badge {
      display: inline-flex; align-items: center; gap: 0.35rem;
      padding: 0.35rem 0.75rem; border-radius: 999px;
      font-size: 0.75rem; font-weight: 600; text-transform: uppercase;
      letter-spacing: 0.025em; white-space: nowrap;
    }
    .badge.pass { background: rgba(16, 185, 129, 0.15); color: var(--pass); }
    .badge.fail { background: rgba(239, 68, 68, 0.15); color: var(--fail); }
    .badge.blocked { background: rgba(245, 158, 11, 0.15); color: var(--blocked); }
    .badge.skipped { background: rgba(107, 114, 128, 0.15); color: var(--skipped); }
    .badge.partial { background: rgba(59, 130, 246, 0.15); color: var(--accent); }

    /* Detail grids */
    .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; }
    .detail-item { display: flex; flex-direction: column; gap: 0.35rem; }
    .detail-label { font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .blocked-reasons { margin-top: 1rem; }
    .blocked-reasons ul { margin-top: 0.5rem; padding-left: 1.25rem; }
    .blocked-reasons li { color: var(--fail); font-size: 0.875rem; }
    .blocked-hint { margin-top: 1rem; color: var(--text-secondary); font-size: 0.875rem; }

    /* Metrics */
    .metrics-row { display: flex; gap: 1.5rem; flex-wrap: wrap; }
    .metric { display: flex; flex-direction: column; gap: 0.25rem; }
    .metric-value { font-size: 1.5rem; font-weight: 700; color: var(--text-primary); }
    .metric-label { font-size: 0.75rem; color: var(--text-muted); }

    /* Lists */
    ul.ev { list-style: none; padding: 0; margin: 0; }
    ul.ev li { margin-bottom: 0.25rem; }
    ul.ev li:last-child { margin-bottom: 0; }
    .error-list { list-style: none; padding: 0; }
    .error-list li { padding: 0.5rem 0.75rem; background: rgba(239, 68, 68, 0.1); border-left: 3px solid var(--fail); margin-bottom: 0.5rem; border-radius: 0.25rem; }

    /* Links */
    .link { color: var(--accent); text-decoration: none; word-break: break-all; }
    .link:hover { text-decoration: underline; }
    .missing { color: var(--blocked); font-size: 0.75rem; }

    /* M-07 comparison */
    .comparison-empty {
      background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 1.5rem; box-shadow: var(--shadow); display: grid; gap: 0.75rem;
    }
    .run-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; margin-bottom: 1rem; }
    .run-card {
      background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 1rem; box-shadow: var(--shadow); display: grid; gap: 0.35rem;
    }
    .run-card-head { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .mini { font-size: 0.75rem; color: var(--text-muted); }
    .compare-note { font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1rem; }
    .compare-warning {
      grid-column: 1 / -1; padding: 0.5rem 0.75rem; border-left: 3px solid var(--blocked);
      background: rgba(245, 158, 11, 0.1); color: var(--text-primary); font-size: 0.85rem;
      border-radius: 0.25rem; margin-bottom: 0.5rem;
    }
    .compare-table th[scope="col"] { position: sticky; top: 0; z-index: 1; }
    .cmp-case { min-width: 240px; text-transform: none; letter-spacing: 0; font-size: 0.8rem; }
    .cmp-case > div { margin-top: 0.25rem; color: var(--text-secondary); font-weight: 400; }
    .cmp-missing { color: var(--text-muted); font-style: italic; }
    .cmp-error { color: var(--fail); font-size: 0.75rem; margin-top: 0.35rem; max-width: 260px; }
    .cell-links { display: flex; flex-wrap: wrap; gap: 0.35rem 0.6rem; margin-top: 0.4rem; font-size: 0.75rem; }
    .ev-link { white-space: nowrap; }
    .tags { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.35rem; }
    .tag { font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; padding: 0.2rem 0.45rem; border-radius: 999px; }
    .tag.discrepancy { background: rgba(245, 158, 11, 0.18); color: var(--blocked); }
    .tag.not-comparable { background: rgba(239, 68, 68, 0.15); color: var(--fail); }
    .tag.incomplete { background: rgba(107, 114, 128, 0.2); color: var(--text-secondary); }
    .discrepancy-row td, .discrepancy-row th { background: rgba(245, 158, 11, 0.07); }
    .not-comparable-row td, .not-comparable-row th { background: rgba(239, 68, 68, 0.05); }
    .shot-title { font-size: 1.05rem; margin: 1.5rem 0 0.5rem; }
    .shot-group { margin-bottom: 1.5rem; }
    .shot-group h3 { font-size: 0.95rem; margin-bottom: 0.5rem; }
    .shot-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; }
    .shot-card {
      background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 0.75rem; display: grid; gap: 0.4rem;
    }
    .shot-card img {
      width: 100%; height: auto; max-height: 420px; object-fit: contain;
      background: #fff; border: 1px solid var(--border); border-radius: 0.4rem;
    }
    .no-shot {
      min-height: 140px; display: flex; align-items: center; justify-content: center;
      border: 1px dashed var(--border); border-radius: 0.4rem; color: var(--text-muted);
      font-size: 0.85rem;
    }

    /* M-08 visual comparison */
    .visual-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
      margin-top: 1rem;
    }
    .visual-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 1rem; box-shadow: var(--shadow);
      display: grid; gap: 0.75rem;
    }
    .visual-card-head {
      display: flex; justify-content: space-between; align-items: center;
      flex-wrap: wrap; gap: 0.5rem;
    }
    .visual-metrics {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 0.5rem; margin: 0.5rem 0;
    }
    .visual-images {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 0.75rem; margin-top: 0.5rem;
    }
    .visual-image {
      background: var(--bg-secondary); border: 1px solid var(--border);
      border-radius: 0.4rem; padding: 0.5rem; display: grid; gap: 0.35rem;
    }
    .summary-tag { font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 0.5rem; }

    /* M-09 accessibility section */
    .a11y-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
      margin-top: 1rem;
    }
    .a11y-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 1rem; box-shadow: var(--shadow);
      display: grid; gap: 0.75rem;
    }
    .a11y-card-head {
      display: flex; justify-content: space-between; align-items: center;
      flex-wrap: wrap; gap: 0.5rem;
    }
    .a11y-metrics {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr));
      gap: 0.5rem; margin: 0.5rem 0;
    }
    .a11y-metric {
      background: var(--bg-secondary); border-radius: 0.4rem; padding: 0.5rem;
      display: grid; gap: 0.25rem;
    }
    .a11y-metric-value { font-size: 1.25rem; font-weight: 700; color: var(--text-primary); }
    .a11y-metric-label { font-size: 0.7rem; color: var(--text-muted); text-transform: uppercase; }
    .a11y-finding {
      background: var(--bg-secondary); border-left: 3px solid var(--border);
      border-radius: 0.25rem; padding: 0.5rem 0.75rem; margin-bottom: 0.5rem;
      font-size: 0.85rem;
    }
    .a11y-finding.critical { border-left-color: var(--fail); }
    .a11y-finding.serious { border-left-color: var(--blocked); }
    .a11y-finding.moderate { border-left-color: #f59e0b; }
    .a11y-finding.minor { border-left-color: var(--text-muted); }
    .a11y-finding-severity {
      font-size: 0.7rem; font-weight: 700; text-transform: uppercase; margin-bottom: 0.25rem;
    }
    .a11y-finding.critical .a11y-finding-severity { color: var(--fail); }
    .a11y-finding.serious .a11y-finding-severity { color: var(--blocked); }
    .a11y-finding.moderate .a11y-finding-severity { color: #f59e0b; }
    .a11y-finding.minor .a11y-finding-severity { color: var(--text-muted); }
    .a11y-rule-id { font-family: 'SF Mono', 'Consolas', monospace; font-size: 0.75rem; color: var(--text-muted); }
    .a11y-remediation { font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.25rem; }
    .a11y-manual { font-size: 0.8rem; color: var(--text-muted); font-style: italic; }
    .footer {
      text-align: center; padding: 1.5rem; color: var(--text-muted);
      font-size: 0.875rem; margin-top: 2rem;
    }

    /* Responsive */
    @media (max-width: 768px) {
      .container { padding: 1rem; }
      .header { flex-direction: column; align-items: flex-start; }
      .hero { padding: 1.5rem; }
      .hero-header { flex-direction: column; }
      .summary-grid { grid-template-columns: repeat(2, 1fr); }
      .metrics-row { gap: 1rem; }
      .title-cell { max-width: 150px; }
    }
    @media (max-width: 480px) {
      .summary-grid { grid-template-columns: 1fr; }
      .meta-row { flex-direction: column; gap: 0.5rem; }
    }

    /* Print */
    @media print {
      .theme-toggle, .tabs { display: none; }
      .header { position: static; }
      body { background: white; color: black; }
      [hidden] { display: block !important; }
    }

    /* Executive summary / conclusion (shared report hierarchy) */
    .exec-list { list-style: none; padding: 0; display: grid; gap: 0.5rem; }
    .exec-list li { font-size: 0.9rem; }
    .exec-k { color: var(--text-muted); font-weight: 700; }
    .conclusion-text { font-size: 0.92rem; color: var(--text-secondary); }
  </style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div class="brand">
        <span class="brand-icon">🧪</span>
        <span class="brand-text">AGENTE-QAA</span>
      </div>
      <button class="theme-toggle" onclick="toggleTheme()" aria-label="Cambiar tema claro/oscuro">
        <span id="theme-icon">🌙</span>
        <span id="theme-text">Modo oscuro</span>
      </button>
    </header>

    <div class="hero">
      <div class="hero-header">
        <div>
          <div class="suite-name">${escapeHtml(r.suite_id)}</div>
          <div class="run-ref">${escapeHtml(r.run_id)}</div>
        </div>
        <div class="status-badge ${escapeHtml(r.overall_status.toLowerCase())}">
          ${statusIcon(r.overall_status)} ${escapeHtml(r.overall_status)}
        </div>
      </div>
      <div class="meta-row">
        <div class="meta-item"><span class="meta-label">App:</span> ${escapeHtml(r.app)}</div>
        <div class="meta-item"><span class="meta-label">Plataforma:</span> ${escapeHtml(r.platform)}</div>
        ${browserMeta}
        <div class="meta-item"><span class="meta-label">Inicio:</span> ${formatDate(r.started_at)}</div>
        <div class="meta-item"><span class="meta-label">Duración:</span> ${formatDuration(r.duration_ms)}</div>
      </div>
    </div>

    <div class="tabs">
      <div class="tablist" role="tablist" aria-label="Secciones del reporte">
        <button class="tab" type="button" role="tab" id="tab-summary" aria-selected="true" aria-controls="panel-summary" tabindex="0">Resumen</button>
        <button class="tab" type="button" role="tab" id="tab-compare" aria-selected="false" aria-controls="panel-compare" tabindex="-1">Comparativa</button>
        <button class="tab" type="button" role="tab" id="tab-a11y" aria-selected="false" aria-controls="panel-a11y" tabindex="-1">Accesibilidad</button>
      </div>
    </div>

    <section id="panel-summary" role="tabpanel" aria-labelledby="tab-summary" tabindex="0">
      <section class="card-section">
        <h2><span class="section-icon">🗣️</span> Resumen ejecutivo</h2>
        <ul class="exec-list">
          <li><span class="exec-k">Qué se probó:</span> ${escapeHtml(r.app)} · ${escapeHtml(r.platform)} · suite ${escapeHtml(r.suite_id)} · ${s.selected} Test Case(s) seleccionado(s)${browserNames.length > 0 ? ` · navegadores: ${escapeHtml(browserNames.join(', '))}` : ''}.</li>
          <li><span class="exec-k">Qué funcionó:</span> ${s.passed} de ${s.selected} en PASS.</li>
          <li><span class="exec-k">Problemas encontrados:</span> ${escapeHtml([s.failed > 0 ? `${s.failed} FAIL` : '', s.errors > 0 ? `${s.errors} error(es)` : '', r.infrastructure_errors.length > 0 ? `${r.infrastructure_errors.length} error(es) de infraestructura` : ''].filter(Boolean).join(' · ') || 'sin FAIL ni errores')}.</li>
          <li><span class="exec-k">Sin verificar / bloqueado:</span> ${escapeHtml([s.blocked > 0 ? `${s.blocked} BLOCKED` : '', s.skipped > 0 ? `${s.skipped} omitido(s)` : '', r.preflight.result === 'BLOCKED' ? 'pre-flight BLOCKED' : ''].filter(Boolean).join(' · ') || 'nada pendiente')}.</li>
          <li><span class="exec-k">Reporte:</span> <span class="mono">report.html</span> (este archivo) y <span class="mono">report.json</span> en la carpeta de la corrida.</li>
        </ul>
      </section>

      <div class="summary-grid">
        <div class="summary-card total"><div class="value">${s.selected}</div><div class="label">Seleccionados</div></div>
        <div class="summary-card pass"><div class="value">${s.passed}</div><div class="label">PASS</div></div>
        <div class="summary-card fail"><div class="value">${s.failed}</div><div class="label">FAIL</div></div>
        <div class="summary-card error"><div class="value">${s.errors}</div><div class="label">Errores</div></div>
        <div class="summary-card blocked"><div class="value">${s.blocked}</div><div class="label">BLOCKED</div></div>
        <div class="summary-card skipped"><div class="value">${s.skipped}</div><div class="label">SKIPPED</div></div>
        <div class="summary-card total"><div class="value">${s.omitted}</div><div class="label">No ejecutados</div></div>
      </div>

      <section class="card-section">
        <h2><span class="section-icon">📋</span> Casos de prueba</h2>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>ID</th>${showBrowser ? '<th>Navegador</th>' : ''}<th>Título</th><th>Estado</th><th>Duración</th><th>Error</th><th>Motivo del bloqueo</th><th>Evidencia</th>
              </tr>
            </thead>
            <tbody>
              ${casesRows}
            </tbody>
          </table>
        </div>
      </section>

      ${preflightSection}
      ${autoHealingSection}
      ${infraErrorsSection}
      ${evidenceIndexSection}

      <section class="card-section">
        <h2><span class="section-icon">🏁</span> Conclusión</h2>
        <p class="conclusion-text">${escapeHtml(buildConclusion(r))}</p>
      </section>
    </section>

    <section id="panel-compare" role="tabpanel" aria-labelledby="tab-compare" tabindex="0" hidden>
      <div class="card-section">
        <h2><span class="section-icon">🆚</span> Comparativa de navegadores</h2>
        ${comparisonSection(r, outDir, repoRoot)}
      </div>
    </section>

    <section id="panel-a11y" role="tabpanel" aria-labelledby="tab-a11y" tabindex="0" hidden>
      <div class="card-section">
        <h2><span class="section-icon">♿</span> Accesibilidad (M-09)</h2>
        ${accessibilitySection(r, outDir, repoRoot)}
      </div>
    </section>

    <div class="footer">
      ID de reporte: <span class="mono">${escapeHtml(r.report_id)}</span> ·
      Generado: ${formatDate(r.generated_at)}
    </div>
  </div>

  <script>
    function toggleTheme() {
      const html = document.documentElement;
      const current = html.getAttribute('data-theme');
      const next = current === 'light' ? 'dark' : 'light';
      html.setAttribute('data-theme', next);
      const icon = document.getElementById('theme-icon');
      const text = document.getElementById('theme-text');
      if (next === 'light') {
        icon.textContent = '☀️';
        text.textContent = 'Modo claro';
      } else {
        icon.textContent = '🌙';
        text.textContent = 'Modo oscuro';
      }
    }
    // Set default theme
    if (!document.documentElement.getAttribute('data-theme')) {
      document.documentElement.setAttribute('data-theme', 'dark');
    }

    // M-07: accessible tabs (WAI-ARIA, roving tabindex, arrow/Home/End keys).
    (function initTabs() {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));
      if (tabs.length === 0) return;

      function panelFor(tab) {
        const id = tab.getAttribute('aria-controls');
        return id ? document.getElementById(id) : null;
      }

      function select(tab, focus) {
        for (const t of tabs) {
          const selected = t === tab;
          t.setAttribute('aria-selected', String(selected));
          t.setAttribute('tabindex', selected ? '0' : '-1');
          const panel = panelFor(t);
          if (panel) panel.hidden = !selected;
        }
        if (focus) tab.focus();
      }

      for (const tab of tabs) {
        tab.addEventListener('click', () => select(tab, false));
        tab.addEventListener('keydown', (event) => {
          const index = tabs.indexOf(tab);
          let target = null;
          if (event.key === 'ArrowRight') target = tabs[(index + 1) % tabs.length];
          else if (event.key === 'ArrowLeft') target = tabs[(index - 1 + tabs.length) % tabs.length];
          else if (event.key === 'Home') target = tabs[0];
          else if (event.key === 'End') target = tabs[tabs.length - 1];
          if (target) {
            event.preventDefault();
            select(target, true);
          }
        });
      }

      const initial = tabs.find((t) => t.getAttribute('aria-selected') === 'true') ?? tabs[0];
      select(initial, false);
      for (const panel of panels) {
        if (!tabs.some((t) => panelFor(t) === panel)) panel.hidden = true;
      }
    })();
  </script>
</body>
</html>`;
}

export function writeReportHtml(outDir: string, report: ExecutionReport, repoRoot: string): string {
  const file = join(outDir, 'report.html');
  writeFileSync(file, renderReportHtml(report, repoRoot, outDir), 'utf8');
  return file;
}

// --------------------------------------------------------------------------- //
// Convenience: generate both reports from input data
// --------------------------------------------------------------------------- //

export function generateReports(
  outDir: string,
  input: ReportInput,
  repoRoot: string,
): { json: string; html: string; report: ExecutionReport } {
  const report = buildReport(input);
  const jsonPath = writeReportJson(outDir, report);
  const htmlPath = writeReportHtml(outDir, report, repoRoot);
  return { json: jsonPath, html: htmlPath, report };
}
