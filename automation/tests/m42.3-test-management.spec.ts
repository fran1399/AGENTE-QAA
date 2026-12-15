/** M-42.3 - Suites/casos visuales + ejecucion real M-30/M-27 desde QANTERA. */
import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { TestManagementService } from '../catalog/test-management.js';
import { PipelineStore } from '../pipeline/index.js';
import { deleteProject } from '../runner/project-context.js';
import { api, REPO_ROOT } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';
import { reservePort } from './port-lock.js';

const V1 = '/api/v1';
const DEMO_SPEC = 'automation/specs/demo-web/site.spec.ts';
const SCREENS = join(REPO_ROOT, 'automation', '.artifacts', 'm42.3', 'screens');
let harness: M32Harness;
const createdProjects: string[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.beforeEach(async () => { harness = await createM32Harness('m423', { pipelineExecutor: null }); });
test.afterEach(async () => {
  while (createdProjects.length) { try { deleteProject(createdProjects.pop()!); } catch { /* best effort */ } }
  if (harness) await harness.cleanup();
});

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
  return {
    url,
    stop: () => { child.kill(); reservation.release(); },
  };
}

async function assertOk(res: { status: number; text: string }, status = 200): Promise<any> {
  expect(res.status, res.text).toBe(status);
  return (res as any).json.data;
}

async function createAppEnv(projectId: string, appName: string, url: string, envName = 'Local'): Promise<{ app: any; env: any }> {
  const app = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/visual-catalog/applications`, {
    token: harness.api.tokens.admin,
    body: { name: appName, base_url: url, description: 'app M42.3' },
  }));
  const env = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/visual-catalog/environments`, {
    token: harness.api.tokens.admin,
    body: { application_id: app.application_id, name: envName, base_url: url },
  }));
  return { app, env };
}

async function createSuite(projectId: string, name: string, appId?: string, envId?: string): Promise<any> {
  return assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/test-suites`, {
    token: harness.api.tokens.admin,
    body: {
      name,
      ...(appId ? { application_id: appId } : {}),
      ...(envId ? { environment_id: envId } : {}),
    },
  }));
}

async function createCase(projectId: string, body: Record<string, unknown>): Promise<any> {
  return assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/test-cases`, {
    token: harness.api.tokens.admin,
    body,
  }));
}

const executableCase = (suiteId: string, name: string, testName: string) => ({
  suite_id: suiteId,
  name,
  description: `${name} (descripcion)`,
  objective: `${name}: verificar comportamiento visible`,
  preconditions: 'Aplicacion demo disponible',
  steps: 'Ir a la Home\nVerificar el resultado esperado',
  expected_result: name === 'Home visible' ? 'Heading Demo Store QA y catalogo visibles' : 'Contador del carrito en 1',
  priority: 'HIGH',
  type: 'E2E',
  tags: 'm423,smoke',
  spec: DEMO_SPEC,
  test_name: testName,
});

