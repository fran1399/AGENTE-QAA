/** M-42.1 - Gestion visual de aplicaciones y entornos. */
import { test, expect } from '@playwright/test';
import { join } from 'node:path';

import { VisualCatalogService } from '../catalog/visual-catalog.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const V1 = '/api/v1';
const BASE = `${V1}/projects/PROJ-API/visual-catalog`;
let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.beforeEach(async () => { harness = await createM32Harness('m421'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function createApp(name = 'Portal QA', url = 'https://qa.example.com'): Promise<any> {
  const res = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.admin, body: { name, base_url: url, description: 'app de prueba' } });
  expect(res.status, res.text).toBe(200);
  return res.json.data;
}

test('1. crear, editar, listar y persistir aplicacion', async () => {
  const app = await createApp();
  expect(app.status).toBe('ACTIVE');
  const edited = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.admin, body: { application_id: app.application_id, name: 'Portal QA 2', base_url: 'https://qa2.example.com' } });
  expect(edited.status, edited.text).toBe(200);
  expect(edited.json.data.name).toBe('Portal QA 2');
  const list = await api(harness.api, 'GET', BASE, { token: harness.api.tokens.viewer });
  expect(list.json.data.applications).toHaveLength(1);
  const reopened = new VisualCatalogService({ rootDir: join(harness.api.project.data_root, 'visual-catalog'), projectId: 'PROJ-API' });
  expect(reopened.getApplication(app.application_id).name).toBe('Portal QA 2');
});

test('2. validaciones: nombre duplicado y URL invalida', async () => {
  await createApp('Duplicada');
  const duplicate = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.admin, body: { name: 'duplicada' } });
  expect(duplicate.status).toBe(409);
  const invalid = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.admin, body: { name: 'Otra', base_url: 'ftp://invalida' } });
  expect(invalid.status).toBe(400);
});

test('3. entornos: crear, desactivar y cascada al archivar aplicacion', async () => {
  const app = await createApp();
  const env = await api(harness.api, 'POST', `${BASE}/environments`, { token: harness.api.tokens.admin, body: { application_id: app.application_id, name: 'Staging', base_url: 'https://staging.qa.example.com' } });
  expect(env.status, env.text).toBe(200);
  const off = await api(harness.api, 'POST', `${BASE}/environments/${env.json.data.environment_id}/toggle`, { token: harness.api.tokens.admin, body: { active: false } });
  expect(off.json.data.status).toBe('INACTIVE');
  await api(harness.api, 'POST', `${BASE}/applications/${app.application_id}/archive`, { token: harness.api.tokens.admin, body: {} });
  const list = await api(harness.api, 'GET', BASE, { token: harness.api.tokens.admin });
  expect(list.json.data.environments[0].status).toBe('INACTIVE');
  const newEnv = await api(harness.api, 'POST', `${BASE}/environments`, { token: harness.api.tokens.admin, body: { application_id: app.application_id, name: 'Prod' } });
  expect(newEnv.status).toBe(409);
});

test('4. aislamiento y permisos: viewer lee, lead no administra, admin escribe', async () => {
  const viewerRead = await api(harness.api, 'GET', BASE, { token: harness.api.tokens.viewer });
  expect(viewerRead.status).toBe(200);
  const viewerWrite = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.viewer, body: { name: 'No' } });
  expect(viewerWrite.status).toBe(403);
  const leadWrite = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.lead, body: { name: 'No' } });
  expect(leadWrite.status).toBe(403);
  const adminWrite = await api(harness.api, 'POST', `${BASE}/applications`, { token: harness.api.tokens.admin, body: { name: 'Si' } });
  expect(adminWrite.status).toBe(200);
  const other = await api(harness.api, 'GET', `${V1}/projects/PROJ-OTHER/visual-catalog`, { token: harness.api.tokens.admin });
  expect(other.json.data.applications).toEqual([]);
});

test('5. UI Chromium: crear aplicacion y entorno', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'applications');
  await page.getByLabel('Nombre de aplicacion').fill('UI App');
  await page.getByLabel('URL base', { exact: true }).fill('https://ui.example.com');
  await page.getByRole('button', { name: 'Guardar aplicacion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Aplicacion guardada' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Aplicaciones objetivo' }).locator('tbody tr').filter({ hasText: 'UI App' })).toBeVisible();
  await page.getByLabel('Aplicacion', { exact: true }).selectOption({ label: 'UI App' });
  await page.getByLabel('Nombre de entorno').fill('QA UI');
  await page.getByLabel('URL del entorno', { exact: true }).fill('https://qa.ui.example.com');
  await page.getByRole('button', { name: 'Guardar entorno' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Entorno guardado' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Entornos' }).locator('tbody tr').filter({ hasText: 'QA UI' })).toBeVisible();
});

test('6. UI Chromium: viewer no ve formularios ni acciones de escritura', async ({ page }) => {
  await createApp('App Visible');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'applications');
  await expect(page.getByRole('table', { name: 'Aplicaciones objetivo' }).locator('tbody tr').filter({ hasText: 'App Visible' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar aplicacion' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Guardar entorno' })).toHaveCount(0);
});
