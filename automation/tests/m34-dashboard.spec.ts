/**
 * M-34 - Dashboard: administracion, seguridad, sesiones, API keys y politicas.
 */
import { test, expect } from '@playwright/test';

import { scanAccessibility } from '../runner/accessibility.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, seedMission, type M32Harness } from './m32-helpers.js';

const V1 = '/api/v1';
const PASSWORD = 'Password-12345';

let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => {
  harness = await createM32Harness('m34-ui', { enableSecurity: true });
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

async function createManagedUser(overrides: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const res = await api(harness.api, 'POST', `${V1}/admin/users`, {
    token: harness.api.tokens.admin,
    body: {
      username: 'usuario.ui',
      display_name: 'Usuario UI',
      password: PASSWORD,
      roles: ['tester'],
      project_scopes: ['PROJ-API'],
      ...overrides,
    },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

test('1. login por usuario/password desde el Dashboard M-34', async ({ page }) => {
  const user = await createManagedUser({ username: 'login.ui' });
  await page.goto(harness.pageUrl);
  await page.getByLabel('Metodo de acceso').selectOption('password');
  await page.getByLabel('Usuario').fill(user.username);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('navigation', { name: 'Navegacion principal' })).toBeVisible();
  await expect(page.locator('.user-chip')).toContainText('login.ui');
  await expect(page.locator('.user-chip')).toContainText('tester');
});

test('2. permisos de navegacion: viewer no accede a administracion/seguridad', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await expect(page.locator('[data-nav-id="admin"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="security"]')).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = '#/admin'; });
  await expect(page.getByText('Permiso insuficiente')).toBeVisible();
});

