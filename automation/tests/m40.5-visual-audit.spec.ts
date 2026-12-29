/**
 * M-40.5 - Auditoria visual y funcional real del Dashboard/Workspace/Administracion.
 *
 * Abre la aplicacion real servida por M-32 contra la API M-31 real, recorre
 * todas las rutas, captura screenshots y valida responsive/accesibilidad.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { ROUTES } from '../dashboard/routes.js';
import { scanAccessibility, type A11yScanResult } from '../runner/accessibility.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

const OUT = join(process.cwd(), 'automation', '.artifacts', 'm40.5');
let harness: M32Harness;
const a11y: A11yScanResult[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(900_000);

test.beforeAll(() => { mkdirSync(join(OUT, 'screens'), { recursive: true }); });
test.beforeEach(async () => { harness = await createM32Harness('m405', { enableSecurity: true }); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function screenshot(page: import('@playwright/test').Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, 'screens', `${name}.png`), fullPage: true });
}

test('1. todas las rutas reales renderizan y tienen captura desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page, harness, harness.api.tokens.admin);
  const visited: string[] = [];
  for (const route of ROUTES) {
    await goTo(page, route.id);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(150);
    await screenshot(page, `${route.id}-desktop`);
    visited.push(route.id);
  }
  expect(visited).toEqual(ROUTES.map((r) => r.id));
  expect(visited.length).toBeGreaterThanOrEqual(24);
});

test('2. responsive en 1920, 1366, 768 y 390 sin overflow de pagina', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  const routes = ['overview', 'workspace', 'executions', 'quality', 'admin', 'audit-center', 'configuration'];
  const viewports = [
    { name: 'desktop', width: 1920, height: 1080 },
    { name: 'notebook', width: 1366, height: 768 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'mobile', width: 390, height: 844 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of routes) {
      await page.evaluate((id) => { window.location.hash = `#/${id}`; }, route);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
      const dimensions = await page.evaluate(() => ({
        innerWidth: window.innerWidth,
        docScroll: document.documentElement.scrollWidth,
        bodyScroll: document.body.scrollWidth,
      }));
      expect(dimensions.docScroll, `${route}@${viewport.name}`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
      expect(dimensions.bodyScroll, `${route}@${viewport.name}`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
      if (viewport.name === 'mobile') {
        const toggle = page.getByRole('button', { name: 'Alternar navegacion' });
        await expect(toggle).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#sidebar')).toHaveClass(/sidebar--open/);
        await page.getByRole('button', { name: 'Cerrar navegacion' }).click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#sidebar')).not.toHaveClass(/sidebar--open/);
      }
      if (['desktop', 'notebook', 'tablet', 'mobile'].includes(viewport.name) && ['overview', 'admin', 'quality'].includes(route)) {
        await screenshot(page, `${route}-${viewport.name}`);
      }
    }
  }
});

test('3. accesibilidad M-09 en pantallas representativas', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page, harness, harness.api.tokens.admin);
  const routes = ['overview', 'workspace', 'executions', 'quality', 'admin', 'security', 'audit-center', 'configuration', 'approvals'];
  for (const route of routes) {
    await page.evaluate((id) => { window.location.hash = `#/${id}`; }, route);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    const scan = await scanAccessibility(page, `M405-${route}`, 'chromium');
    a11y.push(scan);
    expect(scan.scanCompleted, route).toBe(true);
    expect(scan.findings.filter((f) => f.severity === 'critical'), `${route}: ${JSON.stringify(scan.findings.filter((f) => f.severity === 'critical'), null, 2)}`).toEqual([]);
  }
  const serious = a11y.flatMap((s) => s.findings.filter((f) => f.severity === 'serious')).length;
  console.log(`M-40.5 accessibility: routes=${a11y.length} serious=${serious}`);
});

test('4. busqueda de navegacion y cambio de proyecto funcionan', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page, harness, harness.api.tokens.admin);
  // M-56: la búsqueda de secciones vive en el modo avanzado.
  await page.locator('[data-mode-switch="sidebar"] [data-mode-option="advanced"]').click();
  const navSearch = page.getByRole('searchbox', { name: 'Buscar seccion del dashboard' });
  await expect(navSearch).toBeVisible();
  await navSearch.fill('ejecuciones');
  await expect(page.locator('[data-nav-id="executions"]')).toBeVisible();
  await expect(page.locator('[data-nav-id="quality"]')).toBeHidden();
  await navSearch.fill('');
  await page.getByLabel('Proyecto activo').selectOption('PROJ-OTHER');
  await expect(page.locator('.home-project')).toContainText('PROJ-OTHER');
  await screenshot(page, 'project-switch-other');
});
