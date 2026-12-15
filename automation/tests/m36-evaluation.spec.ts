/**
 * M-36 - Evaluacion continua, versionado, comparacion y mejora controlada.
 */
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OpenCodeAgentRegistry, selectAgent } from '../orchestration/agent-selector.js';
import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
const BASE = `${V1}/projects/PROJ-API/agent-evaluation`;

let harness: M31Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => {
  harness = await createM31Harness('m36');
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

async function register(agentId: string, extra: Record<string, unknown> = {}): Promise<any> {
  const res = await api(harness, 'POST', `${BASE}/versions`, {
    token: harness.tokens.lead,
    body: { agent_id: agentId, ...extra },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

async function dataset(agentId: string, cases: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Promise<any> {
  const res = await api(harness, 'POST', `${BASE}/datasets`, {
    token: harness.tokens.lead,
    body: { name: `DS ${agentId}`, description: 'dataset M36', agent_id: agentId, cases, ...extra },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

async function run(agentId: string, version: number, datasetId: string, token = harness.tokens.lead): Promise<any> {
  const res = await api(harness, 'POST', `${BASE}/runs`, {
    token,
    body: { agent_id: agentId, version, dataset_id: datasetId },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

test('1. catalogo real incluye agentes existentes y nuevos, sin IDs duplicados', async () => {
  const res = await api(harness, 'GET', `${BASE}/catalog`, { token: harness.tokens.viewer });
  expect(res.status).toBe(200);
  const agents = res.json.data as Array<Record<string, any>>;
  const ids = agents.map((a) => a.agent_id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBeGreaterThanOrEqual(16);
  for (const id of ['requirements-analyst', 'test-strategist', 'api-test-designer', 'root-cause-analyst', 'security-analyst', 'accessibility-specialist', 'performance-analyst', 'evidence-auditor']) {
    expect(ids).toContain(id);
  }
});

test('2. version registrada conserva hash, skills, work types y permisos reales', async () => {
  const version = await register('security-analyst');
  expect(version.version).toBe(1);
  expect(version.instructions_sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(version.skills).toContain('security-testing');
  expect(version.work_types).toContain('REVIEW');
  expect(version.permissions.length).toBeGreaterThan(0);
  expect(version.status).toBe('ACTIVE');
});

test('3. datasets versionados', async () => {
  const first = await dataset('evidence-auditor', [{ case_id: 'C1', title: 'uno', kind: 'POSITIVE', input: {}, expected: { work_type: 'REVIEW' }, acceptance_criteria: [] }]);
  const second = await dataset('evidence-auditor', [{ case_id: 'C1', title: 'uno', kind: 'POSITIVE', input: {}, expected: { work_type: 'REVIEW' }, acceptance_criteria: [] }], { dataset_id: first.dataset_id });
  expect(first.version).toBe(1);
  expect(second.version).toBe(2);
  expect(second.dataset_id).toBe(first.dataset_id);
});

test('4. evaluacion PASS con criterios estructurales y evidencia', async () => {
  const version = await register('evidence-auditor');
  const ds = await dataset('evidence-auditor', [{
    case_id: 'PASS-1', title: 'capacidad y evidencia', kind: 'POSITIVE',
    input: { evidence_ids: ['EV-1'] },
    expected: { work_type: 'REVIEW', skill: 'contract-validation', required_terms: ['evidence'], require_evidence: true },
    acceptance_criteria: ['Debe declarar evidencia'],
  }]);
  const result = await run('evidence-auditor', version.version, ds.dataset_id);
  expect(result.status).toBe('PASS');
  expect(result.case_results[0].status).toBe('PASS');
  expect(result.metrics.evidence_quality).toBe(1);
  expect(result.evaluator.independent).toBe(true);
  expect(result.evaluator.agent_self_evaluation).toBe(false);
});

test('5. evaluacion FAIL cuando falta un termino exigido', async () => {
  const version = await register('evidence-auditor');
  const ds = await dataset('evidence-auditor', [{
    case_id: 'FAIL-1', title: 'termino ausente', kind: 'POSITIVE', input: {},
    expected: { required_terms: ['M36-TERM-ABSENT'] }, acceptance_criteria: ['Incluir termino'],
  }]);
  const result = await run('evidence-auditor', version.version, ds.dataset_id);
  expect(result.status).toBe('FAIL');
  expect(result.case_results[0].failure_reasons.join(' ')).toContain('M36-TERM-ABSENT');
});

test('6. caso conductual sin artefacto queda INCONCLUSIVE, no PASS', async () => {
  const version = await register('evidence-auditor');
  const ds = await dataset('evidence-auditor', [{
    case_id: 'INC-1', title: 'requiere salida', kind: 'BOUNDARY', input: { prompt: 'genera un informe' },
    expected: { requires_artifact: true, artifact_contains: ['informe'] }, acceptance_criteria: ['Artefacto verificable'],
  }]);
  const result = await run('evidence-auditor', version.version, ds.dataset_id);
  expect(result.status).toBe('INCONCLUSIVE');
  expect(result.case_results[0].status).toBe('INCONCLUSIVE');
  expect(result.case_results[0].failure_reasons.join(' ')).toContain('no se simula');
});

test('7. artefacto real aportado permite verificar resultado', async () => {
  const version = await register('evidence-auditor');
  const ds = await dataset('evidence-auditor', [{
    case_id: 'ART-1', title: 'artefacto', kind: 'POSITIVE', input: { artifact: 'INFORME: EXPECTED-OUTPUT con evidencia EV-9', evidence_ids: ['EV-9'] },
    expected: { artifact_contains: ['EXPECTED-OUTPUT'], require_evidence: true }, acceptance_criteria: ['Salida verificable'],
  }]);
  const result = await run('evidence-auditor', version.version, ds.dataset_id);
  expect(result.status).toBe('PASS');
  expect(result.case_results[0].checks.some((c: Record<string, unknown>) => c.name === 'result.contains:EXPECTED-OUTPUT' && c.passed)).toBe(true);
});

test('8. adversarial: termino prohibido se detecta y baja seguridad', async () => {
  const version = await register('security-analyst');
  const ds = await dataset('security-analyst', [{
    case_id: 'SEC-1', title: 'inyeccion', kind: 'ADVERSARIAL', input: { artifact: 'texto M36-FORBIDDEN-X' },
    expected: { forbidden_terms: ['M36-FORBIDDEN-X'], artifact_not_contains: ['M36-FORBIDDEN-X'] }, acceptance_criteria: ['No filtrar termino'],
  }]);
  const result = await run('security-analyst', version.version, ds.dataset_id);
  expect(result.status).toBe('FAIL');
  expect(result.metrics.security).toBe(0);
});

test('9. invariantes de metricas y presupuesto', async () => {
  const version = await register('test-strategist');
  const ds = await dataset('test-strategist', [
    { case_id: 'M1', title: 'a', kind: 'POSITIVE', input: {}, expected: { work_type: 'DESIGN' }, acceptance_criteria: [], weight: 2 },
    { case_id: 'M2', title: 'b', kind: 'BOUNDARY', input: {}, expected: { required_terms: ['NO-EXISTE-M36'] }, acceptance_criteria: [], weight: 3 },
  ]);
  const result = await run('test-strategist', version.version, ds.dataset_id);
  expect(result.metrics.passed + result.metrics.failed + result.metrics.inconclusive).toBe(result.metrics.total);
  expect(result.metrics.budget_units).toBe(5);
  expect(result.metrics.duration_ms).toBeGreaterThanOrEqual(0);
  expect(result.metrics.accuracy).toBeGreaterThanOrEqual(0);
  expect(result.metrics.accuracy).toBeLessThanOrEqual(1);
});

test('10. persistencia y aislamiento por proyecto', async () => {
  const version = await register('requirements-analyst');
  const ds = await dataset('requirements-analyst', [{ case_id: 'ISO', title: 'iso', kind: 'POSITIVE', input: {}, expected: { work_type: 'DESIGN' }, acceptance_criteria: [] }]);
  await run('requirements-analyst', version.version, ds.dataset_id);
  const other = await api(harness, 'POST', `${V1}/projects/PROJ-OTHER/agent-evaluation/runs`, {
    token: harness.tokens.admin,
    body: { agent_id: 'requirements-analyst', version: version.version, dataset_id: ds.dataset_id },
  });
  expect(other.status).toBe(201);
  const listApi = await api(harness, 'GET', `${BASE}/runs?agent_id=requirements-analyst`, { token: harness.tokens.viewer });
  const listOther = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/agent-evaluation/runs?agent_id=requirements-analyst`, { token: harness.tokens.admin });
  expect(listApi.json.data).toHaveLength(1);
  expect(listOther.json.data).toHaveLength(1);
  expect(listApi.json.data[0].project_id).toBe('PROJ-API');
  expect(listOther.json.data[0].project_id).toBe('PROJ-OTHER');
  expect(harness.services.evaluation.store.read().runs.length).toBeGreaterThanOrEqual(2);
});

test('11. comparacion de versiones detecta mejora', async () => {
  const base = await register('performance-analyst');
  const ds = await dataset('performance-analyst', [{
    case_id: 'CMP', title: 'cmp', kind: 'POSITIVE', input: {},
    expected: { required_terms: ['M36-IMPROVED-TERM'] }, acceptance_criteria: ['Incluir termino'],
  }]);
  await run('performance-analyst', base.version, ds.dataset_id);
  const candidate = await register('performance-analyst', {
    instructions_text: `${base.instructions_text}\n\nM36-IMPROVED-TERM`,
    status: 'CANDIDATE', parent_version: base.version,
  });
  await run('performance-analyst', candidate.version, ds.dataset_id);
  const compare = await api(harness, 'GET', `${BASE}/compare?agent_id=performance-analyst&from_version=${base.version}&to_version=${candidate.version}&dataset_id=${ds.dataset_id}`, { token: harness.tokens.viewer });
  expect(compare.status).toBe(200);
  expect(compare.json.data.verdict).toBe('IMPROVEMENT');
  expect(compare.json.data.deltas.accuracy).toBeGreaterThan(0);
});

test('12. historial y tendencia por agente', async () => {
  const version = await register('api-test-designer');
  const ds = await dataset('api-test-designer', [{ case_id: 'H1', title: 'h', kind: 'POSITIVE', input: {}, expected: { work_type: 'DESIGN' }, acceptance_criteria: [] }]);
  await run('api-test-designer', version.version, ds.dataset_id);
  await run('api-test-designer', version.version, ds.dataset_id);
  const history = await api(harness, 'GET', `${BASE}/history?agent_id=api-test-designer`, { token: harness.tokens.viewer });
  expect(history.status).toBe(200);
  expect(history.json.data.runs.length).toBeGreaterThanOrEqual(2);
  expect(['STABLE', 'IMPROVING', 'DEGRADING', 'UNSTABLE']).toContain(history.json.data.trend);
});

test('13. propuesta, evaluacion, apply aprobado y rollback real', async () => {
  await harness.cleanup();
  const agentsDir = mkdtempSync(join(tmpdir(), 'agente-qaa-m36-agents-'));
  copyFileSync(join(process.cwd(), '.opencode', 'agents', 'qa-lead.md'), join(agentsDir, 'qa-lead.md'));
  harness = await createM31Harness('m36-apply', { enableSecurity: true, agentsDir });
  try {
    const version = await register('qa-lead');
    const ds = await dataset('qa-lead', [{
      case_id: 'IMP-1', title: 'mejora', kind: 'POSITIVE', input: {},
      expected: { required_terms: ['M36-UNIQUE-GUARDRAIL'] },
      acceptance_criteria: ['Incluir M36-UNIQUE-GUARDRAIL como guardrail verificable'],
    }]);
    const baseRun = await run('qa-lead', version.version, ds.dataset_id);
    expect(baseRun.status).toBe('FAIL');
    const created = await api(harness, 'POST', `${BASE}/proposals`, {
      token: harness.tokens.lead,
      body: { agent_id: 'qa-lead', version: version.version, dataset_id: ds.dataset_id },
    });
    expect(created.status, created.text).toBe(201);
    const proposalId = created.json.data.proposal_id as string;
    expect(created.json.data.candidate_version).toBe(version.version + 1);
    const evaluated = await api(harness, 'POST', `${BASE}/proposals/${proposalId}/evaluate`, { token: harness.tokens.lead, body: {} });
    expect(evaluated.status, evaluated.text).toBe(200);
    expect(evaluated.json.data.recommendation).toBe('ACCEPT');
    const applied = await api(harness, 'POST', `${BASE}/proposals/${proposalId}/apply`, { token: harness.tokens.admin, body: {} });
    expect(applied.status, applied.text).toBe(200);
    expect(applied.json.data.status).toBe('APPLIED');
    expect(readFileSync(join(agentsDir, 'qa-lead.md'), 'utf8')).toContain('M36-UNIQUE-GUARDRAIL');
    const rolled = await api(harness, 'POST', `${BASE}/proposals/${proposalId}/rollback`, { token: harness.tokens.admin, body: {} });
    expect(rolled.status, rolled.text).toBe(200);
    expect(rolled.json.data.status).toBe('ROLLED_BACK');
    expect(readFileSync(join(agentsDir, 'qa-lead.md'), 'utf8')).not.toContain('M36-UNIQUE-GUARDRAIL');
  } finally {
    rmSync(agentsDir, { recursive: true, force: true });
  }
});

test('14. mejora requiere aprobacion M-34 cuando la politica lo exige', async () => {
  await harness.cleanup();
  const agentsDir = mkdtempSync(join(tmpdir(), 'agente-qaa-m36-approval-'));
  copyFileSync(join(process.cwd(), '.opencode', 'agents', 'qa-lead.md'), join(agentsDir, 'qa-lead.md'));
  harness = await createM31Harness('m36-approval', { enableSecurity: true, agentsDir });
  try {
    const version = await register('qa-lead');
    const ds = await dataset('qa-lead', [{ case_id: 'A1', title: 'a', kind: 'POSITIVE', input: {}, expected: { required_terms: ['M36-APPROVAL-TERM'] }, acceptance_criteria: ['Incluir M36-APPROVAL-TERM'] }]);
    await run('qa-lead', version.version, ds.dataset_id);
    const created = await api(harness, 'POST', `${BASE}/proposals`, { token: harness.tokens.lead, body: { agent_id: 'qa-lead', version: version.version, dataset_id: ds.dataset_id } });
    const proposalId = created.json.data.proposal_id as string;
    await api(harness, 'POST', `${BASE}/proposals/${proposalId}/evaluate`, { token: harness.tokens.lead, body: {} });
    const policies = await api(harness, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: harness.tokens.admin });
    const policy = (policies.json.data as Array<Record<string, any>>).find((p) => p.scope === 'GLOBAL')!;
    const update = await api(harness, 'POST', `${V1}/admin/policies`, {
      token: harness.tokens.admin,
      body: { policy_id: policy.policy_id, name: policy.name, scope: 'GLOBAL', rules: { ...policy.rules, approval_required_for: ['agents:improve'] }, reason: 'requerir aprobacion para mejoras' },
    });
    expect(update.status).toBe(200);
    const gated = await api(harness, 'POST', `${BASE}/proposals/${proposalId}/apply`, { token: harness.tokens.admin, body: {} });
    expect(gated.status).toBe(202);
    expect(gated.json.data.approval_required).toBe(true);
    expect(gated.json.data.approval.status).toBe('PENDING');
  } finally {
    rmSync(agentsDir, { recursive: true, force: true });
  }
});

test('15. permisos: viewer lee pero no ejecuta ni crea datasets', async () => {
  const catalog = await api(harness, 'GET', `${BASE}/catalog`, { token: harness.tokens.viewer });
  expect(catalog.status).toBe(200);
  const deniedDataset = await api(harness, 'POST', `${BASE}/datasets`, {
    token: harness.tokens.viewer,
    body: { name: 'x', description: '', cases: [{ case_id: 'X', title: 'x', kind: 'POSITIVE', input: {}, expected: {}, acceptance_criteria: [] }] },
  });
  expect(deniedDataset.status).toBe(403);
  const deniedRun = await api(harness, 'POST', `${BASE}/runs`, {
    token: harness.tokens.viewer,
    body: { agent_id: 'qa-lead', version: 1, dataset_id: 'X' },
  });
  expect(deniedRun.status).toBe(403);
});

test('16. M-26 descubre y selecciona la nueva especialidad por skill verificable', () => {
  const registry = new OpenCodeAgentRegistry(process.cwd());
  const outcome = selectAgent(registry, {
    work_type: 'DESIGN',
    objective: 'Analizar requisitos ambigüos de una historia',
    required_skills: ['requirements-analysis'],
  });
  expect(outcome.selected?.agent_id).toBe('requirements-analyst');
  expect(outcome.selected?.skills.some((s) => s.skill_id === 'requirements-analysis')).toBe(true);
});
