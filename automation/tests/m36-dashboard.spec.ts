/** M-36 - UI de evaluacion de agentes en el Dashboard M-32. */
import { test, expect } from '@playwright/test';

import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const V1 = '/api/v1';
const BASE = `${V1}/projects/PROJ-API/agent-evaluation`;

let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM32Harness('m36-ui'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function register(agentId: string, extra: Record<string, unknown> = {}): Promise<any> {
  const res = await api(harness.api, 'POST', `${BASE}/versions`, { token: harness.api.tokens.lead, body: { agent_id: agentId, ...extra } });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

async function dataset(agentId: string, cases: Array<Record<string, unknown>>): Promise<any> {
  const res = await api(harness.api, 'POST', `${BASE}/datasets`, {
    token: harness.api.tokens.lead,
    body: { name: `UI ${agentId}`, description: 'dataset UI', agent_id: agentId, cases },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

async function run(agentId: string, version: number, datasetId: string): Promise<any> {
  const res = await api(harness.api, 'POST', `${BASE}/runs`, { token: harness.api.tokens.lead, body: { agent_id: agentId, version, dataset_id: datasetId } });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

test('1. catalogo de agentes evaluables carga en la UI', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'agent-evaluation');
  await expect(page.getByRole('heading', { level: 1, name: 'Evaluacion de agentes' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr')).toHaveCount(16);
  await expect(page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'security-analyst' })).toBeVisible();
});

test('2. registrar version actual desde UI', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'agent-evaluation');
  await page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'security-analyst' }).click();
  await expect(page.getByRole('heading', { name: 'Agente security-analyst' })).toBeVisible();
  await page.getByRole('button', { name: 'Registrar version actual' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Version registrada' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Versiones del agente' }).locator('tbody tr').filter({ hasText: 'v1' })).toBeVisible();
});

test('3. crear dataset desde UI', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'agent-evaluation');
  await page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'requirements-analyst' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Dataset UI');
  await page.getByLabel('Casos (JSON)').fill(JSON.stringify([{
    case_id: 'UI-1', title: 'capability', kind: 'POSITIVE', input: {},
    expected: { work_type: 'DESIGN', skill: 'requirements-analysis' }, acceptance_criteria: ['Analizar requisitos'],
  }]));
  await page.getByRole('button', { name: 'Crear dataset' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Dataset creado' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Datasets del agente' }).locator('tbody tr').filter({ hasText: 'Dataset UI' })).toBeVisible();
});

test('4. ejecutar evaluacion desde UI y ver resultado persistido', async ({ page }) => {
  const version = await register('evidence-auditor');
  const ds = await dataset('evidence-auditor', [{
    case_id: 'UI-RUN-1', title: 'run', kind: 'POSITIVE', input: { evidence_ids: ['EV-UI'] },
    expected: { work_type: 'REVIEW', skill: 'contract-validation', require_evidence: true }, acceptance_criteria: [],
  }]);
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'agent-evaluation');
  await page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'evidence-auditor' }).click();
  await page.getByRole('button', { name: 'Ejecutar', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Run PASS' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Runs de evaluacion' }).locator('tbody tr').filter({ hasText: 'PASS' })).toBeVisible();
  await page.getByRole('table', { name: 'Runs de evaluacion' }).locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: /Run RUN-/ })).toBeVisible();
  await expect(page.getByRole('table', { name: /Casos del run/ })).toBeVisible();
});

test('5. evaluar propuesta desde UI muestra recomendacion real', async ({ page }) => {
  const version = await register('test-strategist');
  const ds = await dataset('test-strategist', [{
    case_id: 'UI-IMP-1', title: 'mejora', kind: 'POSITIVE', input: {},
    expected: { required_terms: ['M36-UI-CANDIDATE'] }, acceptance_criteria: ['Incluir M36-UI-CANDIDATE'],
  }]);
  await run('test-strategist', version.version, ds.dataset_id);
  const proposal = await api(harness.api, 'POST', `${BASE}/proposals`, {
    token: harness.api.tokens.lead,
    body: { agent_id: 'test-strategist', version: version.version, dataset_id: ds.dataset_id },
  });
  expect(proposal.status, proposal.text).toBe(201);
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'agent-evaluation');
  await page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'test-strategist' }).click();
  await page.getByRole('table', { name: 'Propuestas de mejora' }).getByRole('button', { name: 'Evaluar' }).first().click();
  await expect(page.locator('.toast').filter({ hasText: 'Recomendacion:' })).toBeVisible();
});

test('6. viewer no ve acciones de escritura ni ejecucion', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'agent-evaluation');
  await page.getByRole('table', { name: 'Catalogo de agentes evaluables' }).locator('tbody tr').filter({ hasText: 'security-analyst' }).click();
  await expect(page.getByRole('button', { name: 'Registrar version actual' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Crear dataset' })).toHaveCount(0);
  await expect(page.getByText('Sin permiso agent-eval:run')).toBeVisible();
});
