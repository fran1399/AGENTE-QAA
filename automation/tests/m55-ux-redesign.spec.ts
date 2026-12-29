/**
 * M-55 - Rediseño de experiencia: navegacion agrupada, Inicio, Asistente y permisos.
 * UI real contra API M-31 real; sin mocks de funcionalidad.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { scanAccessibility } from '../runner/accessibility.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let harness: M32Harness;
test.beforeEach(async () => { harness = await createM32Harness('m55ux'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

const EVIDENCE = join('qa', 'evidence', 'm55-ui');

test('1. navegacion M-56: menu simple aprobado y modo avanzado con todas las secciones', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  // Modo simple por defecto: 8 secciones en el orden aprobado.
  const simpleLabels = await page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label').allTextContents();
  expect(simpleLabels).toEqual([
    'Inicio', 'Asistente IA', 'Nuevo trabajo', 'Mis trabajos',
    'Resultados', 'Evidencias', 'Agentes', 'Configuración',
  ]);
  // Modo avanzado: 7 grupos funcionales y todas las rutas visibles.
  await page.locator('[data-mode-switch="sidebar"] [data-mode-option="advanced"]').click();
  const groups = page.locator('details[data-nav-group]');
  await expect(groups).toHaveCount(7);
  for (const id of ['inicio', 'asistente', 'agentes', 'trabajos', 'herramientas', 'calidad', 'administracion']) {
    await expect(page.locator(`details[data-nav-group="${id}"]`)).toBeVisible();
  }
  await expect(page.locator('[data-nav-id]')).toHaveCount(36);
  await goTo(page, 'assistant');
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();
});

test('2. Inicio: accion principal, Asistente y estado vacio/trabajos reales', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¿Qué necesitás hacer hoy?' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Acción principal' }).getByRole('button', { name: 'Nuevo trabajo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir Asistente IA' })).toBeVisible();
  await expect(page.getByText('Todavía no hay trabajos en este proyecto')).toBeVisible();
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE, '01-inicio.png'), fullPage: true });
  await page.getByRole('region', { name: 'Acción principal' }).getByRole('button', { name: 'Nuevo trabajo' }).click();
  await expect(page.getByRole('heading', { name: 'Nuevo trabajo', level: 1 })).toBeVisible();
});

test('3. Asistente: instruccion en lenguaje natural, revision previa y respeto de permisos', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'assistant');
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();
  // Un ejemplo llena el campo de instruccion.
  await page.getByRole('button', { name: /Revisá la calidad de este proyecto/ }).first().click();
  await expect(page.getByLabel('Instrucción')).toHaveValue(/Revisá la calidad/);
  // Revision previa: muestra proyecto, instruccion y responsable.
  await page.getByRole('button', { name: 'Revisar pedido' }).click();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: 'Asignación automática (M-26 planifica y asigna agentes)' })).toBeVisible();
  // El rol viewer no puede ejecutar agentes: el boton queda deshabilitado (permiso real).
  await expect(page.getByRole('button', { name: 'Ejecutar' })).toBeDisabled();
  await expect(page.getByText('La sesión no tiene permiso para ejecutar agentes.')).toBeVisible();
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(EVIDENCE, '02-asistente-revision.png'), fullPage: true });
});

test('4. evidencias visuales de las secciones principales', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  mkdirSync(EVIDENCE, { recursive: true });
  const screens: Array<[string, string]> = [
    ['agents', '03-agentes'],
    ['executions', '04-trabajos-ejecuciones'],
    ['skills', '05-herramientas-skills'],
    ['metrics', '06-calidad-metricas'],
    ['configuration', '07-administracion-configuracion'],
  ];
  for (const [route, name] of screens) {
    await goTo(page, route);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: join(EVIDENCE, `${name}.png`), fullPage: true });
  }
});
test('5. accesibilidad automatizada de las pantallas rediseñadas sin hallazgos critical/serious', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  for (const route of ['overview', 'assistant', 'agents']) {
    await goTo(page, route);
    await page.waitForTimeout(300);
    const scan = await scanAccessibility(page, `DASHBOARD-${route.toUpperCase()}-M55`, 'chromium');
    expect(scan.scanCompleted, route).toBe(true);
    const severe = scan.findings.filter((f) => f.severity === 'critical' || f.severity === 'serious');
    expect(severe, `${route}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
  }
});