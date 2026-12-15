/**
 * M-31 - Pruebas de la API central.
 *
 * Servidor HTTP real + servicios reales sobre stores temporales aislados. El
 * E2E con runner real vive en `m31-e2e-real.spec.ts`.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  api,
  createM31Harness,
  readSse,
  REPO_ROOT,
  type M31Harness,
} from './m31-helpers.js';

const V1 = '/api/v1';

let h: M31Harness;

test.describe.configure({ mode: 'serial' });

test.beforeEach(async () => {
  h = await createM31Harness('base');
});

test.afterEach(async () => {
  if (h) await h.cleanup();
});

test('1. inicio del servidor y health sin autenticacion', async () => {
  const res = await api(h, 'GET', `${V1}/health`);
  expect(res.status).toBe(200);
  expect(res.json.api_version).toBe('v1');
  expect(res.json.data.status).toBe('ok');
  expect(res.json.request_id).toBeTruthy();
});

test('2. ruta valida de proyectos con autenticacion', async () => {
  const res = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  expect(res.json.data).toHaveLength(2);
  expect(res.json.meta.pagination.total).toBe(2);
});

test('3. ruta inexistente devuelve 404 normalizado', async () => {
  const res = await api(h, 'GET', `${V1}/no-existe`, { token: h.tokens.admin });
  expect(res.status).toBe(404);
  expect(res.json.error.code).toBe('NOT_FOUND');
  expect(res.json.request_id).toBeTruthy();
});

test('4. metodo no permitido devuelve 405', async () => {
  const res = await api(h, 'POST', `${V1}/health`, { token: h.tokens.admin, body: {} });
  expect(res.status).toBe(405);
  expect(res.json.error.message).toContain('no permitido');
});

test('5. validacion de entrada: mision sin objective', async () => {
  const res = await api(h, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: h.tokens.tester,
    body: {},
  });
  expect(res.status).toBe(400);
  expect(res.json.error.code).toBe('VALIDATION_ERROR');
  expect(res.json.error.details.field).toBe('objective');
});

test('6. respuesta normalizada con envoltura versionada', async () => {
  const res = await api(h, 'GET', `${V1}/projects/PROJ-API`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  expect(Object.keys(res.json).sort()).toEqual(['api_version', 'data', 'request_id']);
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.json.data.project.project_id).toBe('PROJ-API');
});

test('7. manejo de errores: mision inexistente', async () => {
  const res = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/NO-EXISTE`, { token: h.tokens.admin });
  expect(res.status).toBe(404);
  expect(res.json.error.code).toBe('NOT_FOUND');
  expect(res.json.error.message).not.toContain('at ');
});

test('8. autenticacion: falta token', async () => {
  const res = await api(h, 'GET', `${V1}/projects`);
  expect(res.status).toBe(401);
  expect(res.json.error.code).toBe('UNAUTHENTICATED');
  expect(res.headers.get('www-authenticate')).toBe('Bearer');
});

test('9. autenticacion: token invalido', async () => {
  const res = await api(h, 'GET', `${V1}/projects`, { token: 'token-invalido' });
  expect(res.status).toBe(401);
  expect(res.json.error.code).toBe('UNAUTHENTICATED');
});

test('10. autorizacion: viewer no puede iniciar ejecuciones', async () => {
  const res = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.viewer,
    body: { policy_id: 'POLICY-FULL', requested_actions: ['RUN_FULL'] },
  });
  expect(res.status).toBe(403);
  expect(res.json.error.code).toBe('FORBIDDEN');
});

test('11. aislamiento de proyectos: una key no accede a otro proyecto', async () => {
  const denied = await api(h, 'GET', `${V1}/projects/PROJ-API`, { token: h.tokens.other });
  expect(denied.status).toBe(403);
  const allowed = await api(h, 'GET', `${V1}/projects/PROJ-OTHER`, { token: h.tokens.other });
  expect(allowed.status).toBe(200);
  const list = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.other });
  expect(list.json.data.map((p: { project_id: string }) => p.project_id)).toEqual(['PROJ-OTHER']);
});

test('12. sin proyectos autorizados no se filtra ninguno', async () => {
  const list = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.noProjects });
  expect(list.status).toBe(200);
  expect(list.json.data).toEqual([]);
  const denied = await api(h, 'GET', `${V1}/projects/PROJ-API`, { token: h.tokens.noProjects });
  expect(denied.status).toBe(403);
});

test('13. gestion de proyectos: detalle, estado y salud', async () => {
  const detail = await api(h, 'GET', `${V1}/projects/PROJ-API`, { token: h.tokens.lead });
  expect(detail.status).toBe(200);
  expect(detail.json.data.project.name).toBe('Proyecto API M-31');
  const status = await api(h, 'GET', `${V1}/projects/PROJ-API/status`, { token: h.tokens.lead });
  expect(status.status).toBe(200);
  expect(status.json.data.pipeline_configured).toBe(true);
  const health = await api(h, 'GET', `${V1}/projects/PROJ-API/health`, { token: h.tokens.lead });
  expect(health.status).toBe(200);
  expect(Array.isArray(health.json.data.checks)).toBe(true);
  expect(health.json.data.source).toBe('M-29 HealthMonitor');
});

test('14. proyecto inexistente devuelve 404', async () => {
  const res = await api(h, 'GET', `${V1}/projects/PROJ-NO-EXISTE`, { token: h.tokens.admin });
  expect(res.status).toBe(404);
  expect(res.json.error.code).toBe('NOT_FOUND');
});

test('15. misiones: crear y consultar mision, tareas, agentes y resultado', async () => {
  const created = await api(h, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: h.tokens.tester,
    body: { objective: 'Validar el flujo de mision por API', priority: 'HIGH' },
  });
  expect(created.status).toBe(201);
  const missionId = created.json.data.mission_id as string;
  expect(missionId).toMatch(/^MIS-/);
  expect(created.json.data.progress.total).toBeGreaterThan(0);

  const got = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}`, { token: h.tokens.tester });
  expect(got.status).toBe(200);
  expect(got.json.data.mission_id).toBe(missionId);
  const tasks = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/tasks`, { token: h.tokens.tester });
  expect(tasks.json.data.length).toBeGreaterThan(0);
  const agents = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/agents`, { token: h.tokens.tester });
  expect(Array.isArray(agents.json.data)).toBe(true);
  const result = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/result`, { token: h.tokens.tester });
  expect(result.status).toBe(200);
  expect(result.json.data.status).toBe('PENDING');
  expect(result.json.data.note).toContain('No se infiere APP_BUG');
});

test('16. misiones: cancelacion controlada', async () => {
  const created = await api(h, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: h.tokens.tester,
    body: { objective: 'Mision a cancelar por API' },
  });
  const missionId = created.json.data.mission_id as string;
  const cancelled = await api(h, 'POST', `${V1}/projects/PROJ-API/missions/${missionId}/cancel`, {
    token: h.tokens.lead,
    body: { reason: 'Cancelacion solicitada en prueba' },
  });
  expect(cancelled.status).toBe(200);
  expect(cancelled.json.data.cancelled).toBe(true);
  const got = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}`, { token: h.tokens.lead });
  expect(got.json.data.status).toBe('CANCELLED');
});

test('17. ejecuciones: inicio real via M-30, consulta, casos, evidencia, reportes e idempotencia', async () => {
  const started = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.tester,
    body: {
      idempotency_key: 'm31-exec-1',
      policy_id: 'POLICY-FULL',
      event_type: 'REGRESSION_REQUEST',
      requested_actions: ['RUN_FULL'],
    },
  });
  expect(started.status).toBe(201);
  const executionId = started.json.data.execution_id as string;
  expect(executionId).toMatch(/^PEX-/);
  expect(started.json.data.status).toBe('COMPLETED');
  expect(started.json.data.result_status).toBe('PASS');
  expect(started.json.data.suite_id).toBe('SUITE-demo-qaa-web');
  expect(started.json.data.summary.executed).toBe(3);

  const got = await api(h, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}`, { token: h.tokens.tester });
  expect(got.status).toBe(200);
  const cases = await api(h, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/cases`, { token: h.tokens.tester });
  expect(cases.json.data).toHaveLength(3);
  const evidence = await api(h, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence`, { token: h.tokens.tester });
  expect(evidence.json.data.length).toBeGreaterThan(0);
  expect(evidence.json.data.every((e: { exists: boolean }) => e.exists === true)).toBe(true);
  const readable = evidence.json.data.find((e: { type: string; exists: boolean }) => e.exists && e.type !== 'EVIDENCE_PATH');
  expect(readable).toBeTruthy();
  const content = await api(h, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence/${readable.evidence_id}/content`, { token: h.tokens.tester });
  expect(content.status, JSON.stringify({ readable, body: content.json })).toBe(200);
  expect(content.json.data.artifact_id).toBe(readable.evidence_id);
  expect(typeof content.json.data.content).toBe('string');
  expect(content.json.data.truncated).toBe(false);
  const reports = await api(h, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/reports`, { token: h.tokens.tester });
  expect(reports.json.data.quality_gate.status).toBe('PASS');
  const list = await api(h, 'GET', `${V1}/projects/PROJ-API/executions`, { token: h.tokens.tester });
  expect(list.json.data.length).toBe(1);

  const replay = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.tester,
    body: {
      idempotency_key: 'm31-exec-1',
      policy_id: 'POLICY-FULL',
      event_type: 'REGRESSION_REQUEST',
      requested_actions: ['RUN_FULL'],
    },
  });
  expect(replay.status).toBe(201);
  expect(replay.json.data.execution_id).toBe(executionId);
  expect(h.pipeline.store.listExecutions('PROJ-API')).toHaveLength(1);

  const retry = await api(h, 'POST', `${V1}/projects/PROJ-API/executions/${executionId}/retry`, { token: h.tokens.tester, body: {} });
  expect(retry.status).toBe(200);
  expect(retry.json.data.executed).toBe(false);
  expect(retry.json.data.execution_id).toBe(executionId);
  expect(retry.json.data.recommendation).toContain('Reintento no permitido');
});

test('18. ejecuciones: cancelar una ejecucion finalizada devuelve 409', async () => {
  const started = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.tester,
    body: { policy_id: 'POLICY-SMOKE', event_type: 'SMOKE_REQUEST', requested_actions: ['RUN_SMOKE'] },
  });
  const executionId = started.json.data.execution_id as string;
  const cancel = await api(h, 'POST', `${V1}/projects/PROJ-API/executions/${executionId}/cancel`, {
    token: h.tokens.lead,
    body: { reason: 'ya finalizo' },
  });
  expect(cancel.status).toBe(409);
  expect(cancel.json.error.code).toBe('CONFLICT');
});

test('19. automatizaciones: generar, listar, versionar, validar y READY con aprobador', async () => {
  const project = h.services.project('PROJ-API');
  const [opportunity] = project.automations.discover([{
    title: 'home renders the product catalog',
    description: 'Home visible',
    source_kind: 'MANUAL_TEST_CASE',
    test_case_id: 'TC-M31-API',
    expected_behavior: 'Home visible',
    platform: 'web',
  }]);
  const design = project.automations.design({
    opportunity_id: opportunity.opportunity_id,
    objective: 'home renders the product catalog',
    steps: [
      { step_id: 'S1', order: 1, action: 'navigate', target: '/' },
      { step_id: 'S2', order: 2, action: 'assert_visible', target: 'h1', assertion: 'heading visible' },
    ],
    expected_results: ['Home visible'],
    verifications: ['heading visible'],
    required_evidence: ['screenshot', 'trace'],
    acceptance_criteria: ['AC-1'],
    cleanup_strategy: ['none'],
    execution_conditions: ['demo up'],
  });
  project.automations.designer.approve(design.design_id, 'PROJ-API');

  const generated = await api(h, 'POST', `${V1}/projects/PROJ-API/automations/generate`, {
    token: h.tokens.tester,
    body: { design_id: design.design_id, target_url: 'http://127.0.0.1:4173/' },
  });
  expect(generated.status).toBe(201);
  const automationId = generated.json.data.automation_id as string;
  expect(generated.json.data.state).toBe('GENERATED');

  const list = await api(h, 'GET', `${V1}/projects/PROJ-API/automations`, { token: h.tokens.viewer });
  expect(list.json.data.some((a: { automation_id: string }) => a.automation_id === automationId)).toBe(true);
  const detail = await api(h, 'GET', `${V1}/projects/PROJ-API/automations/${automationId}`, { token: h.tokens.viewer });
  expect(detail.json.data.versions.length).toBeGreaterThanOrEqual(1);
  const versions = await api(h, 'GET', `${V1}/projects/PROJ-API/automations/${automationId}/versions`, { token: h.tokens.viewer });
  expect(versions.json.data.length).toBeGreaterThanOrEqual(1);

  const validated = await api(h, 'POST', `${V1}/projects/PROJ-API/automations/${automationId}/validate`, {
    token: h.tokens.tester,
    body: {},
  });
  expect(validated.status).toBe(200);
  expect(validated.json.data.state).toBe('VALIDATED');
  const validations = await api(h, 'GET', `${V1}/projects/PROJ-API/automations/${automationId}/validations`, { token: h.tokens.viewer });
  expect(validations.json.data.length).toBeGreaterThanOrEqual(1);

  const viewerReady = await api(h, 'POST', `${V1}/projects/PROJ-API/automations/${automationId}/ready`, {
    token: h.tokens.viewer,
    body: {},
  });
  expect(viewerReady.status).toBe(403);

  const ready = await api(h, 'POST', `${V1}/projects/PROJ-API/automations/${automationId}/ready`, {
    token: h.tokens.lead,
    body: {},
  });
  expect(ready.status).toBe(200);
  expect(ready.json.data.state).toBe('READY');
  expect(ready.json.data.versions.some((v: { state: string }) => v.state === 'READY')).toBe(true);
});

test('20. metricas: proyecto, agente, automatizacion, suite, tendencias y alertas', async () => {
  const project = h.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'EXECUTION_FINISHED', source: 'test',
    severity: 'INFO', status: 'PASS', execution_id: 'EX-1',
    metadata: { duration_ms: 10, agent_id: 'agent-1', automation_id: 'AUTO-1' },
  } as never);
  project.memory.record({
    project_id: 'PROJ-API', session_id: 'session-1', type: 'RESULT',
    content: { test_case_id: 'TC-1', status: 'PASS', suite_id: 'SUITE-X', duration_ms: 10 },
    evidence_ids: [], source: 'test', tags: ['m31-test'],
  });

  const projectMetrics = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics`, { token: h.tokens.viewer });
  expect(projectMetrics.status).toBe(200);
  expect(projectMetrics.json.data.source).toContain('M-23');
  expect(projectMetrics.json.data.source).toContain('M-29');
  expect(projectMetrics.json.data.metrics.observability.executions).toBe(1);

  const agent = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics/agents/agent-1`, { token: h.tokens.viewer });
  expect(agent.json.data.scope).toBe('AGENT');
  const automation = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics/automations/AUTO-1`, { token: h.tokens.viewer });
  expect(automation.json.data.scope).toBe('AUTOMATION');
  const suite = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics/suites/SUITE-X`, { token: h.tokens.viewer });
  expect(suite.json.data.data_sufficiency).toBe('SUFFICIENT');
  expect(suite.json.data.metrics.total).toBe(1);
  const missingSuite = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics/suites/SUITE-NO-DATA`, { token: h.tokens.viewer });
  expect(missingSuite.json.data.data_sufficiency).toBe('INSUFFICIENT');

  const trends = await api(h, 'GET', `${V1}/projects/PROJ-API/metrics/trends`, { token: h.tokens.viewer });
  expect(trends.status).toBe(200);
  const alerts = await api(h, 'GET', `${V1}/projects/PROJ-API/alerts`, { token: h.tokens.viewer });
  expect(alerts.status).toBe(200);
  expect(Array.isArray(alerts.json.data.alerts)).toBe(true);
});

test('21. eventos: paginacion y filtros sobre M-29', async () => {
  const project = h.services.project('PROJ-API');
  for (let i = 0; i < 3; i += 1) {
    project.observability.emit({
      project_id: 'PROJ-API', event_type: i === 2 ? 'CASE_FAIL' : 'CASE_PASS',
      source: 'test', severity: i === 2 ? 'MEDIUM' : 'INFO', status: i === 2 ? 'FAIL' : 'PASS',
      metadata: { index: i },
    } as never);
  }
  const paged = await api(h, 'GET', `${V1}/projects/PROJ-API/events?limit=1&offset=1`, { token: h.tokens.viewer });
  expect(paged.status).toBe(200);
  expect(paged.json.data).toHaveLength(1);
  expect(paged.json.meta.pagination.total).toBe(3);
  expect(paged.json.meta.pagination.has_more).toBe(true);
  const filtered = await api(h, 'GET', `${V1}/projects/PROJ-API/events?event_type=CASE_PASS`, { token: h.tokens.viewer });
  expect(filtered.json.data.every((e: { event_type: string }) => e.event_type === 'CASE_PASS')).toBe(true);
});

test('22. SSE: stream de eventos M-29 sin duplicar el event system', async () => {
  const project = h.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'MISSION_STARTED', source: 'test',
    severity: 'INFO', status: 'RUNNING', mission_id: 'MIS-SSE-1',
  } as never);
  const stream = await readSse(h, `${V1}/projects/PROJ-API/events/stream`, h.tokens.viewer);
  expect(stream).toContain('event: qa-event');
  expect(stream).toContain('MISSION_STARTED');
  expect(stream).toContain('MIS-SSE-1');
});

test('23. trazabilidad y evidencias: cadena, requisito y aislamiento', async () => {
  const project = h.services.project('PROJ-API');
  const at = new Date().toISOString();
  project.trace.addNode({ node_id: 'REQ-1', type: 'REQUIREMENT', project_id: 'PROJ-API', label: 'Requisito 1', metadata: {}, created_at: at });
  project.trace.addNode({ node_id: 'TC-1', type: 'TEST_CASE', project_id: 'PROJ-API', label: 'Caso 1', metadata: {}, created_at: at });
  project.trace.addNode({ node_id: 'EV-1', type: 'EVIDENCE', project_id: 'PROJ-API', label: 'evidencia.json', metadata: { path: 'qa/evidence/evidencia.json', exists: true, test_case_id: 'TC-1' }, created_at: at });
  project.trace.addNode({ node_id: 'RES-1', type: 'RESULT', project_id: 'PROJ-API', label: 'PASS', metadata: {}, created_at: at });
  project.trace.link('REQ-1', 'TC-1', 'covered_by');
  project.trace.link('TC-1', 'EV-1', 'evidenced_by');
  project.trace.link('EV-1', 'RES-1', 'resulted_in');
  const other = h.services.project('PROJ-OTHER');
  other.trace.addNode({ node_id: 'OTHER-SECRET', type: 'REQUIREMENT', project_id: 'PROJ-OTHER', label: 'Otro proyecto', metadata: {}, created_at: at });

  const nodes = await api(h, 'GET', `${V1}/projects/PROJ-API/traceability`, { token: h.tokens.viewer });
  expect(nodes.json.data.some((n: { node_id: string }) => n.node_id === 'REQ-1')).toBe(true);
  expect(nodes.json.data.some((n: { node_id: string }) => n.node_id === 'OTHER-SECRET')).toBe(false);
  const chain = await api(h, 'GET', `${V1}/projects/PROJ-API/traceability/REQ-1`, { token: h.tokens.viewer });
  expect(chain.status).toBe(200);
  expect(chain.json.data.forward.nodes.some((n: { node_id: string }) => n.node_id === 'RES-1')).toBe(true);
  const tests = await api(h, 'GET', `${V1}/projects/PROJ-API/traceability/requirements/REQ-1/tests`, { token: h.tokens.viewer });
  expect(tests.status).toBe(200);
  const cross = await api(h, 'GET', `${V1}/projects/PROJ-API/traceability/OTHER-SECRET`, { token: h.tokens.viewer });
  expect(cross.status).toBe(404);
  const evidences = await api(h, 'GET', `${V1}/projects/PROJ-API/evidences`, { token: h.tokens.viewer });
  expect(evidences.json.data.some((e: { evidence_id: string }) => e.evidence_id === 'EV-1')).toBe(true);
});

test('24. integraciones: estados M-25 sin credenciales', async () => {
  const res = await api(h, 'GET', `${V1}/projects/PROJ-API/integrations`, { token: h.tokens.viewer });
  expect(res.status).toBe(200);
  expect(res.json.data).toHaveLength(5);
  const jira = res.json.data.find((i: { adapter_id: string }) => i.adapter_id === 'jira-xray');
  expect(jira).toBeTruthy();
  expect(jira.note).toContain('no equivale a integracion remota verificada');
  expect(res.text).not.toContain('m31-github-secret');
  expect(res.text).not.toContain('m31-gitlab-token');
  const one = await api(h, 'GET', `${V1}/projects/PROJ-API/integrations/jira-xray`, { token: h.tokens.viewer });
  expect(one.status).toBe(200);
  expect(one.json.data.adapter_id).toBe('jira-xray');
});

test('25. aprobaciones: listar y resolver aprobacion de pipeline', async () => {
  const started = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.tester,
    body: {
      policy_id: 'POLICY-APPROVAL',
      event_type: 'REGRESSION_REQUEST',
      requested_actions: ['RUN_REGRESSION'],
    },
  });
  expect(started.status).toBe(201);
  const executionId = started.json.data.execution_id as string;
  const list = await api(h, 'GET', `${V1}/projects/PROJ-API/approvals`, { token: h.tokens.reviewer });
  expect(list.status).toBe(200);
  const approval = list.json.data.find((a: { execution_id?: string; status: string }) => a.execution_id === executionId && a.status === 'PENDING');
  expect(approval).toBeTruthy();

  const denied = await api(h, 'POST', `${V1}/projects/PROJ-API/pipelines/approvals/${approval.approval_id}/resolve`, {
    token: h.tokens.admin,
    body: { approved: true, reason: 'admin no es aprobador del proyecto' },
  });
  expect(denied.status).toBe(403);

  const resolved = await api(h, 'POST', `${V1}/projects/PROJ-API/pipelines/approvals/${approval.approval_id}/resolve`, {
    token: h.tokens.reviewer,
    body: { approved: true, reason: 'evidencia revisada' },
  });
  expect(resolved.status).toBe(200);
  expect(resolved.json.data.status).toBe('APPROVED');
  expect(resolved.json.data.approver).toBe('qa-reviewer');
  const result = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/${executionId}/result`, { token: h.tokens.reviewer });
  expect(result.json.data.publication.status).toBe('AUTHORIZED');
  expect(result.json.data.publication.published).toBe(false);
});

test('26. pipelines: listado, detalle, resultado, artefactos, politicas, proveedores y eventos', async () => {
  const started = await api(h, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: h.tokens.tester,
    body: { policy_id: 'POLICY-SMOKE', event_type: 'SMOKE_REQUEST', requested_actions: ['RUN_SMOKE'] },
  });
  const executionId = started.json.data.execution_id as string;
  const list = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines`, { token: h.tokens.viewer });
  expect(list.json.data.some((p: { execution_id: string }) => p.execution_id === executionId)).toBe(true);
  const detail = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/${executionId}`, { token: h.tokens.viewer });
  expect(detail.json.data.provider).toBe('local');
  const result = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/${executionId}/result`, { token: h.tokens.viewer });
  expect(result.json.data.quality_gate.status).toBe('PASS');
  const artifacts = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/${executionId}/artifacts`, { token: h.tokens.viewer });
  expect(artifacts.json.data.length).toBeGreaterThan(0);
  const policies = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/policies`, { token: h.tokens.viewer });
  expect(policies.json.data.length).toBeGreaterThanOrEqual(3);
  const providers = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/providers`, { token: h.tokens.viewer });
  expect(providers.json.data.every((p: { verified_remote: boolean }) => p.verified_remote === false)).toBe(true);
  const events = await api(h, 'GET', `${V1}/projects/PROJ-API/pipelines/events`, { token: h.tokens.viewer });
  expect(events.json.data.length).toBeGreaterThan(0);
});

test('27. paginacion de proyectos con limite', async () => {
  const res = await api(h, 'GET', `${V1}/projects?limit=1`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  expect(res.json.data).toHaveLength(1);
  expect(res.json.meta.pagination.total).toBe(2);
  expect(res.json.meta.pagination.has_more).toBe(true);
});

test('28. limite de solicitudes devuelve 429', async () => {
  await h.cleanup();
  h = await createM31Harness('rate', { rateLimit: { window_ms: 60_000, max_requests: 2 } });
  const first = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.admin });
  const second = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.admin });
  const third = await api(h, 'GET', `${V1}/projects`, { token: h.tokens.admin });
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(third.status).toBe(429);
  expect(third.json.error.code).toBe('RATE_LIMITED');
  expect(Number(third.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
});

test('29. auditoria: operacion, decision y ausencia de tokens', async () => {
  await api(h, 'GET', `${V1}/projects/PROJ-API`, {
    token: h.tokens.lead,
    headers: { 'x-qa-reason': 'consulta de estado' },
  });
  await api(h, 'GET', `${V1}/projects/PROJ-API`, { token: h.tokens.other });
  const audit = await api(h, 'GET', `${V1}/projects/PROJ-API/audit`, { token: h.tokens.lead });
  expect(audit.status).toBe(200);
  expect(audit.json.data.length).toBeGreaterThanOrEqual(2);
  const allowed = audit.json.data.find((a: { decision: string; reason: string }) => a.decision === 'ALLOW');
  expect(allowed.reason).toBe('consulta de estado');
  expect(audit.json.data.some((a: { decision: string }) => a.decision === 'DENY')).toBe(true);
  const file = readFileSync(join(h.dir, 'api', 'audit', 'audit.jsonl'), 'utf8');
  expect(file).not.toContain(h.tokens.admin);
  expect(file).not.toContain(h.tokens.lead);
  expect(file).not.toContain('Bearer ');
});

test('30. recuperacion: JSON invalido no rompe el servidor', async () => {
  const bad = await api(h, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: h.tokens.tester,
    rawBody: '{no-es-json',
  });
  expect(bad.status).toBe(400);
  expect(bad.json.error.code).toBe('VALIDATION_ERROR');
  const after = await api(h, 'GET', `${V1}/health`);
  expect(after.status).toBe(200);
});

test('31. permisos insuficientes para audit', async () => {
  const res = await api(h, 'GET', `${V1}/projects/PROJ-API/audit`, { token: h.tokens.viewer });
  expect(res.status).toBe(403);
  expect(res.json.error.code).toBe('FORBIDDEN');
});

test('32. OpenAPI refleja rutas reales y esquema Bearer', async () => {
  const res = await api(h, 'GET', `${V1}/openapi.json`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  expect(res.json.data.openapi).toBe('3.1.0');
  expect(res.json.data.paths['/api/v1/projects/{projectId}/missions']).toBeTruthy();
  expect(res.json.data.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
  expect(res.text).not.toContain('m31-admin-token');
});

test('33. /me devuelve principal, roles, permisos y proyectos sin secretos', async () => {
  const res = await api(h, 'GET', `${V1}/me`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  expect(res.json.data.subject).toBe('api-admin');
  expect(res.json.data.roles).toEqual(['admin']);
  expect(res.json.data.projects).toBe('*');
  expect(res.json.data.permissions).toContain('audit:read');
  expect(res.text).not.toContain(h.tokens.admin);
});

test('34. CORS solo habilita origenes configurados explicitamente', async () => {
  await h.cleanup();
  h = await createM31Harness('cors', { corsAllowedOrigins: ['http://127.0.0.1:9999'] });
  const preflight = await fetch(`${h.baseUrl}${V1}/projects`, {
    method: 'OPTIONS',
    headers: {
      origin: 'http://127.0.0.1:9999',
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization',
    },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:9999');
  expect(preflight.headers.get('access-control-allow-headers')).toContain('authorization');

  const denied = await fetch(`${h.baseUrl}${V1}/projects`, {
    method: 'OPTIONS',
    headers: { origin: 'http://evil.invalid', 'access-control-request-method': 'GET' },
  });
  expect(denied.status).toBe(403);
  expect(denied.headers.get('access-control-allow-origin')).toBeNull();

  const allowedGet = await api(h, 'GET', `${V1}/projects`, {
    token: h.tokens.admin,
    headers: { origin: 'http://127.0.0.1:9999' },
  });
  expect(allowedGet.status).toBe(200);
  expect(allowedGet.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:9999');
});
test('35. ampliacion M-32: agentes, skills, MCP, memoria, conocimiento, EVALS, presupuestos y configuracion', async () => {
  const agents = await api(h, 'GET', `${V1}/projects/PROJ-API/agents`, { token: h.tokens.viewer });
  expect(agents.status).toBe(200);
  expect(agents.json.data.length).toBeGreaterThanOrEqual(8);
  const qaLead = agents.json.data.find((a: { agent_id: string }) => a.agent_id === 'qa-lead');
  expect(qaLead.permissions.length).toBeGreaterThan(0);
  const detail = await api(h, 'GET', `${V1}/projects/PROJ-API/agents/qa-lead`, { token: h.tokens.viewer });
  expect(detail.status).toBe(200);
  expect(detail.json.data.operations.configure.available).toBe(false);
  expect(detail.json.data.availability.state).toBeTruthy();

  const skills = await api(h, 'GET', `${V1}/projects/PROJ-API/skills`, { token: h.tokens.viewer });
  expect(skills.status).toBe(200);
  expect(skills.json.data.length).toBeGreaterThanOrEqual(11);
  const mcp = await api(h, 'GET', `${V1}/projects/PROJ-API/mcp`, { token: h.tokens.viewer });
  expect(mcp.status).toBe(200);
  expect(mcp.json.data.servers.some((s: { server_id: string }) => s.server_id === 'context7')).toBe(true);
  expect(mcp.text).not.toContain('Bearer ');

  const memory = await api(h, 'GET', `${V1}/projects/PROJ-API/memory?limit=5`, { token: h.tokens.viewer });
  expect(memory.status).toBe(200);
  expect(Array.isArray(memory.json.data.items)).toBe(true);
  const knowledge = await api(h, 'GET', `${V1}/projects/PROJ-API/knowledge`, { token: h.tokens.viewer });
  expect(knowledge.status).toBe(200);
  expect(Array.isArray(knowledge.json.data.entries)).toBe(true);
  const evals = await api(h, 'GET', `${V1}/projects/PROJ-API/evals`, { token: h.tokens.viewer });
  expect(evals.status).toBe(200);
  expect(evals.json.data.launch.available).toBe(false);
  const budgets = await api(h, 'GET', `${V1}/projects/PROJ-API/budgets`, { token: h.tokens.viewer });
  expect(budgets.status).toBe(200);
  expect(Array.isArray(budgets.json.data.missions)).toBe(true);
  const flakiness = await api(h, 'GET', `${V1}/projects/PROJ-API/flakiness`, { token: h.tokens.viewer });
  expect(flakiness.status).toBe(200);
  expect(Array.isArray(flakiness.json.data)).toBe(true);
  const configuration = await api(h, 'GET', `${V1}/projects/PROJ-API/configuration`, { token: h.tokens.viewer });
  expect(configuration.status).toBe(200);
  expect(configuration.json.data.api.sso).toBe(false);
  expect(configuration.json.data.writes.agent_config.available).toBe(false);
  expect(configuration.text).not.toContain(h.tokens.admin);
});
test('36. workspace: plan, tarea, actividad y archivos de una mision real', async () => {
  const created = await api(h, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: h.tokens.tester,
    body: { objective: 'Mision para workspace M-33', priority: 'HIGH' },
  });
  expect(created.status).toBe(201);
  const missionId = created.json.data.mission_id as string;
  const tasks = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/tasks`, { token: h.tokens.viewer });
  expect(tasks.status).toBe(200);
  const taskId = tasks.json.data[0].task_id as string;

  const plan = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/plan`, { token: h.tokens.viewer });
  expect(plan.status).toBe(200);
  expect(plan.json.data.plan.tasks.length).toBeGreaterThan(0);
  expect(plan.json.data.operations.pause.available).toBe(false);
  expect(plan.json.data.operations.resume.available).toBe(false);
  expect(plan.json.data.operations.retry.available).toBe(false);
  expect(plan.json.data.operations.cancel.available).toBe(true);

  const task = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/tasks/${taskId}`, { token: h.tokens.viewer });
  expect(task.status).toBe(200);
  expect(task.json.data.task.task_id).toBe(taskId);
  expect(task.json.data.budget.mission_budget).toBeTruthy();
  expect(task.json.data.operations.retry.available).toBe(false);

  const activity = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/activity`, { token: h.tokens.viewer });
  expect(activity.status).toBe(200);
  expect(Array.isArray(activity.json.data.state_history)).toBe(true);
  expect(Array.isArray(activity.json.data.events)).toBe(true);

  const files = await api(h, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/files`, { token: h.tokens.viewer });
  expect(files.status).toBe(200);
  expect(Array.isArray(files.json.data.files)).toBe(true);
  expect(files.json.data.operations.browse_arbitrary.available).toBe(false);
});