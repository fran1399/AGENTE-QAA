/** M-42.4 - Insights de calidad, evidencias, operaciones autonomas y supervision de agentes. */
import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { api, REPO_ROOT } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';
import { reservePort } from './port-lock.js';

const V1 = '/api/v1';
const DEMO_SPEC = 'automation/specs/demo-web/site.spec.ts';
const SCREENS = join(REPO_ROOT, 'automation', '.artifacts', 'm42.4', 'screens');
let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.beforeEach(async () => { harness = await createM32Harness('m424', { pipelineExecutor: null }); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

interface DemoServer { url: string; stop: () => void }

async function startDemoServer(): Promise<DemoServer> {
  const reservation = await reservePort();
  const { port } = reservation;
  const child: ChildProcess = spawn(process.execPath, ['automation/scripts/serve-demo.mjs', String(port)], {
    cwd: REPO_ROOT,
    stdio: 'ignore',
    windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const res = await fetch(`${url}/`);
      if (res.ok) break;
    } catch { /* aun no */ }
    if (Date.now() > deadline) {
      child.kill();
      reservation.release();
      throw new Error('demo server no respondio a tiempo');
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, stop: () => { child.kill(); reservation.release(); } };
}

async function assertOk(res: { status: number; text: string }, status = 200): Promise<any> {
  expect(res.status, res.text).toBe(status);
  return (res as any).json.data;
}

/** Siembra app+entorno+suite+caso ejecutable y lo ejecuta de verdad (M-27). */
async function seedRealExecution(demoUrl: string, prefix: string): Promise<{
  app: any; env: any; suite: any; testCase: any; execution: any;
}> {
  const app = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/visual-catalog/applications`, {
    token: harness.api.tokens.admin,
    body: { name: `App ${prefix}`, base_url: demoUrl },
  }));
  const env = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/visual-catalog/environments`, {
    token: harness.api.tokens.admin,
    body: { application_id: app.application_id, name: 'Local', base_url: demoUrl },
  }));
  const suite = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites`, {
    token: harness.api.tokens.admin,
    body: { name: `Suite ${prefix}`, application_id: app.application_id, environment_id: env.environment_id },
  }));
  const testCase = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-cases`, {
    token: harness.api.tokens.admin,
    body: {
      suite_id: suite.suite_id,
      name: 'Home visible',
      objective: 'Verificar Home de la demo',
      preconditions: 'Demo disponible',
      steps: 'Ir a la Home\nVerificar heading y catalogo',
      expected_result: 'Heading Demo Store QA y catalogo visibles',
      priority: 'HIGH',
      type: 'E2E',
      spec: DEMO_SPEC,
      test_name: 'home renders the product catalog',
    },
  }));
  const execution = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, {
    token: harness.api.tokens.tester,
    body: { application_id: app.application_id, environment_id: env.environment_id },
  }), 201);
  expect(execution.result_status, JSON.stringify(execution)).toBe('PASS');
  return { app, env, suite, testCase, execution };
}

