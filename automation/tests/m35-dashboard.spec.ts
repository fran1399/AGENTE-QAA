/**
 * M-35 - UI de alertas y calidad continua en el Dashboard M-32.
 */
import { test, expect } from '@playwright/test';

import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, seedMission, type M32Harness } from './m32-helpers.js';

const V1 = '/api/v1';

let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => {
  harness = await createM32Harness('m35-ui');
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

function emitFailures(missionId = 'MIS-UI-Q-1', count = 5): void {
  const project = harness.api.services.project('PROJ-API');
  for (let i = 0; i < count; i += 1) {
    project.observability.emit({
      project_id: 'PROJ-API', event_type: 'EXECUTION_FINISHED', source: 'm35-ui',
      severity: i === 0 ? 'INFO' : 'MEDIUM', status: i === 0 ? 'PASS' : 'FAIL',
      mission_id: missionId, execution_id: `EX-UI-${missionId}-${i}`,
      metadata: { duration_ms: 5, test_case_id: 'TC-UI-Q' },
    } as never);
  }
}

async function saveRule(rule: Record<string, unknown>): Promise<void> {
  const res = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/quality/rules`, {
    token: harness.api.tokens.lead,
    body: { rule: { rule_id: 'T-UI-Q', type: 'QUALITY_DEGRADATION', enabled: true, severity: 'HIGH', description: 'Regla UI', threshold: 0.9, project_id: 'PROJ-API', ...rule } },
  });
  expect(res.status, res.text).toBe(200);
}

async function evaluateApi(): Promise<void> {
  const res = await api(harness.api, 'POST', `${V1}/projects/PROJ-API/quality/evaluate`, { token: harness.api.tokens.lead, body: {} });
  expect(res.status, res.text).toBe(200);
}

test('1. vista de calidad carga indicadores y fuentes reales', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'quality');
  await expect(page.getByRole('heading', { level: 1, name: 'Alertas y calidad continua' })).toBeVisible();
  await expect(page.locator('.stat').filter({ hasText: 'Alertas' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Reglas de alerta' })).toBeVisible();
  await expect(page.getByText(/Canales implementados localmente/)).toBeVisible();
});

test('2. evaluar desde UI detecta alerta y la muestra en tabla', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-DETECT' });
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  await page.getByRole('button', { name: 'Evaluar ahora' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'alertas evaluadas' })).toBeVisible();
  const row = page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').filter({ hasText: 'QUALITY_DEGRADATION' }).first();
  await expect(row).toBeVisible();
});

test('3. filtros por severidad y estado', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-FILTER', severity: 'CRITICAL' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'quality');
  await page.getByLabel('Severidad', { exact: true }).selectOption('CRITICAL');
  await page.getByRole('button', { name: 'Filtrar' }).click();
  const rows = page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr');
  await expect(rows.first()).toContainText('CRITICAL');
  for (const row of await rows.all()) await expect(row).toContainText('CRITICAL');
});

test('4. ciclo de vida desde detalle: reconocer y asignar responsable', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-LIFE' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Reconocer' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Alerta ACKNOWLEDGED' })).toBeVisible();
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  page.once('dialog', (dialog) => void dialog.accept('qa-lead'));
  await page.getByRole('button', { name: 'Asignar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Alerta' })).toBeVisible();
});

test('5. reglas: desactivar desde UI persiste el cambio', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  const row = page.getByRole('table', { name: 'Reglas de alerta' }).locator('tbody tr').filter({ hasText: 'R10' }).first();
  await expect(row).toContainText('ENABLED');
  await row.getByRole('button', { name: 'Desactivar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Regla actualizada' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Reglas de alerta' }).locator('tbody tr').filter({ hasText: 'R10' }).first()).toContainText('DISABLED');
});

test('6. crear regla desde UI con JSON visible', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  const card = page.locator('section.card').filter({ hasText: 'Nueva regla / reemplazo' });
  const editor = card.getByLabel('Regla (JSON)');
  await editor.fill(JSON.stringify({
    rule_id: 'UI-RULE-1', type: 'SECURITY_RISK', enabled: true, severity: 'HIGH',
    description: 'Regla creada desde UI', threshold: 1, project_id: 'PROJ-API',
  }, null, 2));
  await card.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Regla guardada' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Reglas de alerta' }).locator('tbody tr').filter({ hasText: 'UI-RULE-1' })).toBeVisible();
});

test('7. accion controlada crea mision real y muestra resultado', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-ACTION' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Ejecutar accion' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado de accion' })).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: 'Accion ejecutada' })).toBeVisible();
});

test('8. notificacion local se persiste; EMAIL se declara no configurado', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-NOTIFY' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: /Alerta ALT-/ })).toBeVisible();
  await page.getByLabel('Accion', { exact: true }).selectOption('NOTIFY');
  await page.getByLabel('Canal (NOTIFY)').fill('IN_APP');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Ejecutar accion' }).click();
  await expect(page.getByRole('table', { name: 'Notificaciones locales' }).locator('tbody tr').filter({ hasText: 'IN_APP' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar' }).last().click();
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: /Alerta ALT-/ })).toBeVisible();
  await page.getByLabel('Accion', { exact: true }).selectOption('NOTIFY');
  await expect(page.getByLabel('Accion', { exact: true })).toHaveValue('NOTIFY');
  await page.getByLabel('Canal (NOTIFY)').fill('EMAIL');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Ejecutar accion' }).click();
  await expect(page.getByRole('table', { name: 'Notificaciones locales' }).locator('tbody tr').filter({ hasText: 'EMAIL' })).toContainText('NOT_CONFIGURED');
});

test('9. SSE del Dashboard recibe eventos de alerta', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-SSE' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'quality');
  await page.getByRole('button', { name: 'Iniciar SSE' }).click();
  await expect(page.getByRole('button', { name: 'Detener SSE' })).toBeEnabled();
  const alert = harness.api.services.project('PROJ-API').quality().listAlerts()[0];
  await api(harness.api, 'POST', `${V1}/projects/PROJ-API/quality/alerts/${alert.alert_id}/acknowledge`, { token: harness.api.tokens.lead, body: { note: 'sse ui' } });
  await expect(page.getByText('ALERT_ACKNOWLEDGED')).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: 'Detener SSE' }).click();
});

test('10. Workspace muestra alertas correlacionadas con la mision', async ({ page }) => {
  const missionId = await seedMission(harness, 'Mision con alertas M35');
  emitFailures(missionId);
  await saveRule({ rule_id: 'T-UI-WS' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'workspace');
  await expect(page.getByRole('heading', { name: 'Alertas de la mision' })).toBeVisible();
  await expect(page.getByText('QUALITY_DEGRADATION').first()).toBeVisible();
});

test('11. viewer consulta alertas pero no ve acciones de gestion', async ({ page }) => {
  emitFailures();
  await saveRule({ rule_id: 'T-UI-PERM' });
  await evaluateApi();
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'quality');
  await expect(page.getByRole('button', { name: 'Evaluar ahora' })).toHaveCount(0);
  await page.getByRole('table', { name: 'Alertas de calidad' }).locator('tbody tr').first().click();
  await expect(page.getByText('La sesion no tiene permiso alerts:manage.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reconocer' })).toHaveCount(0);
});
