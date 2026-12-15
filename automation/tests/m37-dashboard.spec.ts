/** M-37 - UI del Centro de auditoria en M-32. */
import { test, expect } from '@playwright/test';

import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM32Harness('m37-ui', { enableSecurity: true }); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

function traceEvidence(nodeId: string, path: string): void {
  harness.api.services.project('PROJ-API').trace.addNode({
    node_id: nodeId, type: 'EVIDENCE', project_id: 'PROJ-API', label: path,
    metadata: { path }, created_at: new Date().toISOString(),
  });
}

test('1. centro de auditoria carga inventario, controles y retencion', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await expect(page.getByRole('heading', { level: 1, name: 'Centro de auditoria' })).toBeVisible();
  await expect(page.locator('.stat').filter({ hasText: 'Evidencias' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Controles y cumplimiento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Retencion' })).toBeVisible();
});

test('2. verificar integridad reporta hallazgos reales', async ({ page }) => {
  traceEvidence('EV-UI-MISSING', 'qa/evidence/no-existe-ui.json');
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await page.getByRole('button', { name: 'Verificar integridad' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Integridad: FINDINGS' })).toBeVisible();
});

test('3. generar paquete desde UI y verlo en la tabla', async ({ page }) => {
  traceEvidence('EV-UI-PKG', 'package.json');
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await page.getByRole('button', { name: 'Generar paquete' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Paquete AUD-' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Paquetes de auditoria' }).locator('tbody tr').first()).toContainText('AUD-');
});

test('4. exportar JSON muestra contenido verificable y no firma digital', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await page.getByRole('button', { name: 'Generar paquete' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Paquete AUD-' })).toBeVisible();
  await page.getByRole('table', { name: 'Paquetes de auditoria' }).getByRole('button', { name: 'Export JSON' }).first().click();
  await expect(page.getByRole('heading', { name: /Export AUD-/ })).toBeVisible();
  await expect(page.locator('pre.code-block').first()).toContainText('NOT_A_DIGITAL_SIGNATURE');
});

test('5. actualizar control con responsable y estado auditado', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await page.getByRole('table', { name: 'Controles por marco' }).locator('tbody tr').first().click();
  await page.getByLabel('Responsable', { exact: true }).fill('qa-lead');
  await page.getByLabel('Estado', { exact: true }).selectOption('AUDITED');
  await page.getByLabel('Nota', { exact: true }).fill('Revision humana documentada');
  await page.getByRole('button', { name: 'Actualizar control' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Control AUDITED' })).toBeVisible();
});

test('6. actualizar retencion sin borrar evidencia', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'audit-center');
  await page.getByLabel('Dias paquetes').fill('30');
  await page.getByLabel('Dias evidencia').fill('90');
  await page.getByLabel('Motivo').fill('Prueba UI de retencion');
  await page.getByRole('button', { name: 'Actualizar retencion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Retencion actualizada' })).toBeVisible();
});
