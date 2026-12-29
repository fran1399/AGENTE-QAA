// M-02 (adapter) — JUnit XML export.
//
// JUnit XML is an *output adapter* over the same ExecutionReport that feeds
// report.json/report.html: every element derives from that single model, so the
// three formats cannot disagree. The generator never re-runs tests, never
// invents a result and never classifies a FAIL as a product defect.
//
// Status mapping (documented in docs/architecture/RUNNER-M03.md §5.1):
//   PASS     -> <testcase> with no failure/error/skipped child
//   FAIL     -> <failure type="FAIL">    (real assertion failure, still
//                unclassified: a FAIL is not an APP_BUG)
//   BLOCKED  -> <skipped message="BLOCKED: ...">
//   SKIPPED  -> <skipped>
//   execution errors (infrastructure_errors / summary.errors) -> <error> on a
//                synthetic suite-level testcase, never on a product Test Case.
//
// The file is opt-in (`--junit [path]`) and is not part of the M-01 bundle:
// contract discovery only reads *.json, exactly like report.html.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ExecutionReport, ReportCase, ReportCaseVisual } from './report.js';

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

// Characters XML 1.0 cannot represent (C0 controls except TAB/LF/CR, plus the
// two non-characters). They are removed instead of emitted, because a single
// invalid code point would make the whole document unparsable.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

