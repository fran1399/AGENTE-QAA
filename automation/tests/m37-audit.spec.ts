/**
 * M-37 - Auditoria integral, integridad de evidencia, paquetes y controles.
 */
import { test, expect } from '@playwright/test';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
const BASE = `${V1}/projects/PROJ-API/audit-center`;

let harness: M31Harness;
const outsideDirs: string[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM31Harness('m37', { enableSecurity: true }); });
test.afterEach(async () => {
  if (harness) await harness.cleanup();
  while (outsideDirs.length) rmSync(outsideDirs.pop()!, { recursive: true, force: true });
});

function traceEvidence(nodeId: string, path: string): void {
  harness.services.project('PROJ-API').trace.addNode({
    node_id: nodeId, type: 'EVIDENCE', project_id: 'PROJ-API', label: path,
    metadata: { path }, created_at: new Date().toISOString(),
  });
}

async function seedExecution(): Promise<string> {
  const res = await api(harness, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: harness.tokens.tester,
    body: { policy_id: 'POLICY-FULL', event_type: 'REGRESSION_REQUEST', requested_actions: ['RUN_FULL'], idempotency_key: `m37-${Date.now()}` },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data.execution_id as string;
}

async function inventory(): Promise<any> {
  const res = await api(harness, 'POST', `${BASE}/verify`, { token: harness.tokens.admin, body: {} });
  expect(res.status, res.text).toBe(200);
  return res.json.data;
}

test('1. inventario incluye evidencia M-21 y M-30 con hashes reales', async () => {
  traceEvidence('EV-M37-1', 'package.json');
  await seedExecution();
  const result = await inventory();
  expect(result.sources.trace_nodes).toBeGreaterThanOrEqual(1);
  expect(result.sources.pipeline_results).toBeGreaterThanOrEqual(1);
  expect(result.evidence_total).toBeGreaterThan(1);
  expect(result.evidence.some((e: Record<string, unknown>) => e.origin === 'M-21' && e.integrity === 'VERIFIED' && /^[a-f0-9]{64}$/.test(String(e.sha256)))).toBe(true);
  expect(result.evidence.some((e: Record<string, unknown>) => e.origin === 'M-30' && e.integrity === 'VERIFIED')).toBe(true);
});

test('2. evidencia faltante se detecta, no se inventa', async () => {
  traceEvidence('EV-M37-MISSING', 'qa/evidence/m37-no-existe.json');
  const result = await inventory();
  const missing = result.evidence.find((e: Record<string, unknown>) => e.evidence_id === 'TRACE-EV-M37-MISSING');
  expect(missing.integrity).toBe('MISSING');
  expect(result.gaps.join(' ')).toContain('faltante');
});

test('3. evidencia modificada se detecta por hash declarado vs real', async () => {
  const executionId = await seedExecution();
  const result = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence`, { token: harness.tokens.admin });
  const artifact = result.json.data.find((e: Record<string, any>) => e.sha256 && e.exists && e.type !== 'EVIDENCE_PATH');
  const absolute = resolve(process.cwd(), artifact.path);
  appendFileSync(absolute, '\nM37-TAMPER\n', 'utf8');
  const verified = await inventory();
  const modified = verified.evidence.find((e: Record<string, unknown>) => e.evidence_id === artifact.evidence_id);
  expect(modified.integrity).toBe('MODIFIED');
});

test('4. evidencia duplicada se marca', async () => {
  traceEvidence('EV-M37-DUP-A', 'package.json');
  traceEvidence('EV-M37-DUP-B', 'package.json');
  const result = await inventory();
  const dup = result.evidence.filter((e: Record<string, unknown>) => String(e.evidence_id).startsWith('TRACE-EV-M37-DUP'));
  expect(dup.some((e: Record<string, unknown>) => e.integrity === 'DUPLICATE')).toBe(true);
});

test('5. ruta fuera de roots se marca inconsistente', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm37-outside-'));
  outsideDirs.push(dir);
  const file = join(dir, 'evidencia.txt');
  writeFileSync(file, 'fuera del proyecto', 'utf8');
  traceEvidence('EV-M37-OUT', file);
  const result = await inventory();
  const record = result.evidence.find((e: Record<string, unknown>) => e.evidence_id === 'TRACE-EV-M37-OUT');
  expect(record.integrity).toBe('INCONSISTENT');
  expect(record.detail).toContain('fuera de roots');
});

test('6. paquete de auditoria real con manifiesto, markdown y cadena', async () => {
  traceEvidence('EV-M37-PKG', 'package.json');
  await seedExecution();
  const created = await api(harness, 'POST', `${BASE}/packages`, {
    token: harness.tokens.lead,
    body: { scope: { kind: 'project' }, title: 'Auditoria M37 completa' },
  });
  expect(created.status, created.text).toBe(201);
  const pkg = created.json.data;
  expect(pkg.package_id).toMatch(/^AUD-/);
  expect(pkg.integrity.manifest_sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(pkg.integrity.signature).toBe('NOT_A_DIGITAL_SIGNATURE');
  expect(pkg.sections.evidences.length).toBeGreaterThan(0);
  expect(pkg.sections.history.length).toBeGreaterThan(0);
  const chain = await api(harness, 'GET', `${BASE}/chain`, { token: harness.tokens.lead });
  expect(chain.json.data.valid).toBe(true);
  expect(chain.json.data.entries).toBeGreaterThanOrEqual(1);
});

test('7. paquete por ejecucion acota la evidencia', async () => {
  const executionId = await seedExecution();
  const created = await api(harness, 'POST', `${BASE}/packages`, {
    token: harness.tokens.lead,
    body: { scope: { kind: 'execution', value: executionId } },
  });
  expect(created.status).toBe(201);
  expect(created.json.data.sections.evidences.every((e: Record<string, unknown>) => e.execution_id === executionId || e.origin === 'M-21')).toBe(true);
});

test('8. export JSON y Markdown queda registrado en access log', async () => {
  const created = await api(harness, 'POST', `${BASE}/packages`, { token: harness.tokens.lead, body: { scope: { kind: 'project' } } });
  const packageId = created.json.data.package_id as string;
  const json = await api(harness, 'GET', `${BASE}/packages/${packageId}/export?format=json`, { token: harness.tokens.lead });
  const md = await api(harness, 'GET', `${BASE}/packages/${packageId}/export?format=markdown`, { token: harness.tokens.lead });
  expect(json.status).toBe(200);
  expect(json.json.data.content).toContain('NOT_A_DIGITAL_SIGNATURE');
  expect(md.json.data.content).toContain('## Resumen ejecutivo');
  const log = await api(harness, 'GET', `${BASE}/access-log`, { token: harness.tokens.lead });
  expect(log.json.data.filter((e: Record<string, unknown>) => e.action === 'EXPORT_PACKAGE')).toHaveLength(2);
});

test('9. controles: matriz por marco, brecha y actualizacion auditada', async () => {
  const list = await api(harness, 'GET', `${BASE}/controls`, { token: harness.tokens.lead });
  expect(list.status).toBe(200);
  expect(list.json.data.length).toBeGreaterThanOrEqual(10);
  const owasp = await api(harness, 'GET', `${BASE}/controls?framework=OWASP`, { token: harness.tokens.lead });
  expect(owasp.json.data.every((c: Record<string, unknown>) => c.framework === 'OWASP')).toBe(true);
  const control = list.json.data[0];
  const updated = await api(harness, 'POST', `${BASE}/controls/${control.control_id}`, {
    token: harness.tokens.admin,
    body: { owner: 'qa-lead', status: 'AUDITED', note: 'Revision humana documentada' },
  });
  expect(updated.status, updated.text).toBe(200);
  expect(updated.json.data.owner).toBe('qa-lead');
  expect(updated.json.data.status).toBe('AUDITED');
  expect(updated.json.data.note).toContain('Revision humana');
});

test('10. retencion: politica persistente y candidatos sin borrar', async () => {
  const before = await api(harness, 'GET', `${BASE}/retention`, { token: harness.tokens.lead });
  expect(before.status).toBe(200);
  const updated = await api(harness, 'POST', `${BASE}/retention`, {
    token: harness.tokens.admin,
    body: { package_days: 30, evidence_days: 90, reason: 'Prueba de retencion M37' },
  });
  expect(updated.status, updated.text).toBe(200);
  expect(updated.json.data.policy.package_days).toBe(30);
  expect(updated.json.data.status.deletion_executed).toBe(false);
});

test('11. permisos: viewer sin acceso; lead genera/exporta pero no retiene ni administra controles', async () => {
  const viewer = await api(harness, 'GET', `${BASE}/inventory`, { token: harness.tokens.viewer });
  expect(viewer.status).toBe(403);
  const leadInventory = await api(harness, 'GET', `${BASE}/inventory`, { token: harness.tokens.lead });
  expect(leadInventory.status).toBe(200);
  const leadRetention = await api(harness, 'POST', `${BASE}/retention`, { token: harness.tokens.lead, body: { package_days: 10, evidence_days: 20, reason: 'no permitido' } });
  expect(leadRetention.status).toBe(403);
  const leadControl = await api(harness, 'POST', `${BASE}/controls/ISO29119-PLAN`, { token: harness.tokens.lead, body: { owner: 'x' } });
  expect(leadControl.status).toBe(403);
});

test('12. aislamiento: packages y access log no se comparten entre proyectos', async () => {
  const created = await api(harness, 'POST', `${BASE}/packages`, { token: harness.tokens.lead, body: { scope: { kind: 'project' } } });
  expect(created.status).toBe(201);
  const otherPackages = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/audit-center/packages`, { token: harness.tokens.admin });
  expect(otherPackages.status).toBe(200);
  expect(otherPackages.json.data).toEqual([]);
  const otherLog = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/audit-center/access-log`, { token: harness.tokens.admin });
  expect(otherLog.json.data).toEqual([]);
});

test('13. manipulacion de la cadena de hashes se detecta', async () => {
  await api(harness, 'POST', `${BASE}/packages`, { token: harness.tokens.lead, body: { scope: { kind: 'project' } } });
  const file = join(harness.project.data_root, 'audit-center', 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.chain[0].event = 'MANIPULADO';
  writeFileSync(file, JSON.stringify(state, null, 2), 'utf8');
  const chain = await api(harness, 'GET', `${BASE}/chain`, { token: harness.tokens.lead });
  expect(chain.json.data.valid).toBe(false);
});

test('14. recuperacion ante state corrupto conserva backup y no rompe la API', async () => {
  await api(harness, 'POST', `${BASE}/packages`, { token: harness.tokens.lead, body: { scope: { kind: 'project' } } });
  const file = join(harness.project.data_root, 'audit-center', 'state.json');
  writeFileSync(file, '{corrupto', 'utf8');
  const packages = await api(harness, 'GET', `${BASE}/packages`, { token: harness.tokens.lead });
  expect(packages.status).toBe(200);
  expect(packages.json.data).toEqual([]);
  const dir = join(harness.project.data_root, 'audit-center');
  expect(readdirSync(dir).some((n: string) => n.includes('state.json.corrupt-'))).toBe(true);
});

test('15. auditoria de agentes: evaluacion M-36 incluida en paquete', async () => {
  const version = await api(harness, 'POST', `${V1}/projects/PROJ-API/agent-evaluation/versions`, { token: harness.tokens.lead, body: { agent_id: 'evidence-auditor' } });
  const ds = await api(harness, 'POST', `${V1}/projects/PROJ-API/agent-evaluation/datasets`, {
    token: harness.tokens.lead,
    body: { name: 'Audit agent', agent_id: 'evidence-auditor', description: 'm37', cases: [{ case_id: 'A1', title: 'a', kind: 'POSITIVE', input: {}, expected: { work_type: 'REVIEW' }, acceptance_criteria: [] }] },
  });
  const run = await api(harness, 'POST', `${V1}/projects/PROJ-API/agent-evaluation/runs`, {
    token: harness.tokens.lead,
    body: { agent_id: 'evidence-auditor', version: version.json.data.version, dataset_id: ds.json.data.dataset_id },
  });
  expect(run.status, run.text).toBe(201);
  const created = await api(harness, 'POST', `${BASE}/packages`, {
    token: harness.tokens.lead,
    body: { scope: { kind: 'evaluation', value: run.json.data.run_id } },
  });
  expect(created.status).toBe(201);
  expect(created.json.data.sections.agent_audit).toHaveLength(1);
  expect(created.json.data.sections.agent_audit[0].agent_id).toBe('evidence-auditor');
  expect(created.json.data.sections.agent_audit[0].agent_version).toBe(version.json.data.version);
});
