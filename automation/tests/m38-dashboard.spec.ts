/** M-38A - UI Enterprise en el Dashboard M-32. */
import { test, expect } from '@playwright/test';

import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const SECRET = 'M38-UI-SECRET-VALUE';
let harness: M32Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM32Harness('m38-ui'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function configureJira(page: import('@playwright/test').Page): Promise<void> {
  await goTo(page, 'integrations');
  await page.getByLabel('Conector', { exact: true }).selectOption('jira-xray');
  await page.getByLabel('Config no sensible (JSON)').fill(JSON.stringify({ project_key: 'QA', base_url: 'http://127.0.0.1:1/' }));
  await page.getByLabel('Secretos (JSON, se cifran y nunca se devuelven)').fill(JSON.stringify({ JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: 'http://127.0.0.1:1/' }));
  await page.getByRole('button', { name: 'Guardar configuracion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Conexion: CONFIGURED' })).toBeVisible();
}

test('1. catalogo Enterprise y conexiones vacias', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'integrations');
  await expect(page.getByRole('heading', { name: 'Catalogo Enterprise' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Catalogo Enterprise' }).locator('tbody tr')).toHaveCount(10);
  await expect(page.getByRole('table', { name: 'Conexiones Enterprise' }).getByText('Sin conexiones configuradas.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Matriz de verificacion Enterprise' }).locator('tbody tr')).toHaveCount(10);
});

test('2. configurar conexion oculta secretos en la UI', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await configureJira(page);
  const row = page.getByRole('table', { name: 'Conexiones Enterprise' }).locator('tbody tr').filter({ hasText: 'jira-xray' });
  await expect(row).toContainText('CONFIGURED');
  await expect(row).toContainText('JIRA_API_TOKEN');
  expect(await page.content()).not.toContain(SECRET);
});

test('3. probar conexion no alcanzable muestra estado honesto y no CONNECTED', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await configureJira(page);
  await page.getByRole('table', { name: 'Conexiones Enterprise' }).locator('tbody tr').filter({ hasText: 'jira-xray' }).getByRole('button', { name: 'Probar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Estado: ERROR' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Conexiones Enterprise' }).locator('tbody tr').filter({ hasText: 'jira-xray' })).not.toContainText('CONNECTED');
});

test('4. revocar conexion elimina secretos y muestra REVOKED', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await configureJira(page);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('table', { name: 'Conexiones Enterprise' }).locator('tbody tr').filter({ hasText: 'jira-xray' }).getByRole('button', { name: 'Revocar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Revocada' })).toBeVisible();
  const row = page.getByRole('table', { name: 'Conexiones Enterprise' }).locator('tbody tr').filter({ hasText: 'jira-xray' });
  await expect(row).toContainText('REVOKED');
  await expect(row).toContainText('ninguno');
});

test('5. viewer no administra conexiones Enterprise', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'integrations');
  await expect(page.getByRole('heading', { name: 'Catalogo Enterprise' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar configuracion' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Probar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Revocar' })).toHaveCount(0);
});
