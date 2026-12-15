/**
 * M-31 - E2E con servicios reales.
 *
 * 1) Ejecucion real por API: M-30 -> M-26 -> M-27 -> Runner M-03 -> Playwright
 *    con navegador real, persistencia y aislamiento entre proyectos.
 * 2) Servicios reales M-26/M-28/M-29/M-21 a traves de la API.
 *
 * No se inyecta executor en la ejecucion real. El manifiesto usa un puerto libre.
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { api, createM31Harness, REPO_ROOT, type M31Harness } from './m31-helpers.js';
import { makeGate, makePolicy } from './m30-helpers.js';
import { reservePort } from './port-lock.js';
import { PipelineStore } from '../pipeline/index.js';

const V1 = '/api/v1';
const tempDirs: string[] = [];
const releases: Array<() => void> = [];
let harness: M31Harness | undefined;

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test.afterEach(async () => {
  if (harness) await harness.cleanup();
  harness = undefined;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  while (releases.length > 0) releases.pop()!();
});

async function makeIsolatedManifest(testCaseIds: string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m31-manifest-'));
  tempDirs.push(dir);
  const sourcePath = join(REPO_ROOT, 'automation', 'manifests', 'SUITE-demo-qaa-web.json');
  const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as Record<string, unknown> & {
    requirements: { need: { target: Record<string, unknown> } };
    test_cases: Array<{ test_case_id: string }>;
  };
  const reservation = await reservePort();
  releases.push(reservation.release);
  const port = reservation.port;
  const url = `http://127.0.0.1:${port}/`;
  const manifest = {
    ...source,
    suite_id: 'SUITE-m31-e2e-real',
    description: 'M-31 E2E real por API; puerto libre; sin red externa',
    web_server: {
      command: `node automation/scripts/serve-demo.mjs ${port}`,
      url,
      timeout_ms: 15000,
    },
    requirements: {
      ...source.requirements,
      task: 'SUITE-m31-e2e-real',
      need: {
        ...source.requirements.need,
        target: { ...source.requirements.need.target, url },
      },
    },
    test_cases: source.test_cases.filter((tc) => testCaseIds.includes(tc.test_case_id)),
  };
  const manifestPath = join(dir, 'suite.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifestPath;
}

function readDiagnostic(data: Record<string, any>): Record<string, unknown> {
  const testData = Array.isArray(data.tests) ? data.tests[0] as Record<string, any> : {};
  const artifacts = (testData.runner_artifacts ?? {}) as Record<string, unknown>;
  const diagnostic: Record<string, unknown> = {
    status: data.status,
    result_status: data.result_status,
    error: data.error,
    summary: data.summary,
    test: {
      test_case_id: testData.test_case_id,
      status: testData.status,
      failure_classification: testData.failure_classification,
    },
    artifacts: {},
  };
  const artifactDiag: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(artifacts)) {
    if (typeof value !== 'string' || key === 'evidence_paths') continue;
    const absolute = resolve(REPO_ROOT, value);
    if (!existsSync(absolute)) { artifactDiag[key] = { path: value, exists: false }; continue; }
    if (key === 'report_json' || key === 'summary_json') {
      try {
        const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as Record<string, any>;
        artifactDiag[key] = {
          path: value,
          exists: true,
          overall_status: parsed.overall_status,
          summary: parsed.summary,
          infrastructure_errors: parsed.infrastructure_errors,
          cases: Array.isArray(parsed.cases) ? parsed.cases.map((c: Record<string, unknown>) => ({ id: c.test_case_id, status: c.status, error: c.error, block_reason: c.block_reason })) : undefined,
        };
      } catch { artifactDiag[key] = { path: value, exists: true, parse: 'ERROR' }; }
    } else if (key === 'execution_trace') {
      artifactDiag[key] = { path: value, exists: true, note: 'no se vuelca el trace completo' };
    } else {
      artifactDiag[key] = { path: value, exists: true };
    }
  }
  diagnostic.artifacts = artifactDiag;
  return diagnostic;
}

test('E2E real 1: API inicia ejecucion M-30 con runner M-03 y navegador real, persiste y aisla', async () => {
  const manifest = await makeIsolatedManifest(['TC-DEMO-WEB-1']);
  const policy = makePolicy({
    policy_id: 'POLICY-E2E-REAL',
    name: 'E2E real API',
    strategy: 'FULL_REGRESSION',
    trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
    selection: { mode: 'FULL', reason: 'E2E real por API' },
    quality_gate: makeGate({
      gate_id: 'QG-E2E-REAL',
      min_passed: 1,
      expected_tests: 1,
      require_runner_artifacts: true,
    }),
  });
  harness = await createM31Harness('e2e-real', {
    pipelineExecutor: null,
    pipelineProject: {
      suite_manifest: manifest,
      all_test_cases: ['TC-DEMO-WEB-1'],
      policies: [policy],
    },
  });

  const started = await api(harness, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: harness.tokens.tester,
    body: {
      idempotency_key: 'm31-e2e-real-1',
      policy_id: 'POLICY-E2E-REAL',
      event_type: 'REGRESSION_REQUEST',
      requested_actions: ['RUN_FULL'],
    },
  });
  expect(started.status).toBe(201);
  expect(started.json.data.status, JSON.stringify(readDiagnostic(started.json.data), null, 2)).toBe('COMPLETED');
  expect(started.json.data.result_status).toBe('PASS');
  expect(started.json.data.summary.executed).toBe(1);
  expect(started.json.data.trace_id).toBeTruthy();
  expect(started.json.data.mission_id).toBeTruthy();
  const executionId = started.json.data.execution_id as string;

  const evidence = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence`, {
    token: harness.tokens.tester,
  });
  expect(evidence.status).toBe(200);
  expect(evidence.json.data.length).toBeGreaterThan(0);
  expect(evidence.json.data.every((e: { exists: boolean }) => e.exists === true)).toBe(true);
  for (const item of evidence.json.data.slice(0, 10)) {
    expect(existsSync(resolve(REPO_ROOT, item.path)), `evidence exists: ${item.path}`).toBe(true);
  }

  const pipelineResult = await api(harness, 'GET', `${V1}/projects/PROJ-API/pipelines/${executionId}/result`, {
    token: harness.tokens.tester,
  });
  expect(pipelineResult.status).toBe(200);
  expect(pipelineResult.json.data.quality_gate.status).toBe('PASS');
  expect(pipelineResult.json.data.artifacts.some((a: { type: string; exists: boolean }) => a.type === 'runner_report_json' && a.exists)).toBe(true);
  expect(pipelineResult.json.data.artifacts.some((a: { type: string; exists: boolean }) => a.type === 'junit' && a.exists)).toBe(true);

  // Persistencia comprobada reabriendo el store desde disco.
  const reopened = new PipelineStore(join(harness.dir, 'pipeline'));
  expect(reopened.history('PROJ-API').total).toBe(1);
  expect(reopened.getResult('PROJ-API', executionId)?.status).toBe('PASS');

  // Aislamiento horizontal: otra key/proyecto no ve esta ejecucion.
  const otherList = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/executions`, { token: harness.tokens.other });
  expect(otherList.status).toBe(200);
  expect(otherList.json.data).toEqual([]);
  const cross = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}`, { token: harness.tokens.other });
  expect(cross.status).toBe(403);
});

test('E2E real 2: misiones, automatizaciones, metricas y trazabilidad por API sobre servicios reales', async () => {
  harness = await createM31Harness('e2e-services');
  const mission = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: harness.tokens.tester,
    body: { objective: 'E2E de servicios reales M-31', priority: 'MEDIUM' },
  });
  expect(mission.status).toBe(201);
  expect(mission.json.data.mission_id).toMatch(/^MIS-/);

  const project = harness.services.project('PROJ-API');
  const [opportunity] = project.automations.discover([{
    title: 'home renders the product catalog',
    description: 'Home',
    source_kind: 'MANUAL_TEST_CASE',
    test_case_id: 'TC-M31-E2E',
    expected_behavior: 'Home visible',
    platform: 'web',
  }]);
  const design = project.automations.design({
    opportunity_id: opportunity.opportunity_id,
    objective: 'home renders the product catalog',
    steps: [{ step_id: 'S1', order: 1, action: 'navigate', target: '/' }],
    expected_results: ['Home visible'],
    verifications: ['home'],
    required_evidence: ['screenshot'],
    acceptance_criteria: ['AC-E2E'],
    cleanup_strategy: ['none'],
    execution_conditions: ['demo up'],
  });
  project.automations.designer.approve(design.design_id, 'PROJ-API');
  const generated = await api(harness, 'POST', `${V1}/projects/PROJ-API/automations/generate`, {
    token: harness.tokens.tester,
    body: { design_id: design.design_id },
  });
  expect(generated.status).toBe(201);
  expect(generated.json.data.state).toBe('GENERATED');

  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'EXECUTION_FINISHED', source: 'e2e',
    severity: 'INFO', status: 'PASS', execution_id: 'EX-E2E',
    metadata: { duration_ms: 12, agent_id: 'agent-e2e' },
  } as never);
  const metrics = await api(harness, 'GET', `${V1}/projects/PROJ-API/metrics`, { token: harness.tokens.viewer });
  expect(metrics.status).toBe(200);
  expect(metrics.json.data.metrics.observability.executions).toBe(1);

  const at = new Date().toISOString();
  project.trace.addNode({ node_id: 'REQ-E2E', type: 'REQUIREMENT', project_id: 'PROJ-API', label: 'Req E2E', metadata: {}, created_at: at });
  project.trace.addNode({ node_id: 'TC-E2E', type: 'TEST_CASE', project_id: 'PROJ-API', label: 'TC E2E', metadata: {}, created_at: at });
  project.trace.link('REQ-E2E', 'TC-E2E', 'covered_by');
  const chain = await api(harness, 'GET', `${V1}/projects/PROJ-API/traceability/REQ-E2E`, { token: harness.tokens.viewer });
  expect(chain.status).toBe(200);
  expect(chain.json.data.forward.nodes.some((n: { node_id: string }) => n.node_id === 'TC-E2E')).toBe(true);

  const events = await api(harness, 'GET', `${V1}/projects/PROJ-API/events`, { token: harness.tokens.viewer });
  expect(events.status).toBe(200);
  expect(events.json.data.length).toBeGreaterThan(0);
});