test('1. API insights: rollups por suite/aplicacion/entorno, cobertura, tendencias, aislamiento y permisos', async () => {
  test.setTimeout(360_000);
  const demo = await startDemoServer();
  try {
    const { app, env, suite, execution } = await seedRealExecution(demo.url, 'insights');

    const insights = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/insights`, { token: harness.api.tokens.viewer }));
    expect(insights.project_id).toBe('PROJ-API');
    expect(insights.totals.executions).toBeGreaterThanOrEqual(1);
    expect(insights.totals.by_result_status.PASS).toBeGreaterThanOrEqual(1);
    expect(insights.totals.by_case_status.PASS).toBeGreaterThanOrEqual(1);
    expect(insights.totals.durations.count).toBeGreaterThanOrEqual(1);
    expect(typeof insights.totals.durations.avg_ms).toBe('number');

    const suiteRow = insights.by_suite.find((r: any) => r.suite_id === suite.suite_id);
    expect(suiteRow, 'fila de suite en insights').toBeTruthy();
    expect(suiteRow.application_id).toBe(app.application_id);
    expect(suiteRow.environment_id).toBe(env.environment_id);
    expect(suiteRow.executions).toBeGreaterThanOrEqual(1);
    expect(suiteRow.cases.PASS).toBeGreaterThanOrEqual(1);
    expect(suiteRow.last_execution_status).toBe('PASS');
    expect(suiteRow.last_execution_id).toBe(execution.execution_id);
    expect(typeof suiteRow.avg_duration_ms).toBe('number');

    const appRow = insights.by_application.find((r: any) => r.application_id === app.application_id);
    expect(appRow).toBeTruthy();
    expect(appRow.application_name).toBe(`App insights`);
    const envRow = insights.by_environment.find((r: any) => r.environment_id === env.environment_id);
    expect(envRow).toBeTruthy();
    expect(envRow.environment_name).toBe('Local');

    expect(insights.coverage.registered_cases).toBeGreaterThanOrEqual(1);
    expect(insights.coverage.executed_registered_cases).toBeGreaterThanOrEqual(1);
    expect(typeof insights.coverage.percent).toBe('number');
    expect(insights.recent_executions[0].execution_id).toBe(execution.execution_id);
    expect(insights.recent_executions[0].application_id).toBe(app.application_id);
    expect(insights.recent_executions[0].environment_id).toBe(env.environment_id);
    expect(insights.metrics.data_sufficiency).toBeTruthy();
    expect(Array.isArray(insights.trends.points)).toBe(true);
    expect(Array.isArray(insights.flakiness)).toBe(true);

    const other = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/insights`, { token: harness.api.tokens.admin }));
    expect(other.totals.executions).toBe(0);
    expect(other.by_suite).toEqual([]);
    expect(other.recent_executions).toEqual([]);

    const viewerCross = await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/insights`, { token: harness.api.tokens.viewer });
    expect(viewerCross.status).toBe(403);
    const noProjects = await api(harness.api, 'GET', `${V1}/projects/PROJ-API/insights`, { token: harness.api.tokens.noProjects });
    expect(noProjects.status).toBe(403);
  } finally {
    demo.stop();
  }
});

test('2. UI Chromium: dashboard de calidad, filtros, evidencias con descarga y persistencia tras recarga', async ({ page }) => {
  test.setTimeout(360_000);
  mkdirSync(SCREENS, { recursive: true });
  const demo = await startDemoServer();
  try {
    const { suite, execution } = await seedRealExecution(demo.url, 'ui');
    await login(page, harness, harness.api.tokens.admin);
    await goTo(page, 'insights');
    await expect(page.getByRole('table', { name: 'Resultados por suite' }).locator('tbody tr').filter({ hasText: 'Suite ui' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Ejecuciones recientes' }).locator('tbody tr').filter({ hasText: execution.execution_id })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '01-quality-dashboard.png'), fullPage: true });

    await page.getByLabel('Filtrar por suite').selectOption(suite.suite_id);
    await expect(page.getByRole('table', { name: 'Ejecuciones recientes' }).locator('tbody tr').filter({ hasText: execution.execution_id })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '02-insights-filtered.png'), fullPage: true });

    const recentRow = page.getByRole('table', { name: 'Ejecuciones recientes' }).locator('tbody tr').filter({ hasText: execution.execution_id });
    await recentRow.getByRole('button', { name: 'Ver detalle' }).click();
    await expect(page.getByRole('table', { name: 'Evidencias de la ejecucion' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('table', { name: 'Casos ejecutados' })).toContainText('PASS');
    await page.screenshot({ path: join(SCREENS, '03-evidence-center.png'), fullPage: true });

    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
    await page.getByRole('table', { name: 'Evidencias de la ejecucion' }).getByRole('button', { name: 'Descargar' }).first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.[a-z0-9]+$/i);
    const path = await download.path();
    expect(path).toBeTruthy();
    expect(statSync(path!).size).toBeGreaterThan(0);

    await page.reload();
    await login(page, harness, harness.api.tokens.admin);
    await goTo(page, 'insights');
    await expect(page.getByRole('table', { name: 'Resultados por suite' }).locator('tbody tr').filter({ hasText: 'Suite ui' })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '04-insights-after-reload.png'), fullPage: true });
  } finally {
    demo.stop();
  }
});

test('3. UI Chromium: objetivo autonomo para qa-lead con especialistas, seguimiento en vivo y persistencia', async ({ page }) => {
  test.setTimeout(900_000);
  mkdirSync(SCREENS, { recursive: true });
  const tasks = [
    {
      task_id: 'm424-task-1',
      objective: 'Coordina el objetivo y resume el plan en una frase. NO uses herramientas ni subagentes; responde solo el JSON del contrato con blocked=false.',
      work_type: 'COORDINATION',
      inputs: { demo: true },
      required_evidence: ['LOG'],
      execution_limit_ms: 120_000,
    },
    {
      task_id: 'm424-task-2',
      objective: 'A partir del resultado de qa-lead, propone tres verificaciones concretas. NO uses herramientas; responde solo el JSON del contrato. Si hay gaps, ponlos en findings y usa blocked=false.',
      work_type: 'DESIGN',
      depends_on: ['m424-task-1'],
      inputs: { source: 'm42.4' },
      required_evidence: ['LOG'],
      execution_limit_ms: 120_000,
    },
    {
      task_id: 'm424-task-3',
      objective: 'Revisa las tres verificaciones recibidas: marca gaps en findings. NO uses herramientas; responde solo el JSON del contrato con blocked=false. No confirmes defectos sin evidencia.',
      work_type: 'REVIEW',
      depends_on: ['m424-task-2'],
      inputs: { source: 'm42.4' },
      required_evidence: ['LOG'],
      execution_limit_ms: 120_000,
    },
  ];

  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'control-center');
  await page.getByRole('tab', { name: 'Autonomo' }).click();
  await page.getByLabel('Objetivo').fill('M42.4: coordinar un analisis pequeno y revisar su evidencia');
  await page.getByLabel('Tareas delegadas (JSON opcional)').fill(JSON.stringify(tasks, null, 2));
  await page.screenshot({ path: join(SCREENS, '05-autonomous-configuration.png'), fullPage: true });

  await page.getByRole('button', { name: 'Crear plan M26 y lanzar qa-lead' }).click();
  const tracking = page.locator('#mission-tracking');
  await expect(tracking.getByText('Seguimiento de la mision')).toBeVisible({ timeout: 60_000 });
  await expect(tracking).toContainText('qa-lead', { timeout: 60_000 });
  await page.screenshot({ path: join(SCREENS, '06-autonomous-tracking.png'), fullPage: true });

  const missionId = (await tracking.locator('.detail-actions code').first().textContent())?.trim() ?? '';
  expect(missionId).toMatch(/^MIS-/);

  await expect(tracking.getByText('Mision en estado terminal; el detalle completo (actividad SSE, archivos y aprobaciones) esta en Workspace.')).toBeVisible({ timeout: 600_000 });
  await expect(tracking).toContainText('COMPLETED');
  await expect(tracking.getByText('Resultado consolidado')).toBeVisible();
  await page.screenshot({ path: join(SCREENS, '07-autonomous-result.png'), fullPage: true });

  // Persistencia tras recarga: la mision sigue en Misiones (token en memoria => re-login).
  await page.reload();
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'missions');
  await expect(page.getByRole('table', { name: 'Misiones del proyecto' }).locator('tbody tr').filter({ hasText: missionId })).toBeVisible();
  await page.screenshot({ path: join(SCREENS, '08-autonomous-after-reload.png'), fullPage: true });
});

test('4. UI Chromium: supervision de agente con tareas runtime, salida y cancelacion si aplica', async ({ page }) => {
  test.setTimeout(300_000);
  mkdirSync(SCREENS, { recursive: true });

  // Ejecutable opencode de prueba para evitar dependencia externa en entornos CI.
  // Devuelve un contrato de agente válido y termina con código 0.
  const isWin = process.platform === 'win32';
  const binDir = join(REPO_ROOT, 'automation', '.artifacts', 'm424');
  mkdirSync(binDir, { recursive: true });
  const fakeJs = join(binDir, 'fake-opencode.js');
  writeFileSync(fakeJs, '#!/usr/bin/env node\nconsole.log(JSON.stringify({summary:"ok",findings:[],evidence:[],confidence:"HIGH",blocked:false}));\n');
  let fakeBin: string;
  if (isWin) {
    const fakeCmd = join(binDir, 'fake-opencode.cmd');
    writeFileSync(fakeCmd, '@echo off\nnode "%~dp0fake-opencode.js" %*\n');
    fakeBin = fakeCmd;
  } else {
    chmodSync(fakeJs, 0o755);
    fakeBin = fakeJs;
  }
  const originalOpenCodeBin = process.env.OPENCODE_BIN;
  process.env.OPENCODE_BIN = fakeBin;

  try {
    const started = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/agent-tasks`, {
      token: harness.api.tokens.admin,
      body: {
        agent_id: 'qa-lead',
        prompt: 'Responde solo el JSON de tu contrato con blocked=false y un resumen de una frase. NO uses herramientas ni subagentes.',
      },
    });
    expect([200, 201, 202], started.text).toContain(started.status);
    const taskId = String(started.json.data.task_id);

    await login(page, harness, harness.api.tokens.admin);
    await goTo(page, 'agents');
    const agentCard = page.locator('[data-agent-id="qa-lead"]');
    await expect(agentCard).toBeVisible();
    await agentCard.getByRole('button', { name: 'Ver detalle' }).click();
    await page.getByRole('tab', { name: 'Actividad' }).click();
    await expect(page.getByRole('table', { name: 'Tareas en runtime OpenCode' })).toBeVisible({ timeout: 30_000 });
    const runtimeRow = page.getByRole('table', { name: 'Tareas en runtime OpenCode' }).locator('tbody tr').filter({ hasText: taskId });
    await expect(runtimeRow).toBeVisible({ timeout: 30_000 });

    await runtimeRow.getByRole('button', { name: 'Ver salida' }).click();
    await expect(page.getByText(`Salida · ${taskId}`)).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '09-agent-supervision.png'), fullPage: true });

    const cancel = runtimeRow.getByRole('button', { name: 'Cancelar' });
    if (await cancel.isVisible().catch(() => false)) {
      page.once('dialog', (dialog) => void dialog.accept());
      await cancel.click();
      await expect(page.locator('.toast').filter({ hasText: 'Cancelacion solicitada' }).first()).toBeVisible({ timeout: 30_000 });
    } else {
      // Validar estado canónico mediante la API (respeta presentación localizada de la UI).
      const taskRes = await api(harness.api, 'GET', `${V1}/projects/PROJ-API/agent-tasks/${taskId}`, {
        token: harness.api.tokens.admin,
      });
      expect(['COMPLETED', 'FAILED', 'CANCELLED']).toContain(taskRes.json.data.state);
    }
  } finally {
    // Restaurar OPENCODE_BIN a su valor original (o eliminarlo si no existía).
    if (originalOpenCodeBin === undefined) {
      delete process.env.OPENCODE_BIN;
    } else {
      process.env.OPENCODE_BIN = originalOpenCodeBin;
    }
    // Limpiar archivos y directorio temporal creados por este test.
    try {
      rmSync(binDir, { recursive: true, force: true });
    } catch {
      /* limpieza best-effort; no falla el test por errores de limpieza */
    }
  }
});
