/**
 * M-55 - Arquitectura de agentes y Centro de Administracion de Agentes.
 *
 * Verifica: catalogo real, jerarquia de delegacion sin ciclos, permisos,
 * API M-31 y navegacion/administracion visual del Dashboard.
 * No simula un runtime LLM.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const EXPECTED_AGENTS = [
  'qa-lead', 'test-designer', 'risk-analyst', 'exploratory-qa', 'test-data', 'test-executor', 'bug-analyst', 'qa-reviewer',
  'requirements-analyst', 'test-strategist', 'api-test-designer', 'root-cause-analyst', 'security-analyst',
  'accessibility-specialist', 'performance-analyst', 'evidence-auditor',
];

function catalog() {
  return new OpenCodeAgentRegistry(process.cwd()).list();
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let harness: M32Harness;
test.beforeEach(async () => { harness = await createM32Harness('m55'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

test('1. catalogo: 16 agentes reales con nombres funcionales (sin identificadores M-XX)', () => {
  const agents = catalog();
  expect(agents.map((a) => a.agent_id).sort()).toEqual([...EXPECTED_AGENTS].sort());
  for (const agent of agents) {
    expect(agent.agent_id, agent.agent_id).not.toMatch(/^M-?\d+/);
    expect(agent.model.length, agent.agent_id).toBeGreaterThan(0);
  }
  expect(agents.filter((a) => a.mode === 'primary').map((a) => a.agent_id)).toEqual(['qa-lead']);
  expect(agents.filter((a) => a.mode === 'subagent')).toHaveLength(15);
});

test('2. jerarquia: qa-lead delega directamente en los 15 especialistas, sin ciclos', () => {
  const agents = catalog();
  const lead = agents.find((a) => a.agent_id === 'qa-lead')!;
  const specialists = agents.filter((a) => a.agent_id !== 'qa-lead').map((a) => a.agent_id).sort();
  expect(lead.delegates_to).toEqual(specialists);
  // Ningun especialista delega: la jerarquia tiene profundidad 1 y no puede tener ciclos.
  for (const specialist of agents.filter((a) => a.agent_id !== 'qa-lead')) {
    expect(specialist.delegates_to, specialist.agent_id).toEqual([]);
  }
  // Cada permiso subagent allow apunta a un agente real del catalogo.
  for (const perm of lead.permissions.filter((p) => p.action === 'subagent' && p.effect === 'allow')) {
    expect(EXPECTED_AGENTS, perm.resource).toContain(perm.resource);
  }
  expect(lead.permissions.some((p) => p.action === 'subagent' && p.resource === '*' && p.effect === 'deny')).toBe(true);
});

test('3. API M-31: el catalogo expone modelo, delegaciones y quien delega en cada agente', async () => {
  const res = await api(harness.api, 'GET', '/api/v1/projects/PROJ-API/agents', { token: harness.api.tokens.admin });
  expect(res.status).toBe(200);
  const agents = res.json.data as Array<Record<string, unknown>>;
  expect(agents).toHaveLength(16);
  const lead = agents.find((a) => a.agent_id === 'qa-lead')!;
  expect((lead.delegates_to as string[])).toHaveLength(15);
  expect((lead.delegated_by as string[])).toEqual([]);
  const reviewer = agents.find((a) => a.agent_id === 'qa-reviewer')!;
  expect((reviewer.delegated_by as string[])).toEqual(['qa-lead']);
  expect(String(reviewer.model).length).toBeGreaterThan(0);

  const detail = await api(harness.api, 'GET', '/api/v1/projects/PROJ-API/agents/qa-lead', { token: harness.api.tokens.admin });
  expect(detail.status).toBe(200);
  expect((detail.json.data.delegates_to as string[])).toHaveLength(15);
  expect(detail.json.data.can_delegate).toBe(true);
});

test('4. UI: la seccion Agentes muestra jerarquia, directorio con filtros y detalle por pestañas', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.locator('[data-nav-id="agents"]')).toBeVisible();
  await goTo(page, 'agents');

  await expect(page.getByRole('heading', { name: 'Agentes', level: 1 })).toBeVisible();
  await expect(page.getByText('Cómo se organizan')).toBeVisible();
  await expect(page.getByText('Directorio de agentes')).toBeVisible();
  await expect(page.locator('.agent-card')).toHaveCount(16);
  // Estadisticas reales: 16 agentes y 15 delegaciones directas.
  await expect(page.locator('.stat-grid').getByText('16', { exact: true })).toBeVisible();
  await expect(page.locator('.stat-grid').getByText('15', { exact: true }).first()).toBeVisible();

  // Filtro real por busqueda.
  await page.getByLabel('Buscar agentes').fill('qa-reviewer');
  await expect(page.locator('.agent-card')).toHaveCount(1);
  await page.getByLabel('Buscar agentes').fill('');

  const evidenceDir = join('qa', 'evidence', 'm55-agents');
  mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: join(evidenceDir, '01-agentes-directorio.png'), fullPage: true });

  // Abre el detalle real de qa-reviewer y recorre sus pestañas.
  await page.locator('[data-agent-id="qa-reviewer"]').getByRole('button', { name: 'Ver detalle' }).click();
  await expect(page.getByText('Agente qa-reviewer')).toBeVisible();
  await page.getByRole('tab', { name: 'Delegaciones' }).click();
  await expect(page.getByText('Recibe delegaciones de')).toBeVisible();
  await page.getByRole('tab', { name: 'Actividad' }).click();
  await expect(page.getByRole('table', { name: 'Tareas en runtime OpenCode' })).toBeVisible();
  await page.getByRole('tab', { name: 'Configuración avanzada' }).click();
  await expect(page.getByText('Permisos del agente')).toBeVisible();
  await page.screenshot({ path: join(evidenceDir, '02-detalle-qa-reviewer.png'), fullPage: true });

  // Navegacion a una seccion relacionada real.
  await page.getByRole('button', { name: 'Skills y MCP', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Skills y MCP', level: 1 })).toBeVisible();
});