test('3. usuarios: alta desde UI y detalle con cambio de roles', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  await page.getByLabel('Username').fill('creado.ui');
  await page.getByLabel('Nombre', { exact: true }).fill('Creado UI');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Roles (coma)').fill('tester');
  await page.getByLabel('Proyectos (coma o *)').fill('PROJ-API');
  await page.getByRole('button', { name: 'Crear usuario' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Usuario creado' })).toBeVisible();
  const row = page.locator('table tbody tr').filter({ hasText: 'creado.ui' });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByRole('heading', { name: 'Usuario creado.ui' })).toBeVisible();
  await page.getByLabel('Agregar roles (coma)').fill('lead');
  await page.getByRole('button', { name: 'Aplicar roles' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Roles actualizados' })).toBeVisible();
});

test('4. roles: modificar permisos desde UI impacta el RBAC persistido', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  await page.getByRole('tab', { name: 'Roles y permisos' }).click();
  await page.getByRole('table', { name: 'Roles' }).locator('tbody tr').filter({ hasText: 'viewer' }).click();
  await page.getByRole('checkbox', { name: 'mission:create' }).check();
  await page.getByRole('button', { name: 'Guardar permisos' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Permisos actualizados' })).toBeVisible();
  const roles = await api(harness.api, 'GET', `${V1}/admin/roles`, { token: harness.api.tokens.admin });
  const viewer = (roles.json.data as Array<Record<string, any>>).find((r) => r.role === 'viewer')!;
  expect(viewer.permissions).toContain('mission:create');
});

test('5. API keys: secreto visible una sola vez y lista sin secreto', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  await page.getByRole('tab', { name: 'API keys' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('key-ui');
  await page.getByRole('button', { name: 'Crear key' }).click();
  await expect(page.getByRole('heading', { name: /Secreto de API key/ })).toBeVisible();
  const secret = (await page.locator('#main pre.code-block').first().textContent())!.trim();
  expect(secret).toMatch(/^qaa_key_/);
  await page.getByRole('tab', { name: 'Usuarios' }).click();
  await page.getByRole('tab', { name: 'API keys' }).click();
  await expect(page.getByText(secret)).toHaveCount(0);
});

test('6. sesiones: listar y revocar una sesion real', async ({ page }) => {
  const user = await createManagedUser({ username: 'session.ui' });
  const loginRes = await api(harness.api, 'POST', `${V1}/auth/login`, { body: { username: user.username, password: PASSWORD } });
  expect(loginRes.status).toBe(200);
  const sessionId = loginRes.json.data.session_id as string;
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  await page.getByRole('tab', { name: 'Sesiones' }).click();
  const row = page.locator('table tbody tr').filter({ hasText: sessionId });
  await expect(row).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await row.getByRole('button', { name: 'Revocar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Sesion revocada' })).toBeVisible();
  await page.getByRole('tab', { name: 'Sesiones' }).click();
  await expect(page.locator('table tbody tr').filter({ hasText: sessionId })).toContainText('REVOKED');
});

test('7. politicas: editar desde UI persiste reglas y responsable', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  await page.getByRole('tab', { name: 'Politicas' }).click();
  await page.getByRole('table', { name: 'Politicas de seguridad' }).locator('tbody tr').first().click();
  await page.getByLabel('Motivo').fill('cambio desde UI M-34');
  await page.getByRole('button', { name: 'Guardar politica' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Politica aplicada' })).toBeVisible();
  const policies = await api(harness.api, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: harness.api.tokens.admin });
  const updated = (policies.json.data as Array<Record<string, any>>).find((p) => p.updated_by === 'api-admin')!;
  expect(updated.reason).toBe('cambio desde UI M-34');
});

test('8. seguridad: resumen, matriz de agentes y eventos persistentes', async ({ page }) => {
  const createdPolicy = await api(harness.api, 'POST', `${V1}/admin/policies`, {
    token: harness.api.tokens.admin,
    body: {
      name: 'Politica de proyecto UI',
      scope: 'PROJECT',
      project_id: 'PROJ-API',
      rules: {},
      reason: 'evento de seguridad del proyecto',
    },
  });
  expect(createdPolicy.status).toBe(200);
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'security');
  await expect(page.getByRole('heading', { level: 1, name: 'Seguridad' })).toBeVisible();
  await expect(page.locator('.stat').filter({ hasText: 'Usuarios activos' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Matriz de seguridad por agente' }).locator('tbody tr')).toHaveCount(16);
  await expect(page.getByRole('table', { name: 'Eventos de seguridad' }).locator('tbody tr').filter({ hasText: 'admin.policy.updated' }).first()).toBeVisible();
});

test('9. aprobaciones M34: resolver desde la UI con un segundo administrador', async ({ page }) => {
  const policyRes = await api(harness.api, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: harness.api.tokens.admin });
  const policy = (policyRes.json.data as Array<Record<string, any>>).find((p) => p.scope === 'GLOBAL')!;
  const enable = await api(harness.api, 'POST', `${V1}/admin/policies`, {
    token: harness.api.tokens.admin,
    body: { policy_id: policy.policy_id, name: policy.name, scope: 'GLOBAL', rules: { ...policy.rules, approval_required_for: ['policies:manage'] }, reason: 'aprobar politicas' },
  });
  expect(enable.status).toBe(200);
  const pending = await api(harness.api, 'POST', `${V1}/admin/policies`, {
    token: harness.api.tokens.admin,
    body: { policy_id: policy.policy_id, name: policy.name, scope: 'GLOBAL', rules: { ...policy.rules, approval_required_for: ['policies:manage'] }, reason: 'requiere aprobacion UI' },
  });
  expect(pending.status).toBe(202);
  const approvalId = pending.json.data.approval.approval_id as string;

  const approver = await createManagedUser({ username: 'approver.ui', roles: ['admin'], project_scopes: '*' });
  const keyRes = await api(harness.api, 'POST', `${V1}/admin/api-keys`, {
    token: harness.api.tokens.admin,
    body: { user_id: approver.user_id, name: 'approver-ui' },
  });
  expect(keyRes.status).toBe(201);
  await login(page, harness, keyRes.json.data.secret);

  await goTo(page, 'approvals');
  const row = page.locator('table tbody tr').filter({ hasText: approvalId });
  await expect(row).toContainText('M34');
  await row.click();
  await page.getByLabel('Motivo').fill('aprobado desde UI por segundo admin');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Registrar decision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Aprobacion APPROVED' })).toBeVisible();
});

test('10. Workspace: panel de seguridad de la sesion y restricciones reales', async ({ page }) => {
  await seedMission(harness, 'Mision para panel de seguridad');
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'workspace');
  await expect(page.getByRole('heading', { name: 'Seguridad de la sesion' })).toBeVisible();
  await expect(page.getByText('Operaciones restringidas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pausar' })).toBeDisabled();
  await expect(page.locator('#pausar-reason')).toHaveText('M-26 no define estado PAUSED ni operacion de pausa');
});

test('11. accesibilidad automatizada de la vista de administracion', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'admin');
  const scan = await scanAccessibility(page, 'ADMIN-M34', 'chromium');
  expect(scan.scanCompleted).toBe(true);
  const severe = scan.findings.filter((f) => f.severity === 'critical' || f.severity === 'serious');
  expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);
});