// Playwright embeds ANSI colour codes in assertion messages. They are not
// meaningful outside a terminal, so they are removed before export (the ESC
// byte itself is already stripped by INVALID_XML_CHARS, which would otherwise
// leave only the raw `[2m`/`[31m` fragments behind).
const ANSI_ESCAPE = /\u001B\[[0-9;]*[A-Za-z]/g;

function stripAnsi(value: string): string {
  return value.replace(ANSI_ESCAPE, '');
}

/** ANSI-free text without XML-invalid code points (safe to trim and compare). */
function sanitize(value: string): string {
  return stripAnsi(value).replace(INVALID_XML_CHARS, '');
}

/** Escapes a value for use in XML text or a quoted attribute. */
export function escapeXml(value: string): string {
  return value
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Formats a duration in milliseconds as JUnit `time` (seconds, 3 decimals). */
export function formatSeconds(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  return (safe / 1000).toFixed(3);
}

function firstLine(text: string, max = 500): string {
  const line = sanitize(text).split(/\r?\n/, 1)[0].trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function attr(name: string, value: string | undefined): string {
  return value === undefined ? '' : ` ${name}="${escapeXml(value)}"`;
}

function property(name: string, value: string): string {
  return `      <property name="${escapeXml(name)}" value="${escapeXml(value)}"/>`;
}

/** Suite-level execution errors, represented as synthetic (non-product) cases. */
interface SuiteErrorCase {
  name: string;
  classname: string;
  type: string;
  message: string;
}

function suiteErrorCases(report: ExecutionReport): SuiteErrorCase[] {
  const classname = `${report.suite_id}.suite-level`;
  const out: SuiteErrorCase[] = [];

  for (let i = 0; i < report.infrastructure_errors.length; i += 1) {
    out.push({
      name: `INFRASTRUCTURE-ERROR-${i + 1}`,
      classname,
      type: 'INFRASTRUCTURE',
      message: report.infrastructure_errors[i] || 'Infrastructure error (no message recorded)',
    });
  }

  // summary.errors counts data-verification errors. The execution report keeps
  // the count but not the verification ids, so one explicit synthetic case per
  // counted error keeps JUnit counters equal to the original summary.
  for (let i = 0; i < report.summary.errors; i += 1) {
    out.push({
      name: `DATA-VERIFICATION-ERROR-${i + 1}`,
      classname,
      type: 'DATA_VERIFICATION',
      message: `Data verification error ${i + 1} of ${report.summary.errors}; details in data_verification.json`,
    });
  }

  return out;
}

/**
 * Data-verification failures are counted in `summary.failed` but are not Test
 * Cases, so a plain case count would make the JUnit counters disagree with the
 * execution report. One synthetic failure entry per counted verification keeps
 * `failures` equal to `summary.failed` without inventing a product defect.
 */
function suiteFailureCases(report: ExecutionReport): SuiteErrorCase[] {
  const caseFailures = report.cases.filter((c) => c.status === 'FAIL').length;
  const verificationFailures = Math.max(0, report.summary.failed - caseFailures);
  const out: SuiteErrorCase[] = [];
  for (let i = 0; i < verificationFailures; i += 1) {
    out.push({
      name: `DATA-VERIFICATION-FAIL-${i + 1}`,
      classname: `${report.suite_id}.suite-level`,
      type: 'DATA_VERIFICATION',
      message: `Data verification failure ${i + 1} of ${verificationFailures}; details in data_verification.json`,
    });
  }
  return out;
}

function autoHealingLine(c: ReportCase): string {
  if (!c.auto_healing) return '';
  try {
    return `auto_healing: ${JSON.stringify(c.auto_healing)}`;
  } catch {
    return '';
  }
}

/** Evidence and auto-healing context, emitted only when the model carries it. */
function systemOut(c: ReportCase): string {
  const parts: string[] = [];
  if (c.browser) parts.push(`browser: ${c.browser}`);
  if (c.visual?.comparison) {
    const v = c.visual.comparison;
    parts.push(`visual_comparison.status: ${v.status}`);
    parts.push(`visual_comparison.threshold: ${v.threshold}%`);
    if (v.metrics) {
      parts.push(`visual_comparison.diff_percentage: ${v.metrics.diff_percentage.toFixed(2)}%`);
      parts.push(`visual_comparison.different_pixels: ${v.metrics.different_pixels}/${v.metrics.total_pixels}`);
    }
    if (v.error) parts.push(`visual_comparison.error: ${v.error}`);
    if (v.diff_path) parts.push(`visual_comparison.diff: ${v.diff_path}`);
    if (!c.visual.baseline_exists) parts.push(`visual_comparison.baseline: NO_BASELINE`);
    else if (!c.visual.baseline_approved) parts.push(`visual_comparison.baseline: NOT_APPROVED`);
  }
  if (c.evidence.length > 0) {
    parts.push(`evidence:\n${c.evidence.map((e) => `- ${e}`).join('\n')}`);
  }
  const heal = autoHealingLine(c);
  if (heal) parts.push(heal);
  return parts.join('\n');
}

function failureBody(c: ReportCase): string {
  const details: string[] = [];
  if (c.error) details.push(sanitize(c.error).trim());
  if (c.block_reason) details.push(`block_reason: ${sanitize(c.block_reason)}`);
  return details.join('\n\n') || c.title;
}

function renderCase(report: ExecutionReport, c: ReportCase): string {
  const name = `${c.test_case_id} ${c.title}`.trim();
  // M-07: in a consolidated matrix report the browser is part of the classname
  // so a consumer can tell apart the same Test Case executed in each engine.
  // Legacy reports (no browser) keep the original classname unchanged.
  const classname = c.browser ? `${report.suite_id}.${c.browser}` : report.suite_id;
  const lines = [
    `    <testcase classname="${escapeXml(classname)}" name="${escapeXml(name)}"${attr('file', c.spec || undefined)} time="${formatSeconds(c.duration_ms)}">`,
  ];

  if (c.status === 'FAIL') {
    const message = firstLine(c.error ?? c.title) || 'FAIL';
    lines.push(`      <failure type="FAIL" message="${escapeXml(message)}">${escapeXml(failureBody(c))}</failure>`);
  } else if (c.status === 'BLOCKED') {
    const reason = stripAnsi(c.block_reason ?? 'blocked by pre-flight');
    lines.push(`      <skipped message="${escapeXml(`BLOCKED: ${reason}`)}"/>`);
  } else if (c.status === 'SKIPPED') {
    const message = firstLine(c.error ?? 'SKIPPED') || 'SKIPPED';
    lines.push(`      <skipped message="${escapeXml(message)}"/>`);
  }

  const extra = systemOut(c);
  if (extra) lines.push(`      <system-out>${escapeXml(extra)}</system-out>`);

  lines.push('    </testcase>');
  return lines.join('\n');
}

function renderErrorCase(e: SuiteErrorCase): string {
  return `    <testcase classname="${escapeXml(e.classname)}" name="${escapeXml(e.name)}" time="0.000">
      <error type="${escapeXml(e.type)}" message="${escapeXml(firstLine(e.message))}">${escapeXml(e.message)}</error>
    </testcase>`;
}

function renderFailureCase(e: SuiteErrorCase): string {
  return `    <testcase classname="${escapeXml(e.classname)}" name="${escapeXml(e.name)}" time="0.000">
      <failure type="${escapeXml(e.type)}" message="${escapeXml(firstLine(e.message))}">${escapeXml(e.message)}</failure>
    </testcase>`;
}

function suiteProperties(report: ExecutionReport): string[] {
  const props: string[] = [
    property('run_id', report.run_id),
    property('report_id', report.report_id),
    property('suite_id', report.suite_id),
    property('app', report.app),
    property('platform', report.platform),
    property('overall_status', report.overall_status),
    property('preflight', report.preflight.result),
  ];
  if (report.auto_healing) {
    props.push(
      property('auto_healing.mode', report.auto_healing.mode),
      property('auto_healing.attempts', String(report.auto_healing.attempts)),
      property('auto_healing.recoveries_used', String(report.auto_healing.recoveries_used)),
      property('auto_healing.reused', String(report.auto_healing.reused)),
      property('auto_healing.duplicate_prevented', String(report.auto_healing.duplicate_prevented)),
      property('auto_healing.ai_calls', String(report.auto_healing.ai_calls)),
    );
  }
  if (report.preflight.blocked_reasons && report.preflight.blocked_reasons.length > 0) {
    props.push(property('preflight.blocked_reasons', report.preflight.blocked_reasons.join(' | ')));
  }
  const caseFailures = report.cases.filter((c) => c.status === 'FAIL').length;
  if (report.summary.failed > caseFailures) {
    props.push(property('data_verification.failures', String(report.summary.failed - caseFailures)));
  }
  // M-07: browser identity of a single-browser report and the consolidated
  // matrix statuses. Additive: legacy reports keep their original properties.
  if (report.browser) props.push(property('browser', report.browser));
  if (report.browser_runs && report.browser_runs.length > 0) {
    props.push(property('browsers', report.browser_runs.map((run) => run.browser).join(',')));
    for (const run of report.browser_runs) {
      props.push(property(`browser.${run.browser}.engine`, run.engine));
      props.push(property(`browser.${run.browser}.status`, run.status));
      props.push(property(`browser.${run.browser}.run_id`, run.run_id));
    }
  }
  // M-08: visual comparison summary as suite properties.
  if (report.visual_comparisons && report.visual_comparisons.length > 0) {
    const matchCount = report.visual_comparisons.filter((c) => c.comparison?.status === 'MATCH').length;
    const diffCount = report.visual_comparisons.filter((c) => c.comparison?.status === 'DIFF').length;
    const noBaselineCount = report.visual_comparisons.filter((c) => c.comparison?.status === 'NO_BASELINE').length;
    const errorCount = report.visual_comparisons.filter((c) => c.comparison?.status === 'INVALID_IMAGE' || c.comparison?.status === 'DIMENSION_MISMATCH').length;
    props.push(property('visual_comparisons.total', String(report.visual_comparisons.length)));
    props.push(property('visual_comparisons.match', String(matchCount)));
    props.push(property('visual_comparisons.diff', String(diffCount)));
    props.push(property('visual_comparisons.no_baseline', String(noBaselineCount)));
    props.push(property('visual_comparisons.error', String(errorCount)));
  }
  // M-09: accessibility summary as suite properties.
  if (report.a11y_scans && report.a11y_scans.length > 0) {
    const passCount = report.a11y_scans.filter((s) => s.scan?.status === 'PASS').length;
    const failCount = report.a11y_scans.filter((s) => s.scan?.status === 'FAIL').length;
    const totalFindings = report.a11y_scans.reduce((n, s) => n + (s.scan?.total_findings ?? 0), 0);
    props.push(property('a11y_scans.total', String(report.a11y_scans.length)));
    props.push(property('a11y_scans.pass', String(passCount)));
    props.push(property('a11y_scans.fail', String(failCount)));
    props.push(property('a11y_scans.findings', String(totalFindings)));
  }
  return props;
}

/**
 * Renders a JUnit XML document from an ExecutionReport. Pure: no IO, no clock,
 * no environment. Counters are derived from the same data the report exposes.
 */
export function renderJUnitXml(report: ExecutionReport): string {
  const errorCases = suiteErrorCases(report);
  const failureCases = suiteFailureCases(report);
  const failures = report.cases.filter((c) => c.status === 'FAIL').length + failureCases.length;
  const skipped = report.cases.filter((c) => c.status === 'BLOCKED' || c.status === 'SKIPPED').length;
  const tests = report.cases.length + errorCases.length + failureCases.length;
  const time = formatSeconds(report.duration_ms);

  const lines: string[] = [
    XML_DECLARATION,
    `<testsuites name="${escapeXml(report.suite_id)}" tests="${tests}" failures="${failures}" errors="${errorCases.length}" skipped="${skipped}" time="${time}">`,
    `  <testsuite name="${escapeXml(report.suite_id)}" tests="${tests}" failures="${failures}" errors="${errorCases.length}" skipped="${skipped}" time="${time}" timestamp="${escapeXml(report.started_at)}">`,
    '    <properties>',
    ...suiteProperties(report),
    '    </properties>',
  ];

  for (const c of report.cases) lines.push(renderCase(report, c));
  for (const f of failureCases) lines.push(renderFailureCase(f));
  for (const e of errorCases) lines.push(renderErrorCase(e));

  lines.push('  </testsuite>', '</testsuites>', '');
  return lines.join('\n');
}

/** Writes the JUnit XML document, creating parent directories when needed. */
export function writeJUnitXml(file: string, report: ExecutionReport): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, renderJUnitXml(report), 'utf8');
  return file;
}
