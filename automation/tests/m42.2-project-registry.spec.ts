/** M-42.2 - Registro dinamico de proyectos sobre M-10 + API M-31. */
import { test, expect } from '@playwright/test';
import { deleteProject } from '../runner/project-context.js';
import { QaApiServices } from '../api/api-services.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const V1 = '/api/v1';
let harness: M32Harness;
const created: string[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);
test.beforeEach(async () => { harness = await createM32Harness('m422'); });
test.afterEach(async () => {
  while (created.length) { try { deleteProject(created.pop()!); } catch { /* best effort */ } }
  if (harness) await harness.cleanup();
});

function newId(): string { const id = `PROJ-M422-${Date.now()}-${Math.floor(Math.random() * 1000)}`; created.push(id); return id; }

async function create(id: string, name = 'Proyecto M422'): Promise<any> {
  const res = await api(harness.api, 'POST', `${V1}/projects`, { token: harness.api.tokens.admin, body: { project_id: id, name, description: 'creado en test M42.2' } });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

test('1. crear, consultar, editar y archivar proyecto sin borrar historial', async () => {
  const id = newId();
  const project = await create(id);
  expect(project.project_id).toBe(id);
  expect(project.status).toBe('ACTIVE');
  const list = await api(harness.api, 'GET', `${V1}/projects`, { token: harness.api.tokens.admin });
  expect((list.json.data as Array<Record<string, unknown>>).some((p) => p.project_id === id)).toBe(true);
  const edited = await api(harness.api, 'POST', `${V1}/projects/${id}/update`, { token: harness.api.tokens.admin, body: { name: 'M422 Editado' } });
  expect(edited.status, edited.text).toBe(200);
  expect(edited.json.data.name).toBe('M422 Editado');
  const archived = await api(harness.api, 'POST', `${V1}/projects/${id}/archive`, { token: harness.api.tokens.admin, body: {} });
  expect(archived.status, archived.text).toBe(200);
  expect(archived.json.data.status).toBe('ARCHIVED');
  const after = await api(harness.api, 'GET', `${V1}/projects/${id}`, { token: harness.api.tokens.admin });
  expect(after.status).toBe(200);
  expect(after.json.data.project.status).toBe('ARCHIVED');
});

test('2. el registro dinamico sobrevive a una nueva instancia de servicios', async () => {
  const id = newId();
  await create(id, 'Persistente M422');
  await api(harness.api, 'POST', `${V1}/projects/${id}/archive`, { token: harness.api.tokens.admin, body: {} });
  const reloaded = new QaApiServices({
    repoRoot: process.cwd(),
    rootDir: harness.api.config.root_dir,
    projects: harness.api.config.projects,
    pipeline: harness.api.pipeline,
  });
  const config = reloaded.projectConfig(id);
  expect(config).toBeTruthy();
  expect(config?.name).toBe('Persistente M422');
  expect(config?.status).toBe('ARCHIVED');
});

test('3. aplicaciones y entornos del proyecto dinamico persisten al archivar y quedan aislados', async () => {
  const id = newId();
  await create(id, 'Proyecto con app');
  const app = await api(harness.api, 'POST', `${V1}/projects/${id}/visual-catalog/applications`, { token: harness.api.tokens.admin, body: { name: 'App M422', base_url: 'https://app.example.com' } });
  expect(app.status, app.text).toBe(200);
  const env = await api(harness.api, 'POST', `${V1}/projects/${id}/visual-catalog/environments`, { token: harness.api.tokens.admin, body: { application_id: app.json.data.application_id, name: 'QA', base_url: 'https://qa.example.com' } });
  expect(env.status, env.text).toBe(200);
  await api(harness.api, 'POST', `${V1}/projects/${id}/archive`, { token: harness.api.tokens.admin, body: {} });
  const catalog = await api(harness.api, 'GET', `${V1}/projects/${id}/visual-catalog`, { token: harness.api.tokens.admin });
  expect(catalog.json.data.applications).toHaveLength(1);
  expect(catalog.json.data.environments).toHaveLength(1);
  const other = await api(harness.api, 'GET', `${V1}/projects/PROJ-API/visual-catalog`, { token: harness.api.tokens.admin });
  expect(other.json.data.applications.some((a: Record<string, unknown>) => a.name === 'App M422')).toBe(false);
});

test('4. permisos: solo project:manage crea/edita/archiva', async () => {
  const id = newId();
  const body = { project_id: id, name: 'Permisos M422' };
  for (const token of [harness.api.tokens.viewer, harness.api.tokens.tester, harness.api.tokens.lead]) {
    const denied = await api(harness.api, 'POST', `${V1}/projects`, { token, body });
    expect(denied.status).toBe(403);
  }
  const allowed = await api(harness.api, 'POST', `${V1}/projects`, { token: harness.api.tokens.admin, body });
  expect(allowed.status).toBe(201);
});

test('5. validacion: ID invalido y proyecto duplicado', async () => {
  const invalid = await api(harness.api, 'POST', `${V1}/projects`, { token: harness.api.tokens.admin, body: { project_id: 'x', name: 'x' } });
  expect(invalid.status).toBe(400);
  const id = newId();
  await create(id);
  const duplicate = await api(harness.api, 'POST', `${V1}/projects`, { token: harness.api.tokens.admin, body: { project_id: id, name: 'Duplicado' } });
  expect(duplicate.status).toBe(409);
});

test('6. UI Chromium: crear, activar, editar y archivar proyecto', async ({ page }) => {
  const id = newId();
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'projects');
  await page.getByLabel('Project ID').fill(id);
  await page.getByLabel('Nombre', { exact: true }).fill('UI M422');
  await page.getByLabel('Descripcion').fill('proyecto desde Chrome');
  await page.getByRole('button', { name: 'Crear proyecto' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Proyecto creado' })).toBeVisible();
  const row = page.getByRole('table', { name: 'Proyectos autorizados' }).locator('tbody tr').filter({ hasText: id });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Activar' }).click();
  await expect(page.getByLabel('Proyecto activo')).toHaveValue(id);
  page.once('dialog', (dialog) => void dialog.accept('UI M422 Editado'));
  await row.getByRole('button', { name: 'Editar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Proyecto actualizado' })).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('table', { name: 'Proyectos autorizados' }).locator('tbody tr').filter({ hasText: id }).getByRole('button', { name: 'Archivar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Proyecto archivado' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Proyectos autorizados' }).locator('tbody tr').filter({ hasText: id })).toContainText('ARCHIVED');
});
