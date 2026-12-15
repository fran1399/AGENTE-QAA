/** M-41 - Control Center: runtime real de agentes, permisos e historial. */
import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentRuntimeTaskExecutor } from '../agents/agent-runtime-executor.js';
import type { AgentRuntimeService, AgentTaskRecord } from '../agents/agent-runtime.js';
import type { Mission, MissionTask } from '../orchestration/mission-contracts.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM32Harness('m41'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

test('1. permisos y validacion del runtime de agentes', async () => {
  const viewer = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/agent-tasks', {
    token: harness.api.tokens.viewer,
    body: { agent_id: 'test-designer', prompt: 'hola' },
  });
  expect(viewer.status).toBe(403);
  const invalid = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/agent-tasks', {
    token: harness.api.tokens.tester,
    body: { agent_id: 'no-existe', prompt: 'hola' },
  });
  expect(invalid.status).toBe(404);
});

test('2. modo manual web ejecuta el agente real y persiste historial', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'control-center');
  await expect(page.getByRole('heading', { level: 1, name: 'Centro de control' })).toBeVisible();
  await page.getByLabel('Agente', { exact: true }).selectOption('test-designer');
  await page.getByLabel('Prompt').fill('Responde solo con M41-OK. No uses herramientas.');
  await page.getByRole('button', { name: 'Enviar al agente' }).click();
  const row = page.getByRole('table', { name: 'Tareas de agentes' }).locator('tbody tr').first();
  await expect(row).toBeVisible();
  const taskId = (await row.locator('code').first().textContent())!.trim();
  await expect(row).toContainText('COMPLETED', { timeout: 120_000 });
  await row.click();
  await expect(page.locator('.detail-host').getByText(/M41-OK/).first()).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'control-center');
  await expect(page.getByRole('table', { name: 'Tareas de agentes' }).getByText(taskId)).toBeVisible();
});

test('3. modo visual navega a pantallas operativas reales', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'control-center');
  await page.getByRole('tab', { name: 'Visual' }).click();
  await expect(page.getByRole('heading', { name: 'Modo visual' })).toBeVisible();
  await page.getByRole('button', { name: 'Abrir ejecuciones' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ejecuciones QA' })).toBeVisible();
});

test('4. TaskExecutor M-26 captura salida real del runtime y escribe evidencia', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm411-executor-'));
  const finished: AgentTaskRecord = {
    task_id: 'AGT-TEST-1', project_id: 'PROJ-API', agent_id: 'test-designer', title: 'unit',
    prompt_redacted: '[redacted]', prompt_sha256: 'a'.repeat(64), state: 'COMPLETED',
    created_at: new Date().toISOString(), created_by: 'unit', started_at: new Date().toISOString(),
    ended_at: new Date().toISOString(), duration_ms: 5, exit_code: 0,
    output_text: JSON.stringify({ summary: 'RESULTADO-REAL-DEL-RUNTIME', findings: [], evidence: [], confidence: 'HIGH', blocked: false }), events: [], auto_approve: false,
  };
  const fakeRuntime = {
    start: () => finished,
    waitFor: async () => finished,
  } as unknown as AgentRuntimeService;
  try {
    const executor = new AgentRuntimeTaskExecutor(fakeRuntime, { evidenceDir: dir, actor: 'unit' });
    const task = {
      task_id: 't-1', mission_id: 'MIS-UNIT', objective: 'validar executor', work_type: 'DESIGN',
      status: 'RUNNING', assigned_agent: { agent_id: 'test-designer' }, inputs: {},
      expected_results: [], acceptance_criteria: ['evidencia'], required_evidence: ['LOG'],
      resource_locks: [], execution_limit_ms: 1000, max_attempts: 1, attempts: 1,
      delegation_depth: 0, depends_on: [], result: null, decided_by: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    } as unknown as MissionTask;
    const mission = { mission_id: 'MIS-UNIT', objective: 'unit' } as unknown as Mission;
    const result = await executor.execute(task, mission);
    expect(result.status).toBe('SUCCESS');
    expect(result.result_validated).toBe(true);
    expect(result.observed).toContain('RESULTADO-REAL-DEL-RUNTIME');
    expect(result.evidence).toHaveLength(1);
    const path = result.evidence[0].path_or_reference;
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('RESULTADO-REAL-DEL-RUNTIME');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});