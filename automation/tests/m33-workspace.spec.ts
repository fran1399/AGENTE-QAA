/**
 * M-33 - Workspace operativo integrado en el Dashboard M-32.
 *
 * Pruebas de UI contra API M-31 real sobre stores temporales aislados.
 */
import { test, expect } from '@playwright/test';

import { createM32Harness, goTo, login, seedMission, type M32Harness } from './m32-helpers.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let harness: M32Harness;

test.beforeEach(async () => {
  harness = await createM32Harness('workspace');
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

test('1. Workspace vacio muestra paneles y agentes sin inventar misiones', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible();
  await expect(page.getByText('Sin misiones', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Agentes del ecosistema' })).toBeVisible();
  await expect(page.getByRole('button', { name: /qa-lead/ })).toBeVisible();
});

test('2. crear mision desde Workspace no la ejecuta y actualiza lista y plan', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'workspace');
  await page.getByLabel('Objetivo').fill('Mision creada desde Workspace M-33');
  await page.getByLabel('Prioridad', { exact: true }).selectOption('HIGH');
  await page.getByRole('button', { name: 'Crear mision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Mision creada' })).toBeVisible();
  await expect(page.locator('.mission-item-title').first()).toContainText('MIS-');
  await expect(page.getByRole('heading', { name: /Mision MIS-/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Plan' })).toBeVisible();
  await expect(page.getByText('Crear no ejecuta: la ejecucion permanece en M-26/M-30.')).toBeVisible();
});

test('3. tarea: dependencias, presupuesto, evidencia, resultado, historial y operaciones', async ({ page }) => {
  await seedMission(harness, 'Mision para espacio de tareas');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await expect(page.getByRole('heading', { name: /Mision MIS-/ })).toBeVisible();
  const firstTask = page.getByRole('table', { name: 'Tareas de la mision' }).locator('tbody tr').first();
  await expect(firstTask).toBeVisible();
  await firstTask.click();
  await expect(page.getByRole('heading', { name: /Tarea / })).toBeVisible();
  for (const heading of ['Dependencias', 'Presupuesto', 'Evidencia', 'Resultado', 'Historial y errores', 'Operaciones']) {
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await page.getByText('Ver operaciones disponibles').click();
  await expect(page.locator('pre.code-block').filter({ hasText: 'M-26 no expone reintento de tarea por API' })).toBeVisible();
});

test('4. plan: dependencias y progreso visibles', async ({ page }) => {
  await seedMission(harness, 'Mision con dependencias');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await expect(page.getByRole('heading', { name: /Dependencias \(/ })).toBeVisible();
  await expect(page.getByRole('progressbar').first()).toBeVisible();
  await expect(page.getByText('Sin dependencias explicitas.')).toHaveCount(0);
});

test('5. pausa/reanudacion/reintento se muestran deshabilitados con razon real', async ({ page }) => {
  await seedMission(harness, 'Mision para operaciones');
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'workspace');
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reanudar' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeDisabled();
  await expect(page.locator('#pausar-reason')).toHaveText('M-26 no define estado PAUSED ni operacion de pausa');
});

test('6. cancelacion de mision desde Workspace respeta confirmacion y estado real', async ({ page }) => {
  const missionId = await seedMission(harness, 'Mision para cancelar en Workspace');
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'workspace');
  await expect(page.getByRole('button', { name: 'Cancelar mision' })).toBeEnabled();
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'prompt') void dialog.accept('cancelacion workspace');
    else void dialog.accept();
  });
  await page.getByRole('button', { name: 'Cancelar mision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Mision cancelada' })).toBeVisible();
  await expect(page.locator('.mission-item').filter({ hasText: missionId })).toContainText('CANCELLED');
});

test('7. actividad SSE del Workspace recibe eventos M-29 de la mision', async ({ page }) => {
  const missionId = await seedMission(harness, 'Mision SSE Workspace');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await page.getByRole('tab', { name: 'Actividad' }).click();
  await page.getByRole('button', { name: 'Iniciar actividad en vivo' }).click();
  await expect(page.getByRole('button', { name: 'Detener stream' })).toBeEnabled({ timeout: 5000 });
  const project = harness.api.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'LIVE_MISSION_EVENT', source: 'm33-test',
    severity: 'INFO', status: 'RUNNING', mission_id: missionId, metadata: { live: true },
  } as never);
  await expect(page.locator('.activity-list').getByText('LIVE_MISSION_EVENT', { exact: true })).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: 'Detener stream' }).click();
  await expect(page.getByText('SSE detenido')).toBeVisible();
});

test('8. pestañas archivos, aprobaciones y resultados conservan estados honestos', async ({ page }) => {
  await seedMission(harness, 'Mision para paneles');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await page.getByRole('tab', { name: /Archivos/ }).click();
  await expect(page.getByRole('heading', { name: 'Archivos y evidencias' })).toBeVisible();
  await expect(page.getByText('Sin archivos de evidencia persistidos.')).toBeVisible();
  await page.getByRole('tab', { name: /Aprobaciones/ }).click();
  await expect(page.getByRole('heading', { name: 'Aprobaciones humanas' })).toBeVisible();
  await expect(page.getByText('Sin aprobaciones.')).toBeVisible();
  await page.getByRole('tab', { name: 'Resultados' }).click();
  await expect(page.getByRole('heading', { name: 'Resultados de la mision' })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: 'No se infiere APP_BUG' })).toBeVisible();
});

test('9. panel de agentes: detalle real con permisos, skills, tareas e historial', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await page.getByRole('button', { name: /qa-lead/ }).click();
  await expect(page.getByText('Ver permisos')).toBeVisible();
  await expect(page.getByText('Ver tareas')).toBeVisible();
  await expect(page.getByText('Ver historial')).toBeVisible();
  await expect(page.locator('.agent-detail').getByText('qa-lead').first()).toBeVisible();
});

test('10. permisos y aislamiento: viewer no crea y otra key solo ve su proyecto', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'workspace');
  await expect(page.getByRole('button', { name: 'Crear mision' })).toHaveCount(0);
  await expect(page.getByLabel('Proyecto activo')).toHaveValue('PROJ-API');
  await page.getByRole('button', { name: 'Salir' }).click();
  await page.getByLabel('API key').fill(harness.api.tokens.other);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await goTo(page, 'workspace');
  await expect(page.getByLabel('Proyecto activo')).toHaveValue('PROJ-OTHER');
  await expect(page.getByText('PROJ-API')).toHaveCount(0);
  await expect(page.getByText('Sin misiones', { exact: true })).toBeVisible();
});