test('1. API: CRUD suite/caso, duplicar, reordenar, toggle, archivar, validaciones y persistencia', async () => {
  const { app, env } = await createAppEnv('PROJ-API', 'Portal M423', 'https://portal.example.com');
  const other = await createAppEnv('PROJ-API', 'Otra App M423', 'https://otra.example.com', 'QA');
  const suiteBody = `${V1}/projects/PROJ-API/test-suites`;
  const suite = await createSuite('PROJ-API', 'Suite M423', app.application_id, env.environment_id);
  expect(suite.suite_id).toMatch(/^SUITE-/);
  expect(suite.status).toBe('ACTIVE');
  const duplicateSuite = await api(harness.api, 'POST', suiteBody, { token: harness.api.tokens.admin, body: { name: 'suite m423' } });
  expect(duplicateSuite.status).toBe(409);
  const badApp = await api(harness.api, 'POST', suiteBody, { token: harness.api.tokens.admin, body: { name: 'Suite X', application_id: 'APP-NOEXISTE' } });
  expect(badApp.status).toBe(404);
  const envMismatch = await api(harness.api, 'POST', suiteBody, {
    token: harness.api.tokens.admin,
    body: { name: 'Suite Y', application_id: app.application_id, environment_id: other.env.environment_id },
  });
  expect(envMismatch.status).toBe(409);
  const editedSuite = await assertOk(await api(harness.api, 'POST', suiteBody, {
    token: harness.api.tokens.admin,
    body: { suite_id: suite.suite_id, name: 'Suite M423 editada', description: 'editada' },
  }));
  expect(editedSuite.name).toBe('Suite M423 editada');

  const casesBase = `${V1}/projects/PROJ-API/test-cases`;
  const case1 = await createCase('PROJ-API', executableCase(suite.suite_id, 'Home visible', 'home renders the product catalog'));
  expect(case1.test_case_id).toMatch(/^TC-[\w.-]+$/);
  expect(case1.steps).toHaveLength(2);
  expect(case1.tags).toContain('smoke');
  const case2 = await createCase('PROJ-API', {
    suite_id: suite.suite_id, name: 'Caso documental', steps: ['Paso documental'], priority: 'LOW', type: 'MANUAL',
  });
  const copy = await assertOk(await api(harness.api, 'POST', `${casesBase}/${case2.test_case_id}/duplicate`, { token: harness.api.tokens.admin, body: {} }));
  expect(copy.test_case_id).not.toBe(case2.test_case_id);
  expect(copy.name).toContain('(copia)');

  const reordered = await assertOk(await api(harness.api, 'POST', `${suiteBody}/${suite.suite_id}/reorder-cases`, {
    token: harness.api.tokens.admin,
    body: { test_case_ids: [case2.test_case_id, copy.test_case_id, case1.test_case_id] },
  }));
  expect(reordered.map((c: any) => c.test_case_id)).toEqual([case2.test_case_id, copy.test_case_id, case1.test_case_id]);

  const editedCase = await assertOk(await api(harness.api, 'POST', casesBase, {
    token: harness.api.tokens.admin,
    body: { ...executableCase(suite.suite_id, 'Home visible editado', 'home renders the product catalog'), test_case_id: case1.test_case_id },
  }));
  expect(editedCase.name).toBe('Home visible editado');

  const noSteps = await api(harness.api, 'POST', casesBase, { token: harness.api.tokens.admin, body: { suite_id: suite.suite_id, name: 'Sin pasos', steps: '' } });
  expect(noSteps.status).toBe(400);
  const badPriority = await api(harness.api, 'POST', casesBase, {
    token: harness.api.tokens.admin,
    body: { suite_id: suite.suite_id, name: 'Prioridad mala', steps: 'Paso', priority: 'URGENT' },
  });
  expect(badPriority.status).toBe(400);
  const noSuite = await api(harness.api, 'POST', casesBase, {
    token: harness.api.tokens.admin,
    body: { suite_id: 'SUITE-NOEXISTE', name: 'Huerfano', steps: 'Paso' },
  });
  expect(noSuite.status).toBe(404);

  const toggled = await assertOk(await api(harness.api, 'POST', `${casesBase}/${case2.test_case_id}/toggle`, { token: harness.api.tokens.admin, body: { active: false } }));
  expect(toggled.status).toBe('INACTIVE');
  const suiteOff = await assertOk(await api(harness.api, 'POST', `${suiteBody}/${suite.suite_id}/toggle`, { token: harness.api.tokens.admin, body: { active: false } }));
  expect(suiteOff.status).toBe('INACTIVE');
  const caseInInactive = await api(harness.api, 'POST', casesBase, {
    token: harness.api.tokens.admin,
    body: { suite_id: suite.suite_id, name: 'No deberia', steps: 'Paso' },
  });
  expect(caseInInactive.status).toBe(409);
  await assertOk(await api(harness.api, 'POST', `${suiteBody}/${suite.suite_id}/toggle`, { token: harness.api.tokens.admin, body: { active: true } }));
  const archived = await assertOk(await api(harness.api, 'POST', `${suiteBody}/${suite.suite_id}/archive`, { token: harness.api.tokens.admin, body: {} }));
  expect(archived.status).toBe('ARCHIVED');
  const caseInArchived = await api(harness.api, 'POST', casesBase, {
    token: harness.api.tokens.admin,
    body: { suite_id: suite.suite_id, name: 'Tampoco', steps: 'Paso' },
  });
  expect(caseInArchived.status).toBe(409);

  // Persistencia en disco: nueva instancia del servicio sobre el mismo data root.
  const reopened = new TestManagementService({
    rootDir: join(harness.api.project.data_root, 'test-management'),
    projectId: 'PROJ-API',
    repoRoot: REPO_ROOT,
  });
  expect(reopened.getSuite(suite.suite_id).status).toBe('ARCHIVED');
  expect(reopened.getCase(case1.test_case_id).name).toBe('Home visible editado');
  expect(reopened.listCases(suite.suite_id).length).toBe(3);
});

