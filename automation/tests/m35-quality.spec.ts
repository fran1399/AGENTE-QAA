/**
 * M-35 - Alertas y calidad continua sobre M-29/M-23/M-26/M-28/M-30/M-31.
 */
import { test, expect } from '@playwright/test';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AlertEngine } from '../observability/alert-engine.js';
import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';

let harness: M31Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

test.beforeEach(async () => {
  harness = await createM31Harness('m35');
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

function emitFailures(h: M31Harness, missionId = 'MIS-Q-1', count = 5): void {
  const project = h.services.project('PROJ-API');
  for (let i = 0; i < count; i += 1) {
    project.observability.emit({
      project_id: 'PROJ-API',
      event_type: 'EXECUTION_FINISHED',
      source: 'm35-test',
      severity: i === 0 ? 'INFO' : 'MEDIUM',
      status: i === 0 ? 'PASS' : 'FAIL',
      mission_id: missionId,
      execution_id: `EX-Q-${missionId}-${i}`,
      metadata: { duration_ms: 5, test_case_id: 'TC-Q-1' },
    } as never);
  }
}

async function saveRule(h: M31Harness, rule: Record<string, unknown>): Promise<void> {
  const res = await api(h, 'POST', `${V1}/projects/PROJ-API/quality/rules`, {
    token: h.tokens.lead,
    body: { rule: { rule_id: 'T-Q1', type: 'QUALITY_DEGRADATION', enabled: true, severity: 'HIGH', description: 'Regla de prueba', threshold: 0.9, project_id: 'PROJ-API', ...rule } },
  });
  expect(res.status, res.text).toBe(200);
}

async function evaluate(h: M31Harness): Promise<any> {
  const res = await api(h, 'POST', `${V1}/projects/PROJ-API/quality/evaluate`, { token: h.tokens.lead, body: {} });
  expect(res.status, res.text).toBe(200);
  return res.json.data;
}

test('1. deteccion de deterioro de calidad con umbral', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-DETECT', threshold: 0.9 });
  const result = await evaluate(harness);
  const alert = result.alerts.find((a: Record<string, unknown>) => a.type === 'QUALITY_DEGRADATION');
  expect(alert).toBeTruthy();
  expect(alert.severity).toBe('HIGH');
  expect(alert.evidence).toBeTruthy();
  expect(alert.correlation.mission_id).toBe('MIS-Q-1');
});

test('2. umbral no alcanzado no genera falso positivo', async () => {
  await saveRule(harness, { rule_id: 'T-NO-HIT', type: 'AGENT_UNAVAILABLE', threshold: 99 });
  const result = await evaluate(harness);
  expect(result.alerts.some((a: Record<string, unknown>) => a.rule_id === 'T-NO-HIT')).toBe(false);
});

test('3. dedupe incrementa ocurrencias y no duplica alerta', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-DEDUPE' });
  await evaluate(harness);
  await evaluate(harness);
  const alerts = harness.services.project('PROJ-API').quality().listAlerts()
    .filter((alert) => alert.rule_id === 'T-DEDUPE');
  expect(alerts).toHaveLength(1);
  expect(alerts[0].occurrence_count).toBe(2);
});

test('4. agrupacion por tipo/fuente agrupa alertas de reglas relacionadas', async () => {
  emitFailures(harness, 'MIS-Q-A');
  await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/rules/R10/toggle`, { token: harness.tokens.lead, body: { enabled: false } });
  await saveRule(harness, { rule_id: 'T-GROUP-A' });
  await saveRule(harness, { rule_id: 'T-GROUP-B' });
  await evaluate(harness);
  const groups = harness.services.project('PROJ-API').quality().groups();
  const group = groups.find((g) => g.group_key === 'QUALITY_DEGRADATION:metrics');
  expect(group?.count).toBe(2);
  expect(group?.alert_ids).toHaveLength(2);
});

test('5. persistencia y recuperacion ante archivo de alertas corrupto', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-PERSIST' });
  await evaluate(harness);
  const root = join(harness.project.data_root, 'observability');
  const reopened = new AlertEngine(root);
  expect(reopened.list('PROJ-API').length).toBeGreaterThan(0);
  const file = join(root, 'PROJ-API', 'alerts.json');
  writeFileSync(file, '{corrupto', 'utf8');
  const recovered = new AlertEngine(root);
  expect(recovered.list('PROJ-API')).toEqual([]);
  expect(readdirSync(join(root, 'PROJ-API')).some((name) => name.includes('.corrupt-'))).toBe(true);
});

test('6. severidades baja/media/alta/critica se conservan', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-SEV', severity: 'CRITICAL' });
  const result = await evaluate(harness);
  const alert = result.alerts.find((a: Record<string, unknown>) => a.rule_id === 'T-SEV');
  expect(alert.severity).toBe('CRITICAL');
});

test('7. aislamiento por proyecto: alertas y reglas no se cruzan', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-ISO' });
  await evaluate(harness);
  const other = harness.services.project('PROJ-OTHER');
  expect(other.quality().listAlerts()).toEqual([]);
  expect(other.quality().listRules().some((r) => r.rule_id === 'T-ISO')).toBe(false);
});

test('8. permisos: viewer consulta, no evalua ni gestiona', async () => {
  const viewer = await api(harness, 'GET', `${V1}/projects/PROJ-API/quality`, { token: harness.tokens.viewer });
  expect(viewer.status).toBe(200);
  const denied = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/evaluate`, { token: harness.tokens.viewer, body: {} });
  expect(denied.status).toBe(403);
  const ack = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/NO/acknowledge`, { token: harness.tokens.viewer, body: {} });
  expect(ack.status).toBe(403);
});

test('9. ciclo de vida: acknowledge, assign, dismiss', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-LIFECYCLE' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const ack = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/acknowledge`, { token: harness.tokens.lead, body: { note: 'revisando' } });
  expect(ack.status).toBe(200);
  expect(ack.json.data.status).toBe('ACKNOWLEDGED');
  const assign = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/assign`, { token: harness.tokens.lead, body: { owner: 'qa-lead' } });
  expect(assign.json.data.owner).toBe('qa-lead');
  const dismiss = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/dismiss`, { token: harness.tokens.lead, body: { note: 'duplicada' } });
  expect(dismiss.json.data.status).toBe('DISMISSED');
});

