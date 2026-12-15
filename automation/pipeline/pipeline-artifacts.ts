/**
 * M-30 - Artefactos y reportes del pipeline.
 *
 * Reutiliza el modelo de reporte y el exportador JUnit de M-02/M-03. No crea un
 * segundo motor de resultados: transforma los resultados del runner en el
 * contrato `ExecutionReport` existente y agrega los artefactos del pipeline.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { generateReports, type ReportCase, type ReportSummary } from '../runner/report.js';
import { writeJUnitXml } from '../runner/junit.js';
import type {
  PipelineArtifact,
  PipelineExecution,
  PipelineResult,
  PipelineTestResult,
} from './pipeline-contracts.js';

export function portablePath(repoRoot: string, path: string): string {
  const absolute = isAbsolute(path) ? path : resolve(repoRoot, path);
  const rel = relative(repoRoot, absolute);
  return (rel.length > 0 ? rel : '.').split(sep).join('/');
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function fileArtifact(input: {
  artifact_id?: string;
  type: PipelineArtifact['type'];
  name: string;
  path: string;
  produced_by: PipelineArtifact['produced_by'];
  note?: string;
  repoRoot: string;
}): PipelineArtifact {
  const absolute = isAbsolute(input.path) ? input.path : resolve(input.repoRoot, input.path);
  const exists = existsSync(absolute);
  return {
    artifact_id: input.artifact_id ?? `ART-${createHash('sha256').update(`${input.type}:${absolute}`).digest('hex').slice(0, 16)}`,
    type: input.type,
    name: input.name,
    path: portablePath(input.repoRoot, absolute),
    exists,
    ...(exists ? { size_bytes: statSync(absolute).size, sha256: sha256File(absolute) } : {}),
    produced_by: input.produced_by,
    ...(input.note ? { note: input.note } : {}),
  };
}

export function writeJsonFile(path: string, value: unknown): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
  return path;
}

export function collectRunnerArtifacts(
  executions: PipelineTestResult[],
  repoRoot: string,
): PipelineArtifact[] {
  const artifacts: PipelineArtifact[] = [];
  const seen = new Set<string>();
  for (const test of executions) {
    const runner = test.runner_artifacts;
    if (!runner) continue;
    const candidates: Array<[PipelineArtifact['type'], string | undefined, string]> = [
      ['runner_report_json', runner.report_json, 'runner-report.json'],
      ['runner_report_html', runner.report_html, 'runner-report.html'],
      ['execution_trace', runner.execution_trace, 'execution-trace'],
      ['summary', runner.summary_json, 'summary.json'],
      ['preflight', runner.preflight_record, 'preflight'],
      ['results_raw', runner.results_raw, 'results-raw'],
      ['junit', runner.junit, 'junit.xml'],
    ];
    for (const [type, path, name] of candidates) {
      if (!path || seen.has(path)) continue;
      seen.add(path);
      artifacts.push(fileArtifact({ type, name: `${test.test_case_id}-${name}`, path, produced_by: 'runner', repoRoot }));
    }
    for (const evidencePath of runner.evidence_paths) {
      if (seen.has(evidencePath)) continue;
      seen.add(evidencePath);
      artifacts.push(fileArtifact({
        type: 'evidence',
        name: `${test.test_case_id}-evidence-${artifacts.length + 1}`,
        path: evidencePath,
        produced_by: 'runner',
        repoRoot,
      }));
    }
  }
  return artifacts;
}

function reportStatus(result: PipelineResult): 'PASS' | 'FAIL' | 'BLOCKED' | 'PARTIAL' {
  if (result.status === 'PASS') return 'PASS';
  if (result.status === 'FAIL') return 'FAIL';
  if (result.status === 'REQUIRES_APPROVAL') return 'PASS';
  if (result.status === 'CANCELLED') return 'BLOCKED';
  if (result.status === 'INCONCLUSIVE') return 'PARTIAL';
  return 'BLOCKED';
}

function reportCases(result: PipelineResult): ReportCase[] {
  return result.tests.map((test) => ({
    test_case_id: test.test_case_id,
    title: test.test_case_id,
    status: test.status === 'PASS' ? 'PASS' : test.status === 'FAIL' ? 'FAIL' : 'BLOCKED',
    duration_ms: test.duration_ms,
    spec: test.test_case_id,
    evidence: test.evidence,
    ...(test.error_message ? { error: test.error_message } : {}),
    ...(test.status !== 'PASS' && test.status !== 'FAIL'
      ? { block_reason: test.error_message ?? test.observed }
      : {}),
  }));
}

function reportSummary(result: PipelineResult): ReportSummary {
  return {
    selected: result.summary.selected,
    executed: result.summary.executed,
    passed: result.summary.passed,
    failed: result.summary.failed,
    errors: 0,
    blocked: result.summary.blocked + result.summary.errors + result.summary.inconclusive,
    skipped: result.summary.skipped,
    omitted: Math.max(0, result.summary.selected - result.summary.executed),
  };
}

export interface PipelineReportArtifacts {
  json: string;
  html: string;
  junit: string;
  artifacts: PipelineArtifact[];
}

export function writePipelineReports(input: {
  result: PipelineResult;
  execution: PipelineExecution;
  outDir: string;
  repoRoot: string;
  suiteId: string;
  app: string;
  platform: string;
}): PipelineReportArtifacts {
  mkdirSync(input.outDir, { recursive: true });
  const cases = reportCases(input.result);
  const summary = reportSummary(input.result);
  const infrastructureErrors = input.result.tests
    .filter((t) => t.status === 'ERROR')
    .map((t) => `${t.test_case_id}: ${t.error_message ?? t.observed}`)
    .concat(input.result.status === 'ERROR' && input.result.error ? [input.result.error.message] : []);
  const startedAt = input.execution.started_at;
  const endedAt = input.execution.ended_at ?? new Date().toISOString();
  const generated = generateReports(
    input.outDir,
    {
      run_id: input.execution.execution_id,
      suite_id: input.suiteId,
      app: input.app,
      platform: input.platform,
      started_at: startedAt,
      ended_at: endedAt,
      overall_status: reportStatus(input.result),
      summary,
      cases,
      preflight: {
        result: input.result.status === 'BLOCKED' ? 'BLOCKED' : 'READY',
        ...(input.result.status === 'BLOCKED' ? { blocked_reasons: [input.result.quality_gate.reason] } : {}),
      },
      infrastructure_errors: infrastructureErrors,
      evidence_index: input.result.tests.flatMap((test) => test.evidence.map((path) => ({
        path,
        test_case_id: test.test_case_id,
        type: 'evidence',
      }))),
    },
    input.repoRoot,
  );
  const junit = join(input.outDir, 'junit.xml');
  writeJUnitXml(junit, generated.report);
  return {
    json: generated.json,
    html: generated.html,
    junit,
    artifacts: [
      fileArtifact({ type: 'pipeline_report_json', name: 'pipeline-report.json', path: generated.json, produced_by: 'pipeline', repoRoot: input.repoRoot }),
      fileArtifact({ type: 'pipeline_report_html', name: 'pipeline-report.html', path: generated.html, produced_by: 'pipeline', repoRoot: input.repoRoot }),
      fileArtifact({ type: 'junit', name: 'junit.xml', path: junit, produced_by: 'pipeline', repoRoot: input.repoRoot }),
    ],
  };
}

export function publicationPayload(input: {
  result: PipelineResult;
  eventUrl?: string;
  artifactRoot?: string;
}): string {
  const { result } = input;
  const lines = [
    '## QA Pipeline (M-30)',
    '',
    `- Proyecto: ${result.project_id}`,
    `- Evento: ${result.event_type} (${result.event_id})`,
    `- Politica: ${result.policy_id}`,
    `- Estado: ${result.status}`,
    `- Quality gate: ${result.quality_gate.status}`,
    `- Tests: ${result.summary.executed} ejecutados / ${result.summary.passed} PASS / ${result.summary.failed} FAIL / ${result.summary.blocked} BLOCKED / ${result.summary.errors} ERROR / ${result.summary.inconclusive} INCONCLUSIVE`,
    '',
    '### Evidencia',
    ...result.evidence_paths.slice(0, 20).map((p) => `- \`${p}\``),
    '',
    `Resultado persistido: \`${result.execution_id}\``,
  ];
  if (input.eventUrl) lines.push('', `Contexto: ${input.eventUrl}`);
  if (input.artifactRoot) lines.push('', `Artefactos: \`${input.artifactRoot}\``);
  lines.push('', '_Publicacion pendiente de aprobacion; no se envio a ningun servicio externo._');
  return lines.join('\n');
}