test('2. aislamiento entre proyectos y permisos por rol', async () => {
  const suite = await createSuite('PROJ-API', 'Suite aislada M423');
  const otherList = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/test-suites`, { token: harness.api.tokens.admin }));
  expect(otherList.suites).toEqual([]);
  const cross = await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/test-suites/${suite.suite_id}`, { token: harness.api.tokens.admin });
  expect(cross.status).toBe(404);
  const viewerOther = await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/test-suites`, { token: harness.api.tokens.viewer });
  expect(viewerOther.status).toBe(403);
  const viewerRead = await api(harness.api, 'GET', `${V1}/projects/PROJ-API/test-suites`, { token: harness.api.tokens.viewer });
  expect(viewerRead.status).toBe(200);
  for (const token of [harness.api.tokens.viewer, harness.api.tokens.tester, harness.api.tokens.lead]) {
    const denied = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites`, { token, body: { name: 'No autorizada' } });
    expect(denied.status).toBe(403);
    const deniedCase = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-cases`, {
      token,
      body: { suite_id: suite.suite_id, name: 'No autorizado', steps: 'Paso' },
    });
    expect(deniedCase.status).toBe(403);
  }
  const viewerExecute = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, { token: harness.api.tokens.viewer, body: {} });
  expect(viewerExecute.status).toBe(403);
});

test('3. ejecucion real API M-30/M-27: suite ejecutable PASS con evidencias e historial', async () => {
  test.setTimeout(360_000);
  const demo = await startDemoServer();
  try {
    const { app, env } = await createAppEnv('PROJ-API', 'Demo M423', demo.url);
    const suite = await createSuite('PROJ-API', 'Suite ejecutable M423', app.application_id, env.environment_id);
    const case1 = await createCase('PROJ-API', executableCase(suite.suite_id, 'Home visible', 'home renders the product catalog'));
    const case2 = await createCase('PROJ-API', executableCase(suite.suite_id, 'Carrito', 'add to cart updates the counter'));
    const documentary = await createCase('PROJ-API', { suite_id: suite.suite_id, name: 'Documental', steps: 'Paso documental' });

    // Negativos de ejecucion: entorno de otra app y caso documental.
    const other = await createAppEnv('PROJ-API', 'Otra destino', 'https://otra.example.com', 'QA2');
    const mismatch = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, {
      token: harness.api.tokens.tester,
      body: { application_id: app.application_id, environment_id: other.env.environment_id },
    });
    expect(mismatch.status).toBe(400);
    const docOnly = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, {
      token: harness.api.tokens.tester,
      body: { application_id: app.application_id, environment_id: env.environment_id, test_case_ids: [documentary.test_case_id] },
    });
    expect(docOnly.status).toBe(400);

    const execution = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, {
      token: harness.api.tokens.tester,
      body: { application_id: app.application_id, environment_id: env.environment_id },
    }), 201);
    expect(execution.status, JSON.stringify(execution)).toBe('COMPLETED');
    expect(execution.result_status).toBe('PASS');
    expect(execution.suite_id).toBe(suite.suite_id);
    expect(execution.summary.executed).toBe(2);
    expect(execution.summary.passed).toBe(2);
    expect(execution.tests.map((t: any) => t.test_case_id).sort()).toEqual([case1.test_case_id, case2.test_case_id].sort());
    expect(execution.tests.every((t: any) => t.status === 'PASS')).toBe(true);

    const evidence = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/executions/${execution.execution_id}/evidence`, { token: harness.api.tokens.viewer }));
    expect(evidence.length).toBeGreaterThan(0);
    expect(evidence.every((e: any) => e.exists === true)).toBe(true);
    for (const item of evidence.slice(0, 8)) {
      expect(existsSync(resolve(REPO_ROOT, item.path)), `evidence exists: ${item.path}`).toBe(true);
    }
    const reports = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/executions/${execution.execution_id}/reports`, { token: harness.api.tokens.viewer }));
    expect(reports.reports.some((a: any) => a.type === 'runner_report_json' && a.exists)).toBe(true);
    expect(reports.reports.some((a: any) => a.type === 'junit')).toBe(true);

    const history = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/executions`, { token: harness.api.tokens.viewer }));
    expect(history.map((h: any) => h.execution_id)).toContain(execution.execution_id);

    // Persistencia: reabrir el store de pipeline desde disco.
    const reopened = new PipelineStore(join(harness.api.dir, 'pipeline'));
    expect(reopened.getResult('PROJ-API', execution.execution_id)?.status).toBe('PASS');

    const listed = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/test-suites`, { token: harness.api.tokens.viewer }));
    const enriched = listed.suites.find((s: any) => s.suite_id === suite.suite_id);
    expect(enriched.case_count).toBe(3);
    expect(enriched.executable_case_count).toBe(2);
    expect(enriched.last_execution_status).toBe('PASS');
  } finally {
    demo.stop();
  }
});

test('4. UI Chromium: proyecto dinamico, suite, dos casos, edicion, recarga, ejecucion real y evidencias', async ({ page }) => {
  test.setTimeout(420_000);
  mkdirSync(SCREENS, { recursive: true });
  const demo = await startDemoServer();
  const projectId = `PROJ-M423-${Date.now()}`;
  createdProjects.push(projectId);
  try {
    await assertOk(await api(harness.api, 'POST', `${V1}/projects`, {
      token: harness.api.tokens.admin,
      body: { project_id: projectId, name: 'Proyecto UI M423', description: 'proyecto dinamico M-42.3' },
    }), 201);

    await login(page, harness, harness.api.tokens.admin);
    await page.getByLabel('Proyecto activo').selectOption(projectId);
    await expect(page.getByLabel('Proyecto activo')).toHaveValue(projectId);

    await goTo(page, 'applications');
    await page.getByLabel('Nombre de aplicacion').fill('Demo UI M423');
    await page.getByLabel('URL base', { exact: true }).fill(demo.url);
    await page.getByRole('button', { name: 'Guardar aplicacion' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Aplicacion guardada' })).toBeVisible();
    await page.getByLabel('Aplicacion', { exact: true }).selectOption({ label: 'Demo UI M423' });
    await page.getByLabel('Nombre de entorno').fill('Local UI');
    await page.getByLabel('URL del entorno', { exact: true }).fill(demo.url);
    await page.getByRole('button', { name: 'Guardar entorno' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Entorno guardado' })).toBeVisible();

    await goTo(page, 'test-management');
    await expect(page.getByRole('table', { name: 'Suites de prueba' })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '01-suites-list.png'), fullPage: true });
    await page.getByLabel('Nombre de la suite').fill('Suite UI M423');
    await page.getByLabel('Aplicacion de la suite').selectOption({ label: 'Demo UI M423' });
    await page.getByLabel('Entorno de la suite').selectOption({ label: `Local UI (${demo.url})` });
    await page.screenshot({ path: join(SCREENS, '02-suite-creation-form.png'), fullPage: true });
    await page.getByRole('button', { name: 'Guardar suite' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Suite guardada' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Suites de prueba' }).locator('tbody tr').filter({ hasText: 'Suite UI M423' })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '03-suite-detail.png'), fullPage: true });

    const fillCase = async (name: string, testName: string, expected: string) => {
      await page.getByLabel('Nombre del caso').fill(name);
      await page.getByLabel('Objetivo').fill(`Verificar: ${name}`);
      await page.getByLabel('Precondiciones').fill('Aplicacion demo disponible');
      await page.getByLabel('Pasos (uno por linea)').fill('Ir a la Home\nVerificar el resultado esperado');
      await page.getByLabel('Resultado esperado').fill(expected);
      await page.getByLabel('Spec ejecutable (ruta en el repositorio)').fill(DEMO_SPEC);
      await page.getByLabel('Titulo exacto del test (test_name)').fill(testName);
      await page.getByRole('button', { name: 'Guardar caso' }).click();
      await expect(page.locator('.toast').filter({ hasText: 'Caso guardado' }).first()).toBeVisible();
    };
    await fillCase('Home UI', 'home renders the product catalog', 'Heading Demo Store QA y catalogo visibles');
    await fillCase('Carrito UI', 'add to cart updates the counter', 'Contador del carrito en 1');
    await expect(page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Carrito UI' })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '04-cases-management.png'), fullPage: true });

    const homeRow = page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Home UI' });
    await homeRow.getByRole('button', { name: 'Editar' }).click();
    await page.getByLabel('Nombre del caso').fill('Home UI editado');
    await page.screenshot({ path: join(SCREENS, '05-edit-case-form.png'), fullPage: true });
    await page.getByRole('button', { name: 'Guardar caso' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Caso guardado' }).first()).toBeVisible();
    await expect(page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Home UI editado' })).toBeVisible();

    // Persistencia tras recarga real (el token vive en memoria: re-login).
    await page.reload();
    await login(page, harness, harness.api.tokens.admin);
    await page.getByLabel('Proyecto activo').selectOption(projectId);
    await goTo(page, 'test-management');
    await expect(page.getByRole('table', { name: 'Suites de prueba' }).locator('tbody tr').filter({ hasText: 'Suite UI M423' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Home UI editado' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Carrito UI' })).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '06-after-reload-persistence.png'), fullPage: true });

    const suiteRow = page.getByRole('table', { name: 'Suites de prueba' }).locator('tbody tr').filter({ hasText: 'Suite UI M423' });
    await suiteRow.getByRole('button', { name: 'Ejecutar' }).click();
    await expect(page.getByText(/2 ejecutable\(s\)/)).toBeVisible();
    await page.screenshot({ path: join(SCREENS, '07-execution-configuration.png'), fullPage: true });

    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Iniciar ejecucion visual' }).click();
    await page.screenshot({ path: join(SCREENS, '08-execution-running.png'), fullPage: true }).catch(() => undefined);
    await expect(page.getByText('Resultado de la ultima ejecucion')).toBeVisible({ timeout: 300_000 });
    await expect(page.getByText(/Resultado real: PASS/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('table', { name: 'Suites de prueba' }).locator('tbody tr').filter({ hasText: 'Suite UI M423' })).toContainText('PASS');
    await page.screenshot({ path: join(SCREENS, '09-execution-result.png'), fullPage: true });

    await page.getByRole('button', { name: 'Ver evidencias' }).first().click();
    await expect(page.getByRole('table', { name: 'Evidencias de la ejecucion' })).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: join(SCREENS, '10-evidence.png'), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    // En mobile la sidebar esta cerrada: se navega por hash (mismo router).
    await page.evaluate(() => { window.location.hash = '#/overview'; });
    await page.waitForFunction(() => window.location.hash === '#/overview');
    await page.evaluate(() => { window.location.hash = '#/test-management'; });
    await page.waitForFunction(() => window.location.hash === '#/test-management');
    await expect(page.getByRole('table', { name: 'Suites de prueba' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: join(SCREENS, '11-mobile-390x844.png'), fullPage: true });
  } finally {
    demo.stop();
  }
});

test('5. UI Chromium: viewer solo lectura en Suites y casos', async ({ page }) => {
  const { app, env } = await createAppEnv('PROJ-API', 'App Viewer M423', 'https://viewer.example.com');
  const suite = await createSuite('PROJ-API', 'Suite Viewer M423', app.application_id, env.environment_id);
  await createCase('PROJ-API', { suite_id: suite.suite_id, name: 'Caso Viewer', steps: 'Paso visible' });
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'test-management');
  await expect(page.getByRole('table', { name: 'Suites de prueba' }).locator('tbody tr').filter({ hasText: 'Suite Viewer M423' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: 'Caso Viewer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar suite' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Guardar caso' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Iniciar ejecucion visual' })).toHaveCount(0);
});