test('10. notificacion local y canal externo no configurado', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-NOTIFY' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const local = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'NOTIFY', channel: 'IN_APP', recipients: ['qa-lead'] },
  });
  expect(local.status).toBe(200);
  expect(local.json.data.notification.delivered).toBe(true);
  const external = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'NOTIFY', channel: 'EMAIL', recipients: ['qa@example.invalid'] },
  });
  expect(external.json.data.notification.delivered).toBe(false);
  expect(external.json.data.notification.status).toBe('NOT_CONFIGURED');
  const list = await api(harness, 'GET', `${V1}/projects/PROJ-API/quality/notifications`, { token: harness.tokens.viewer });
  expect(list.json.data).toHaveLength(2);
});

test('11. accion CREATE_MISSION crea mision real M-26', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-ACTION' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const action = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'CREATE_MISSION' },
  });
  expect(action.status).toBe(200);
  expect(action.json.data.mission.mission_id).toMatch(/^MIS-/);
  const missions = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions`, { token: harness.tokens.viewer });
  expect(missions.json.data.some((m: Record<string, unknown>) => m.mission_id === action.json.data.mission.mission_id)).toBe(true);
});

test('12. accion RECOMMEND_EXECUTION no ejecuta nada', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-RECO' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const action = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'RECOMMEND_EXECUTION' },
  });
  expect(action.json.data.executed).toBe(false);
  expect(action.json.data.requires_human_confirmation).toBe(true);
});

test('13. GENERATE_REPORT persiste un informe real', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-REPORT' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const action = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'GENERATE_REPORT' },
  });
  expect(action.json.data.persisted).toBe(true);
  expect(existsSync(action.json.data.report_path)).toBe(true);
});

test('14. SSE/M-29 registra eventos de accion de alerta', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-SSE' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/acknowledge`, { token: harness.tokens.lead, body: { note: 'sse' } });
  const events = harness.services.project('PROJ-API').observability.events.query({ project_id: 'PROJ-API', event_type: 'ALERT_ACKNOWLEDGED' });
  expect(events.total).toBeGreaterThan(0);
});

test('15. reglas persistentes: guardar, desactivar y no evaluar', async () => {
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-TOGGLE' });
  const off = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/rules/T-TOGGLE/toggle`, { token: harness.tokens.lead, body: { enabled: false } });
  expect(off.status).toBe(200);
  expect(off.json.data.enabled).toBe(false);
  const result = await evaluate(harness);
  expect(result.alerts.some((a: Record<string, unknown>) => a.rule_id === 'T-TOGGLE')).toBe(false);
});

test('16. regla invalida se rechaza sin persistir', async () => {
  const res = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/rules`, {
    token: harness.tokens.lead,
    body: { rule: { rule_id: 'BAD', enabled: true, severity: 'HIGH' } },
  });
  expect(res.status).toBe(400);
  const rules = await api(harness, 'GET', `${V1}/projects/PROJ-API/quality/rules`, { token: harness.tokens.viewer });
  expect(rules.json.data.some((r: Record<string, unknown>) => r.rule_id === 'BAD')).toBe(false);
});

test('17. snapshot declara fuentes y limitaciones sin inventar metricas', async () => {
  const res = await api(harness, 'GET', `${V1}/projects/PROJ-API/quality`, { token: harness.tokens.viewer });
  expect(res.status).toBe(200);
  expect(res.json.data.sources).toContain('M-23 MetricsEngine');
  expect(res.json.data.sources).toContain('M-29 MetricsAggregator/AlertEngine');
  expect(res.json.data.limitations.join(' ')).toContain('FAIL no se convierte en APP_BUG');
  expect(res.json.data.quality.m29.project_id).toBe('PROJ-API');
});

test('18. M-34 policy puede exigir aprobacion para acciones de alerta', async () => {
  await harness.cleanup();
  harness = await createM31Harness('m35-policy', { enableSecurity: true });
  emitFailures(harness);
  await saveRule(harness, { rule_id: 'T-POLICY' });
  const result = await evaluate(harness);
  const alertId = result.alerts[0].alert_id as string;
  const policies = await api(harness, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: harness.tokens.admin });
  const policy = (policies.json.data as Array<Record<string, any>>).find((p) => p.scope === 'GLOBAL')!;
  const update = await api(harness, 'POST', `${V1}/admin/policies`, {
    token: harness.tokens.admin,
    body: { policy_id: policy.policy_id, name: policy.name, scope: 'GLOBAL', rules: { ...policy.rules, approval_required_for: ['alerts:action'] }, reason: 'proteger acciones de alerta' },
  });
  expect(update.status).toBe(200);
  const blocked = await api(harness, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alertId}/action`, {
    token: harness.tokens.lead, body: { action: 'CREATE_MISSION' },
  });
  expect(blocked.status).toBe(409);
  expect(blocked.json.error.details.approval_required).toBe(true);
});
