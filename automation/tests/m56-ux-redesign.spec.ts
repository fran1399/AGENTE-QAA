/**
 * M-56 - Rediseño UX: navegación simple aprobada, modo avanzado, Nuevo trabajo,
 * Mis trabajos, Resultados, Evidencias, Asistente IA, Agentes, Configuración,
 * permisos reales, interactividad, errores, accesibilidad y responsive.
 *
 * UI real contra API M-31 real sobre stores temporales. Sin mocks de datos ni
 * de funcionalidad: los únicos intercepts simulan fallos de API para verificar
 * el tratamiento de errores y reintentos.
 */
import { test, expect } from '@playwright/test';

import { ROUTES } from '../dashboard/routes.js';
import { scanAccessibility } from '../runner/accessibility.js';
import { api } from './m31-helpers.js';
import { createM32Harness, goTo, login, seedMission, seedPipelineExecution, seedTrace, type M32Harness } from './m32-helpers.js';

test.setTimeout(240_000);

let harness: M32Harness;
test.beforeEach(async () => { harness = await createM32Harness('m56ux', { enableSecurity: true }); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function switchAdvanced(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('[data-mode-switch="sidebar"] [data-mode-option="advanced"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'advanced');
}

async function switchSimple(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('[data-mode-switch="sidebar"] [data-mode-option="simple"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'simple');
}

async function runCoverageWizard(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('[data-capability="coverage"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Revisar' }).click();
  await page.getByRole('button', { name: 'Confirmar e iniciar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 5 de 5: Resultado', { timeout: 15_000 });
}

test('1. navegacion simple aprobada: 8 secciones, estado activo y sidebar colapsable', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'simple');
  const labels = page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label');
  await expect(labels).toHaveText([
    'Inicio', 'Asistente IA', 'Nuevo trabajo', 'Mis trabajos',
    'Resultados', 'Evidencias', 'Agentes', 'Configuración',
  ]);
  await expect(page.locator('[data-nav-id="overview"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-nav-id="overview"]')).toHaveClass(/nav-link--active/);
  await expect(page.locator('[data-nav-id="overview"] .nav-icon')).toBeVisible();

  await page.locator('[data-nav-id="assistant"]').click();
  await expect(page).toHaveURL(/#\/assistant$/);
  await expect(page.locator('[data-nav-id="assistant"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-nav-id="assistant"]')).toHaveClass(/nav-link--active/);
  await expect(page.locator('[data-nav-id="overview"]')).not.toHaveAttribute('aria-current', 'page');

  const collapse = page.locator('.sidebar-collapse');
  await collapse.click();
  await expect(page.locator('#sidebar')).toHaveClass(/sidebar--collapsed/);
  await expect(page.locator('.layout')).toHaveClass(/layout--collapsed/);
  await expect(collapse).toHaveAttribute('aria-label', 'Expandir navegacion');
  await expect(collapse).toHaveAttribute('aria-expanded', 'false');
  await collapse.click();
  await expect(page.locator('#sidebar')).not.toHaveClass(/sidebar--collapsed/);
  await expect(page.locator('.layout')).not.toHaveClass(/layout--collapsed/);
  await expect(collapse).toHaveAttribute('aria-label', 'Contraer navegacion');
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
});

test('2. modo simple/avanzado: cambio, persistencia, redireccion y permisos solo de presentacion', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'simple');

  await switchAdvanced(page);
  const storedMode = await page.evaluate(() => window.localStorage.getItem('agente-qaa.dashboard.mode'));
  expect(storedMode).toBe('advanced');

  // Recargar exige reingresar la API key (token solo en memoria), pero recuerda el modo.
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'advanced');
  await expect(page.locator('details[data-nav-group]')).toHaveCount(7);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id]')).toHaveCount(36);

  await goTo(page, 'quality');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/calidad/i);

  // Pasar a simple desde una seccion tecnica vuelve al inicio para no quedar en una vista oculta.
  await switchSimple(page);
  await expect(page).toHaveURL(/#\/overview$/);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label')).toHaveCount(8);
  expect(await page.evaluate(() => window.localStorage.getItem('agente-qaa.dashboard.mode'))).toBe('simple');

  // El modo simple no elimina permisos ni rutas: un hash directo autorizado sigue funcionando.
  await page.evaluate(() => { window.location.hash = '#/quality'; });
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/calidad/i);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label')).toHaveCount(8);
  await expect(page.locator('[data-nav-id="quality"]')).toHaveCount(0);
});

test('3. modo avanzado: 7 grupos, busqueda de secciones y rutas legacy preservadas', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await switchAdvanced(page);
  await expect(page.locator('details[data-nav-group]')).toHaveCount(7);
  await expect(page.locator('details[data-nav-group] .nav-group-label')).toHaveText([
    'Inicio', 'Asistente', 'Agentes', 'Trabajos', 'Herramientas', 'Calidad', 'Administracion',
  ]);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id]')).toHaveCount(36);
  for (const id of [
    'workspace', 'control-center', 'projects', 'applications', 'test-management', 'missions',
    'executions', 'automations', 'agent-evaluation', 'skills', 'memory', 'evals', 'metrics',
    'quality', 'insights', 'studio', 'observability', 'traceability', 'integrations', 'pipelines',
    'budgets', 'approvals', 'admin', 'security', 'audit', 'audit-center', 'organizations', 'onboarding',
  ]) {
    await expect(page.locator(`[data-nav-id="${id}"]`), id).toHaveCount(1);
  }

  const search = page.getByRole('searchbox', { name: 'Buscar seccion del dashboard' });
  await search.fill('seguridad');
  await expect(page.locator('[data-nav-id="security"]')).toBeVisible();
  await expect(page.locator('[data-nav-id="quality"]')).toBeHidden();
  await expect(page.locator('details[data-nav-group="administracion"]')).toBeVisible();
  await search.fill('seccion-inexistente-m56');
  await expect(page.getByText('Sin secciones coincidentes.')).toBeVisible();
  await expect(page.locator('[data-nav-id]:visible')).toHaveCount(0);
  await search.fill('');
  await expect(page.getByText('Sin secciones coincidentes.')).toBeHidden();
  await expect(page.locator('[data-nav-id]')).toHaveCount(36);
});

test('4. Inicio: limpio, accion principal, estado vacio, trabajos recientes y alertas solo si existen', async ({ page }) => {
  // El probe de salud del repo marca traceability.store DEGRADED si no existe el directorio
  // por defecto; se desactiva esa regla real por API para probar el estado "sin alertas".
  const disable = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/quality/rules/R4/toggle', {
    token: harness.api.tokens.admin,
    body: { enabled: false },
  });
  expect(disable.status, disable.text).toBe(200);
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  await expect(page.locator('.home-welcome')).toBeVisible();
  await expect(page.locator('.stat-grid')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '¿Qué necesitás hacer hoy?' })).toBeVisible();
  await expect(page.getByText('Proyecto activo: Proyecto API M-31 · PROJ-API')).toBeVisible();
  await expect(page.getByText('Todavía no hay trabajos en este proyecto')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Necesita tu atención' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Acción principal' }).getByRole('button', { name: 'Nuevo trabajo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir Asistente IA' })).toBeVisible();

  await page.getByRole('button', { name: 'Abrir Asistente IA' }).click();
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();
  await goTo(page, 'overview');
  await page.getByRole('region', { name: 'Acción principal' }).getByRole('button', { name: 'Nuevo trabajo' }).click();
  await expect(page.getByRole('heading', { name: 'Nuevo trabajo', level: 1 })).toBeVisible();
  await goTo(page, 'overview');

  const missionId = await seedMission(harness, 'Revisar el checkout M56');
  const executionId = await seedPipelineExecution(harness);
  const project = harness.api.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API',
    event_type: 'MISSION_BLOCKED',
    source: 'm56-seed',
    severity: 'MEDIUM',
    status: 'BLOCKED',
    metadata: { mission_id: missionId },
  } as never);
  await goTo(page, 'agents');
  await goTo(page, 'overview');

  await expect(page.locator('.home-recent')).toBeVisible();
  await expect(page.locator('.recent-job')).toHaveCount(2);
  await expect(page.locator('.recent-job-list')).toContainText('Revisar el checkout M56');
  await expect(page.locator('.recent-job-list')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await expect(page.getByRole('button', { name: 'Ver todos' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Necesita tu atención' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Necesita tu atención' })).toContainText('1 alerta(s) abierta(s)');
  await page.getByRole('button', { name: 'Ver alertas' }).click();
  await expect(page).toHaveURL(/#\/quality$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/calidad/i);
  await goTo(page, 'overview');

  const executionRow = page.locator(`.recent-job[data-recent-job="execution:${executionId}"]`);
  await expect(executionRow).toBeVisible();
  await executionRow.getByRole('button', { name: 'Ver detalle' }).click();
  await expect(page).toHaveURL(/#\/my-jobs$/);
  await expect(page.locator('.job-detail-card')).toBeVisible();
  await expect(page.locator('.job-detail-card')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
});

test('5. Nuevo trabajo: wizard de 5 pasos, validacion, retroceso conserva y resultado real de cobertura', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'new-job');
  await expect(page.getByRole('heading', { name: 'Nuevo trabajo', level: 1 })).toBeVisible();
  await expect(page.locator('ol.stepper li')).toHaveCount(5);
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');
  await expect(page.locator('ol.stepper li[aria-current="step"]')).toHaveCount(1);
  await expect(page.locator('ol.stepper li[aria-current="step"] .stepper__label')).toHaveText('¿Qué querés hacer?');
  await expect(page.locator('[data-capability]')).toHaveCount(5);
  await expect(page.locator('[data-capability="coverage"]')).toContainText('Revisar cobertura de requisitos');

  // Sin seleccion no avanza y muestra feedback.
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.field-error[role="alert"]')).toHaveText('Elegí una opción para continuar.');
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');

  // Seleccion visual clara.
  await page.locator('[data-capability="coverage"]').click();
  await expect(page.locator('[data-capability="coverage"]')).toHaveClass(/choice-card--selected/);
  await expect(page.locator('[data-capability="coverage"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
  await expect(page.locator('ol.stepper li[aria-current="step"] .stepper__label')).toHaveText('Datos necesarios');
  await expect(page.getByText('Es una consulta de solo lectura.')).toBeVisible();

  // Volver conserva la seleccion.
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');
  await expect(page.locator('[data-capability="coverage"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');
  const summary = page.locator('dl.review-summary');
  await expect(summary).toContainText('Proyecto');
  await expect(summary).toContainText('Proyecto API M-31 (PROJ-API)');
  await expect(summary).toContainText('Revisar cobertura de requisitos');
  await expect(summary).toContainText('solo lectura');
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
  await page.getByRole('button', { name: 'Revisar' }).click();
  await page.getByRole('button', { name: 'Confirmar e iniciar' }).click();

  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 5 de 5: Resultado', { timeout: 15_000 });
  const result = page.locator('section[aria-label="Resultado del trabajo"]');
  await expect(result).toBeVisible();
  await expect(result.locator('.result-panel__head h3')).toHaveText('Todavía no hay requisitos cargados para analizar.');
  await expect(result).toHaveClass(/result-panel--neutral/);
  await expect(result).toContainText('El proyecto todavía no tiene historias o requisitos cargados para analizar.');
  await expect(result).toContainText('Cargá requisitos o historias en el proyecto para poder analizar su cobertura.');
  await expect(result.locator('.badge')).toContainText('Información');
  const technical = result.locator('details').filter({ hasText: 'Detalle técnico' });
  await expect(technical).not.toHaveAttribute('open', '');
  await technical.locator('summary').click();
  await expect(technical.locator('pre')).toBeVisible();
  await expect(technical.locator('pre')).toContainText('"tipo": "coverage"');
  await expect(technical.locator('pre')).toContainText('"resultado"');
  await expect(page.getByRole('button', { name: 'Abrir Studio QA' })).toBeVisible();

  // Iniciar otro trabajo limpia el wizard.
  await page.getByRole('button', { name: 'Iniciar otro trabajo' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');
  await expect(page.locator('[data-capability="coverage"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.field-error[role="alert"]')).toHaveText('');

  // Un segundo trabajo real de cobertura permite verificar el acceso a Studio QA.
  await runCoverageWizard(page);
  await page.getByRole('button', { name: 'Abrir Studio QA' }).click();
  await expect(page).toHaveURL(/#\/studio$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('6. Nuevo trabajo: ejecucion real, opciones avanzadas, resultado comprensible y enlace a evidencias', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'new-job');
  await page.locator('[data-capability="execution"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');

  const policy = page.getByLabel(/Política de calidad/);
  await policy.selectOption('POLICY-FULL');
  await expect(policy).toHaveValue('POLICY-FULL');
  const advanced = page.locator('.wizard-card details.advanced-config').filter({ hasText: 'Opciones avanzadas' });
  await expect(advanced).not.toHaveAttribute('open', '');
  await advanced.locator('summary').click();
  await expect(page.getByLabel('Tipo de evento')).toBeVisible();
  await page.getByLabel('Tipo de evento').selectOption('REGRESSION_REQUEST');
  await page.getByLabel(/Referencia de código/).fill('refs/heads/main');

  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');
  const summary = page.locator('dl.review-summary');
  await expect(summary).toContainText('POLICY-FULL');
  await expect(summary).toContainText('REGRESSION_REQUEST');
  await expect(summary).toContainText('RUN_FULL');
  await expect(summary).toContainText('refs/heads/main');

  // Volver conserva lo ingresado en el paso 2.
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
  await expect(page.getByLabel(/Política de calidad/)).toHaveValue('POLICY-FULL');
  await expect(page.getByLabel(/Referencia de código/)).toHaveValue('refs/heads/main');
  await page.getByRole('button', { name: 'Revisar' }).click();
  await page.getByRole('button', { name: 'Confirmar e iniciar' }).click();

  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 5 de 5: Resultado', { timeout: 30_000 });
  const result = page.locator('section[aria-label="Resultado del trabajo"]');
  await expect(result.locator('.result-panel__head h3')).toHaveText('La ejecución terminó correctamente.');
  await expect(result).toHaveClass(/result-panel--pass/);
  await expect(result.locator('.result-panel__head .badge')).toContainText('Listo');
  await expect(result).toContainText('3 de 3 caso(s) aprobados.');
  await expect(result).toContainText('No hay acciones urgentes: el resultado fue aprobado.');
  await expect(result).toContainText('Se ejecutó una corrida de pruebas de la suite SUITE-demo-qaa-web');
  const technical = result.locator('details').filter({ hasText: 'Detalle técnico' });
  await technical.locator('summary').click();
  await expect(technical.locator('pre')).toContainText('"tipo": "execution"');
  await expect(technical.locator('pre')).toContainText('"execution_id"');

  await expect(page.getByRole('button', { name: 'Ver en Mis trabajos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver en Resultados' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver evidencias' }).click();
  await expect(page).toHaveURL(/#\/evidences$/);
  const filter = page.locator('select[aria-label="Filtrar por trabajo"]');
  await expect(filter).toHaveValue(/^execution:/);
  await expect(page.locator('.evidence-group[data-evidence-group^="execution:"]')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
});

test('7. Nuevo trabajo: validacion de objetivo, retroceso conserva datos y error de API con detalle y reintento', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'new-job');
  await page.locator('[data-capability="coordinated"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');

  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.field-error[role="alert"]')).toHaveText('Escribí un objetivo de al menos 3 caracteres.');
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');

  const objective = page.getByLabel('¿Qué querés lograr?');
  await objective.fill('Revisar el checkout y documentar riesgos');
  const advanced = page.locator('.wizard-card details.advanced-config').filter({ hasText: 'Opciones avanzadas' });
  await advanced.locator('summary').click();
  await page.getByLabel('Prioridad').selectOption('HIGH');
  await page.getByLabel('Contexto adicional').fill('Contexto M56');
  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');
  const summary = page.locator('dl.review-summary');
  await expect(summary).toContainText('Revisar el checkout y documentar riesgos');
  await expect(summary).toContainText('Alta');
  await expect(summary).toContainText('Contexto M56');
  await expect(summary).toContainText('QANTERA coordina y asigna los agentes automáticamente');

  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.getByLabel('¿Qué querés lograr?')).toHaveValue('Revisar el checkout y documentar riesgos');
  await expect(page.getByLabel('Prioridad')).toHaveValue('HIGH');
  await expect(page.getByLabel('Contexto adicional')).toHaveValue('Contexto M56');

  let posts = 0;
  await page.route('**/api/v1/projects/PROJ-API/missions*', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/missions')) {
      posts += 1;
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Falla simulada M56' }, request_id: 'req-m56' }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole('button', { name: 'Revisar' }).click();
  await page.getByRole('button', { name: 'Confirmar e iniciar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 4 de 5: Inicio y progreso');
  await expect(page.locator('.progress-panel')).toContainText('Iniciando trabajo coordinado...');
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('El servidor tuvo un problema. Intentá nuevamente en unos instantes.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Volver a intentar' })).toBeVisible();
  const details = page.locator('.state--error details').filter({ hasText: 'Detalles técnicos' });
  await details.locator('summary').click();
  await expect(details.locator('pre').first()).toContainText('Falla simulada M56');
  await expect(details).toContainText('req-m56');

  await page.getByRole('button', { name: 'Volver a intentar' }).click();
  await expect.poll(() => posts).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible();
  await page.getByRole('button', { name: 'Volver al paso anterior' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');
  await expect(page.locator('dl.review-summary')).toContainText('Revisar el checkout y documentar riesgos');
  await page.unroute('**/api/v1/projects/PROJ-API/missions*');
});

test('8. Mis trabajos: lista simple, filtros, detalle y acceso a resultados y evidencias', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'my-jobs');
  await expect(page.getByRole('heading', { name: 'Mis trabajos', level: 1 })).toBeVisible();
  await expect(page.getByText('Todavía no hay trabajos')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nuevo trabajo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir Asistente IA' })).toBeVisible();

  const missionId = await seedMission(harness, 'Misión M56 de prueba');
  const executionId = await seedPipelineExecution(harness);
  await goTo(page, 'agents');
  await goTo(page, 'my-jobs');

  await expect(page.locator('.job-item')).toHaveCount(2);
  await expect(page.getByText('2 trabajo(s) en este proyecto')).toBeVisible();
  const missionRow = page.locator(`.job-item[data-job-key="mission:${missionId}"]`);
  const executionRow = page.locator(`.job-item[data-job-key="execution:${executionId}"]`);
  await expect(missionRow.locator('.job-item-name')).toHaveText('Misión M56 de prueba');
  await expect(missionRow).toContainText('Trabajo coordinado');
  await expect(executionRow.locator('.job-item-name')).toHaveText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await expect(executionRow).toContainText('Ejecución de pruebas');
  await expect(executionRow.locator('.badge').first()).toContainText('Aprobado');
  await expect(missionRow).not.toContainText('Sin fecha');
  await expect(page.getByRole('button', { name: 'Consultar' })).toHaveCount(2);

  const search = page.getByRole('searchbox', { name: 'Buscar trabajos' });
  await search.fill('Misión M56');
  await expect(page.locator('.job-item')).toHaveCount(1);
  await expect(page.getByText('Mostrando 1 de 2 trabajo(s)')).toBeVisible();
  await expect(missionRow).toBeVisible();
  await search.fill('');

  const statusFilter = page.locator('select[aria-label="Filtrar por estado"]');
  await statusFilter.selectOption('done');
  await expect(page.locator('.job-item')).toHaveCount(1);
  await expect(executionRow).toBeVisible();
  await statusFilter.selectOption('');

  const typeFilter = page.locator('select[aria-label="Filtrar por tipo"]');
  await typeFilter.selectOption('mission');
  await expect(page.locator('.job-item')).toHaveCount(1);
  await expect(missionRow).toBeVisible();
  await typeFilter.selectOption('');

  // Filtros avanzados plegados por defecto.
  const advancedFilter = page.locator('details.filter-advanced');
  await expect(advancedFilter).not.toHaveAttribute('open', '');
  await advanceFilter(advancedFilter);
  await expect(page.getByLabel('Desde')).toBeVisible();
  await expect(page.locator('select[aria-label="Ordenar trabajos"]')).toBeVisible();
  await page.locator('select[aria-label="Ordenar trabajos"]').selectOption('old');
  await page.getByRole('button', { name: 'Limpiar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(statusFilter).toHaveValue('');
  await expect(typeFilter).toHaveValue('');
  await expect(page.locator('select[aria-label="Ordenar trabajos"]')).toHaveValue('recent');

  await search.fill('trabajo-inexistente-m56');
  await expect(page.getByText('Sin coincidencias')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(page.locator('.job-item')).toHaveCount(2);

  // Detalle: interpretacion, detalle tecnico y acciones.
  await missionRow.getByRole('button', { name: 'Consultar' }).click();
  const detail = page.locator('.job-detail-card');
  await expect(detail).toBeVisible();
  await expect(missionRow).toHaveClass(/job-item--active/);
  await expect(detail).toContainText('Detalle del trabajo');
  await expect(detail.locator('.detail-header h3')).toContainText('Misión M56 de prueba');
  await expect(detail).toContainText('Próximos pasos');
  await expect(detail).toContainText('Detalle técnico');
  const technical = detail.locator('details').filter({ hasText: 'Detalle técnico' });
  await technical.locator('summary').click();
  await expect(technical.locator('pre')).toContainText(missionId);
  await expect(detail.getByRole('button', { name: 'Ver en Resultados' })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Ver evidencias' })).toBeVisible();
  await detail.getByRole('button', { name: 'Actualizar' }).click();
  await expect(page.locator('.job-detail-card')).toBeVisible();
  await page.locator('.job-detail-card').getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('.job-detail-card')).toHaveCount(0);
  await expect(page.locator('.job-item--active')).toHaveCount(0);

  await missionRow.getByRole('button', { name: 'Consultar' }).click();
  await page.locator('.job-detail-card').getByRole('button', { name: 'Ver en Resultados' }).click();
  await expect(page).toHaveURL(/#\/results$/);
  await expect(page.locator('select[aria-label="Elegir trabajo para ver su resultado"]')).toHaveValue(`mission:${missionId}`);
  await expect(page.locator(`.result-card[data-result-job="mission:${missionId}"]`)).toBeVisible();

  await goTo(page, 'my-jobs');
  await executionRow.getByRole('button', { name: 'Consultar' }).click();
  await expect(page.locator('.job-detail-card')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await page.locator('.job-detail-card').getByRole('button', { name: 'Ver evidencias' }).click();
  await expect(page).toHaveURL(/#\/evidences$/);
  await expect(page.locator('select[aria-label="Filtrar por trabajo"]')).toHaveValue(`execution:${executionId}`);
});

async function advanceFilter(details: import('@playwright/test').Locator): Promise<void> {
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
}

test('9. Resultados: interpretacion primero, detalle tecnico expandible y cambio de trabajo', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'results');
  await expect(page.getByRole('heading', { name: 'Resultados', level: 1 })).toBeVisible();
  await expect(page.getByText('Todavía no hay resultados')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nuevo trabajo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir Asistente IA' })).toBeVisible();

  const missionId = await seedMission(harness, 'Misión para resultados M56');
  const executionId = await seedPipelineExecution(harness);
  await goTo(page, 'agents');
  await goTo(page, 'results');

  const picker = page.locator('select[aria-label="Elegir trabajo para ver su resultado"]');
  await expect(picker.locator('option')).toHaveCount(2);
  const optionTexts = await picker.locator('option').allTextContents();
  expect(optionTexts.some((label) => label.startsWith('Ejecución · Ejecución de pruebas · SUITE-demo-qaa-web · '))).toBe(true);
  expect(optionTexts.some((label) => label.startsWith('Trabajo coordinado · Misión para resultados M56 · '))).toBe(true);
  await picker.selectOption(`execution:${executionId}`);

  const card = page.locator(`.result-card[data-result-job="execution:${executionId}"]`);
  await expect(card).toBeVisible();
  const panel = card.locator('.result-panel');
  await expect(panel).toHaveClass(/result-panel--pass/);
  await expect(panel.locator('.result-headline')).toHaveText('La ejecución terminó correctamente.');
  await expect(panel.locator('.result-what')).toContainText('Se ejecutó una corrida de pruebas de la suite SUITE-demo-qaa-web');
  await expect(panel.locator('.result-badges')).toContainText('Aprobado');
  await expect(panel.locator('.result-badges')).toContainText('Listo');
  await expect(panel.locator('dl.result-meta')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await expect(panel.locator('h4', { hasText: 'Qué encontramos' })).toBeVisible();
  await expect(panel).toContainText('3 de 3 caso(s) aprobados.');
  await expect(panel.locator('h4', { hasText: 'Próximos pasos' })).toBeVisible();
  await expect(panel).toContainText('No hay acciones urgentes: el resultado fue aprobado.');

  const technical = card.locator('details.result-technical');
  await expect(technical).not.toHaveAttribute('open', '');
  await expect(technical.locator(':scope > pre')).toBeHidden();
  await technical.locator('summary').first().click();
  await expect(technical.locator(':scope > pre')).toBeVisible();
  await expect(technical.locator(':scope > pre')).toContainText('"execution_id"');
  await expect(technical.locator(':scope > pre')).toContainText(executionId);
  const nested = technical.locator('details').filter({ hasText: 'Identificadores del trabajo' });
  await nested.locator('summary').click();
  await expect(nested).toBeVisible();
  await expect(nested).toContainText('PROJ-API');
  await expect(nested).toContainText('execution');
  await expect(nested).toContainText(executionId);

  await expect(card.getByRole('button', { name: 'Ver en Mis trabajos' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Ver evidencias' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Abrir Alertas y calidad' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Actualizar' })).toBeVisible();

  await picker.selectOption(`mission:${missionId}`);
  const missionCard = page.locator(`.result-card[data-result-job="mission:${missionId}"]`);
  await expect(missionCard).toBeVisible();
  await expect(missionCard.locator('.result-headline')).toContainText(/trabajo coordinado/i);
  await expect(missionCard.locator('.result-what')).toContainText('Misión para resultados M56');
  await missionCard.getByRole('button', { name: 'Ver en Mis trabajos' }).click();
  await expect(page).toHaveURL(/#\/my-jobs$/);
  await expect(page.locator('.job-detail-card')).toContainText('Misión para resultados M56');

  await goTo(page, 'results');
  await page.locator('select[aria-label="Elegir trabajo para ver su resultado"]').selectOption(`execution:${executionId}`);
  const execCard = page.locator(`.result-card[data-result-job="execution:${executionId}"]`);
  await expect(execCard).toBeVisible();
  await execCard.getByRole('button', { name: 'Abrir Alertas y calidad' }).click();
  await expect(page).toHaveURL(/#\/quality$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/calidad/i);
});

test('10. Evidencias: agrupacion por trabajo, filtros, vista previa, descarga y permisos explicados', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'evidences');
  await expect(page.getByRole('heading', { name: 'Evidencias', level: 1 })).toBeVisible();
  await expect(page.getByText('Todavía no hay evidencias')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver mis trabajos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nuevo trabajo' })).toBeVisible();

  const executionId = await seedPipelineExecution(harness);
  seedTrace(harness);
  await goTo(page, 'agents');
  await goTo(page, 'evidences');

  await expect(page.getByText(/\d+ evidencia\(s\) en 2 grupo\(s\)/)).toBeVisible();
  const execGroup = page.locator(`.evidence-group[data-evidence-group="execution:${executionId}"]`);
  const traceGroup = page.locator('.evidence-group[data-evidence-group="unlinked"]');
  await expect(execGroup).toBeVisible();
  await expect(execGroup.locator('.evidence-group-title')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await expect(execGroup.getByRole('button', { name: 'Abrir trabajo' })).toBeVisible();
  await expect(execGroup.locator('.evidence-item').filter({ hasText: 'Listo para ver o descargar' }).first()).toBeVisible();
  await expect(execGroup.locator('.evidence-item').filter({ hasText: 'Sin vista previa ni descarga' }).first()).toBeVisible();
  await expect(traceGroup).toBeVisible();
  await expect(traceGroup.locator('.evidence-group-title')).toContainText('Otros registros de evidencia');
  await expect(traceGroup.locator('.evidence-item')).toHaveCount(1);

  const filter = page.locator('select[aria-label="Filtrar por trabajo"]');
  await expect(filter.locator('option').first()).toContainText('Todos los trabajos');
  await expect(filter.locator('option')).toContainText([
    /Todos los trabajos/,
    /Ejecución de pruebas · SUITE-demo-qaa-web \(\d+\)/,
    /Otros registros de evidencia \(1\)/,
  ]);
  await filter.selectOption('unlinked');
  await expect(page.locator('.evidence-group')).toHaveCount(1);
  await expect(traceGroup).toBeVisible();
  await expect(execGroup).toHaveCount(0);
  await expect(page.getByText('Mostrando 1 de')).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Buscar evidencias' });
  await search.fill('evidencia-ui');
  await expect(traceGroup.locator('.evidence-item')).toHaveCount(1);
  await search.fill('evidencia-inexistente-m56');
  await expect(page.getByText('Sin coincidencias')).toBeVisible();
  await page.getByRole('button', { name: 'Limpiar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(filter).toHaveValue('');
  await expect(page.locator('.evidence-group')).toHaveCount(2);

  // Registro de trazabilidad: disponible con motivo explicado, sin acciones habilitadas.
  await traceGroup.getByRole('button', { name: 'Ver detalle' }).click();
  const traceDetail = page.locator('#evidence-detail .evidence-detail');
  await expect(traceDetail).toBeVisible();
  await expect(traceDetail.locator('.badge').first()).toContainText('No disponible');
  await expect(traceDetail.locator('.evidence-unavailable')).toContainText('registro de evidencia de trazabilidad');
  await expect(traceDetail.getByRole('button', { name: 'Vista previa' })).toBeDisabled();
  await expect(traceDetail.getByRole('button', { name: 'Descargar' })).toBeDisabled();
  const traceTech = traceDetail.locator('details').filter({ hasText: 'Detalle técnico' });
  await traceTech.locator('summary').click();
  await expect(traceTech).toContainText('qa/evidence/evidencia-ui.json');
  await expect(traceTech).toContainText('trace');
  await traceDetail.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('#evidence-detail .evidence-detail')).toHaveCount(0);

  // Evidencia real de ejecucion: vista previa, descarga y apertura del trabajo.
  const availableItem = execGroup.locator('.evidence-item').filter({ hasText: 'Listo para ver o descargar' }).first();
  await availableItem.getByRole('button', { name: 'Ver detalle' }).click();
  const detail = page.locator('#evidence-detail .evidence-detail');
  await expect(detail).toBeVisible();
  await expect(detail.locator('.badge').first()).toContainText('Disponible');
  await expect(detail.locator('.evidence-unavailable')).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Vista previa' })).toBeEnabled();
  await expect(detail.getByRole('button', { name: 'Descargar' })).toBeEnabled();
  await expect(detail.getByRole('button', { name: 'Abrir trabajo' })).toBeVisible();
  await detail.getByRole('button', { name: 'Vista previa' }).click();
  await expect(page.locator('#evidence-preview .evidence-preview-content')).toBeVisible();
  await expect(
    page.locator('#evidence-preview .evidence-preview-json, #evidence-preview .evidence-preview-text, #evidence-preview .evidence-preview-image').first(),
  ).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    detail.getByRole('button', { name: 'Descargar' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.[A-Za-z0-9]+$/);
  await expect(page.locator('.toast').filter({ hasText: 'Descarga iniciada' })).toBeVisible();

  await detail.getByRole('button', { name: 'Abrir trabajo' }).click();
  await expect(page).toHaveURL(/#\/my-jobs$/);
  await expect(page.locator('.job-detail-card')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
});

test('11. Asistente IA: ejemplos, revision previa, opciones avanzadas, limitaciones y permisos viewer', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'assistant');
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();
  // M-58: el Asistente ahora persiste conversaciones; se actualiza la copy obsoleta de M-56.
  await expect(page.getByText(/Las conversaciones se guardan en el servidor/)).toBeVisible();
  await expect(page.locator('.assistant-limitation')).toContainText('Limitación conocida: cada conversación procesa un pedido por vez.');

  const examples = page.locator('.assistant-examples button');
  await expect(page.locator('.assistant-examples')).toBeVisible();
  await expect(examples).toHaveText([
    'Revisá la calidad de este proyecto y resumí los problemas encontrados.',
    'Analizá las pruebas disponibles y decime qué falta cubrir.',
    'Mostrame los resultados de la última ejecución.',
    'Revisá los problemas pendientes y priorizá los más riesgosos.',
  ]);
  await examples.first().click();
  await expect(page.getByLabel('Instrucción')).toHaveValue('Revisá la calidad de este proyecto y resumí los problemas encontrados.');
  await expect(page.locator('.assistant-examples')).toBeHidden();

  const advanced = page.locator('#assistant-advanced');
  await expect(advanced).not.toHaveAttribute('open', '');
  await advanced.locator('summary').click();
  const responsible = page.getByLabel('Responsable');
  await expect(responsible).toHaveValue('auto');
  await expect(responsible.locator('option')).toHaveCount(17);
  await expect(page.getByLabel('Prioridad')).toHaveValue('MEDIUM');
  await expect(page.getByLabel('Prioridad').locator('option')).toHaveText(['Normal', 'Alta', 'Crítica']);
  await responsible.selectOption('test-designer');

  await page.getByRole('button', { name: 'Revisar pedido' }).click();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toBeVisible();
  const review = page.locator('.detail-host').filter({ hasText: 'Revisá el pedido antes de ejecutar' });
  await expect(review).toContainText('Proyecto API M-31 · PROJ-API');
  await expect(review).toContainText('Revisá la calidad de este proyecto y resumí los problemas encontrados.');
  await expect(review).toContainText('Diseñador de pruebas');
  await expect(review.locator('dt').filter({ hasText: 'Prioridad' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ejecutar' })).toBeDisabled();
  await expect(page.getByText('La sesión no tiene permiso para ejecutar agentes.')).toBeVisible();
  await page.getByRole('button', { name: 'Editar' }).click();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toHaveCount(0);
  await expect(page.getByLabel('Instrucción')).toHaveValue(/Revisá la calidad/);

  await expect(page.getByText('Trabajos recientes')).toBeVisible();
  const history = page.getByRole('table', { name: 'Historial reciente de trabajos' });
  await expect(history).toBeVisible();
  await expect(history).toContainText('Todavía no pediste ningún trabajo.');
  await expect(page.getByRole('searchbox', { name: 'Buscar en Historial reciente de trabajos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver todos en Mis trabajos' })).toBeVisible();
});

test('12. Asistente IA: validacion, estado de procesamiento, error de API con detalle tecnico y reintento', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'assistant');
  const instruction = page.getByLabel('Instrucción');
  await instruction.fill('abc');
  await page.getByRole('button', { name: 'Revisar pedido' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Escribí una instrucción un poco más detallada' })).toBeVisible();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toHaveCount(0);

  await instruction.fill('Revisá la calidad del proyecto y contame qué encontrás.');
  await page.getByRole('button', { name: 'Revisar pedido' }).click();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ejecutar' })).toBeEnabled();
  await page.getByRole('button', { name: 'Editar' }).click();
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Revisar pedido' }).click();

  let posts = 0;
  await page.route('**/api/v1/projects/PROJ-API/missions*', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/missions')) {
      posts += 1;
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Falla simulada Asistente M56' }, request_id: 'req-m56-assistant' }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole('button', { name: 'Ejecutar' }).click();
  await expect(page.getByRole('button', { name: 'Procesando...' })).toBeDisabled();
  await expect(page.getByText('QANTERA está procesando tu pedido. Esto puede demorar unos segundos...')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('El servidor tuvo un problema. Intentá nuevamente en unos instantes.')).toBeVisible();
  const details = page.locator('.state--error details').filter({ hasText: 'Detalles técnicos' });
  await details.locator('summary').click();
  await expect(details.locator('pre').first()).toContainText('Falla simulada Asistente M56');

  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => posts).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible({ timeout: 15_000 });
  await page.unroute('**/api/v1/projects/PROJ-API/missions*');
});

test('13. Agentes: directorio, filtros, detalle por pestanas con teclado y handoff al Asistente', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'agents');
  await expect(page.getByRole('heading', { name: 'Agentes', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Resumen de agentes' }).locator('.stat')).toHaveCount(4);
  await expect(page.getByText('Cómo se organizan')).toBeVisible();
  await expect(page.locator('.agent-card')).toHaveCount(16);

  const designer = page.locator('.agent-card[data-agent-id="test-designer"]');
  await expect(designer.getByRole('heading', { level: 3 })).toHaveText('Diseñador de pruebas');
  await expect(designer).toContainText('test-designer');
  await expect(designer).toContainText('Diseña casos y escenarios de prueba');
  await expect(designer.locator('.agent-card-desc')).not.toBeEmpty();
  await expect(designer.locator('.badge').first()).toContainText('Disponible');
  await expect(designer.getByRole('button', { name: 'Ver detalle' })).toBeVisible();
  await expect(designer.getByRole('button', { name: 'Pedir tarea' })).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Buscar agentes' });
  await search.fill('test-designer');
  // La busqueda tambien encuentra api-test-designer porque su ID contiene el termino.
  await expect(page.locator('.agent-card')).toHaveCount(2);
  await expect(designer).toBeVisible();
  await expect(page.locator('.agent-card[data-agent-id="api-test-designer"]')).toBeVisible();
  await expect(page.getByText('2 de 16 agentes')).toBeVisible();
  await search.fill('');
  const roleFilter = page.locator('select[aria-label="Filtrar por rol"]');
  await roleFilter.selectOption('primary');
  await expect(page.locator('.agent-card')).toHaveCount(1);
  await expect(page.locator('.agent-card[data-agent-id="qa-lead"]')).toBeVisible();
  await roleFilter.selectOption('');
  await expect(page.locator('.agent-card')).toHaveCount(16);

  await designer.getByRole('button', { name: 'Ver detalle' }).click();
  const detail = page.locator('.agent-detail-card');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: 'Agente test-designer' })).toBeVisible();
  const tabs = detail.getByRole('tab');
  await expect(tabs).toHaveCount(6);
  const resumen = detail.getByRole('tab', { name: 'Resumen' });
  await expect(resumen).toHaveAttribute('aria-selected', 'true');
  await detail.getByRole('tab', { name: 'Capacidades' }).click();
  await expect(detail.getByRole('tab', { name: 'Capacidades' })).toHaveAttribute('aria-selected', 'true');
  await expect(detail.locator('#agent-tabpanel')).toContainText('Capacidades');

  await detail.getByRole('tab', { name: 'Capacidades' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(detail.getByRole('tab', { name: 'Herramientas y skills' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(detail.getByRole('tab', { name: 'Configuración avanzada' })).toHaveAttribute('aria-selected', 'true');
  await expect(detail.locator('#agent-tabpanel')).toContainText('Permisos');
  await expect(detail.getByRole('table', { name: 'Permisos del agente' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(resumen).toHaveAttribute('aria-selected', 'true');

  await detail.getByRole('tab', { name: 'Delegaciones' }).click();
  await expect(detail.locator('#agent-tabpanel')).toContainText('Este agente no delega trabajo.');
  await detail.getByRole('tab', { name: 'Herramientas y skills' }).click();
  await expect(detail.getByRole('button', { name: 'Abrir catálogo de skills' })).toBeVisible();
  await detail.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('.agent-detail-card')).toHaveCount(0);

  await designer.getByRole('button', { name: 'Pedir tarea' }).click();
  await expect(page).toHaveURL(/#\/assistant$/);
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();
  await expect(page.getByText('Se preseleccionó Diseñador de pruebas. Podés cambiarlo en Opciones avanzadas.')).toBeVisible();
  await expect(page.locator('#assistant-advanced')).toHaveAttribute('open', '');
  await expect(page.getByLabel('Responsable')).toHaveValue('test-designer');
});

test('14. Configuracion: preferencias de usuario, modo, densidad persistente, admin por permisos y datos reales', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'configuration');
  await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();

  const compose = page.locator('.preferences-card');
  await expect(compose).toContainText('Preferencias de usuario');
  await expect(compose).toContainText('Modo de experiencia');
  await expect(compose).toContainText('Apariencia');
  await expect(compose.locator('[data-config-mode="simple"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(compose.locator('[data-config-mode="simple"]')).toHaveClass(/choice-btn--active/);
  await expect(compose.locator('[data-config-mode="advanced"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(compose.locator('[data-config-density="comfortable"]')).toHaveAttribute('aria-pressed', 'true');

  // En modo simple las opciones admin quedan bajo demanda; nunca se muestran sin permiso.
  await expect(page.locator('.advanced-mode-card')).toBeVisible();
  await expect(page.locator('.admin-links')).toHaveCount(0);
  await page.getByRole('button', { name: 'Activar modo avanzado' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'advanced');
  await expect(page.locator('details[data-nav-group]')).toHaveCount(7);
  await expect(page.locator('.admin-links-card [data-admin-link]')).toHaveCount(8);
  for (const id of ['projects', 'admin', 'security', 'audit', 'audit-center', 'organizations', 'onboarding', 'integrations']) {
    await expect(page.locator(`[data-admin-link="${id}"]`), id).toBeVisible();
  }
  await page.locator('[data-admin-link="admin"]').click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.locator('[data-nav-id="admin"]')).toHaveAttribute('aria-current', 'page');

  await goTo(page, 'configuration');
  await page.locator('[data-config-mode="simple"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'simple');
  await expect(page.locator('.toast').filter({ hasText: 'Modo simple activado' })).toBeVisible();
  await expect(page.locator('.advanced-mode-card')).toBeVisible();
  await expect(page.locator('.admin-links')).toHaveCount(0);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label')).toHaveCount(8);

  // Densidad: cambio, toast, clase visual y persistencia tras recargar.
  await page.locator('[data-config-density="compact"]').click();
  await expect(page.locator('.toast').filter({ hasText: 'Densidad compacta aplicada' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/density--compact/);
  expect(await page.evaluate(() => window.localStorage.getItem('agente-qaa.dashboard.density'))).toBe('compact');
  expect(await page.evaluate(() => window.localStorage.getItem('agente-qaa.dashboard.mode'))).toBe('simple');
  await login(page, harness, harness.api.tokens.admin);
  await expect(page.locator('html')).toHaveClass(/density--compact/);
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'simple');
  await goTo(page, 'configuration');
  await expect(page.locator('[data-config-density="compact"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-config-density="comfortable"]').click();
  await expect(page.locator('.toast').filter({ hasText: 'Densidad cómoda aplicada' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/density--compact/);

  // Configuracion real de plataforma: solo lectura y sin secretos.
  await expect(page.getByRole('heading', { name: 'Configuración de la plataforma' })).toBeVisible();
  await expect(page.locator('.stat-grid[aria-label="Resumen de configuracion"] .stat').filter({ hasText: 'SSO' }).locator('.stat-value')).toHaveText('NO');
  await expect(page.getByRole('table', { name: 'Integraciones configuradas' }).locator('tbody tr').filter({ hasText: 'jira-xray' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Operaciones de escritura' }).locator('tbody tr').filter({ hasText: 'agent_config' })).toContainText('NO DISPONIBLE');
  await expect(page.getByText('Configuración completa (segura)')).toBeVisible();
  const content = await page.content();
  expect(content).not.toContain(harness.api.tokens.admin);
  expect(content).not.toContain('m31-github-secret');
});

test('15. Permisos: viewer conserva restricciones reales en modo simple, avanzado y Nuevo trabajo', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label')).toHaveCount(8);
  await page.evaluate(() => { window.location.hash = '#/admin'; });
  await expect(page.getByText('Permiso insuficiente')).toBeVisible();
  await expect(page.getByText('La sesion no tiene permiso users:read.')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#/security'; });
  await expect(page.getByText('La sesion no tiene permiso security:read.')).toBeVisible();

  await goTo(page, 'overview');
  await switchAdvanced(page);
  await expect(page.locator('[data-nav-id="admin"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="security"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="audit"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="audit-center"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="organizations"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="onboarding"]')).toHaveCount(0);
  await expect(page.locator('[data-nav-id="projects"]')).toBeVisible();
  await expect(page.locator('[data-nav-id="executions"]')).toBeVisible();

  // Cambiar de modo no otorga permisos: el hash directo sigue bloqueado en el servidor/UI.
  await page.evaluate(() => { window.location.hash = '#/admin'; });
  await expect(page.getByText('La sesion no tiene permiso users:read.')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#/quality'; });
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/calidad/i);

  // Pasar a simple desde una seccion tecnica redirige al inicio.
  await switchSimple(page);
  await expect(page).toHaveURL(/#\/overview$/);

  // Viewer en Agentes: sin acciones de ejecucion.
  await goTo(page, 'agents');
  await expect(page.locator('.agent-card')).toHaveCount(16);
  await expect(page.getByRole('button', { name: 'Pedir tarea' })).toHaveCount(0);
  await page.locator('.agent-card[data-agent-id="test-designer"]').getByRole('button', { name: 'Ver detalle' }).click();
  await expect(page.locator('.agent-detail-card')).toBeVisible();
  await expect(page.locator('.agent-detail-card').getByRole('button', { name: 'Pedir tarea' })).toHaveCount(0);
  await expect(page.locator('.agent-detail-card').getByRole('button', { name: 'Pedir una tarea' })).toHaveCount(0);
  await expect(page.locator('.agent-detail-card').getByRole('tab', { name: 'Resumen' })).toBeVisible();

  // Viewer en Configuracion: solo ve enlaces administrativos permitidos.
  await goTo(page, 'configuration');
  await expect(page.locator('.advanced-mode-card')).toBeVisible();
  await expect(page.locator('.admin-links')).toHaveCount(0);
  await page.getByRole('button', { name: 'Activar modo avanzado' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'advanced');
  // Viewer tiene permisos reales de lectura para Proyectos e Integraciones, no para administracion/seguridad/auditoria.
  await expect(page.locator('[data-admin-link]')).toHaveCount(2);
  await expect(page.locator('[data-admin-link="projects"]')).toBeVisible();
  await expect(page.locator('[data-admin-link="integrations"]')).toBeVisible();
  await expect(page.locator('[data-admin-link="admin"]')).toHaveCount(0);
  await expect(page.locator('[data-admin-link="security"]')).toHaveCount(0);
  await expect(page.locator('[data-admin-link="audit"]')).toHaveCount(0);
  await expect(page.locator('[data-admin-link="audit-center"]')).toHaveCount(0);
  await expect(page.locator('[data-admin-link="organizations"]')).toHaveCount(0);
  await expect(page.locator('[data-admin-link="onboarding"]')).toHaveCount(0);

  // Viewer en Nuevo trabajo: capacidades no permitidas deshabilitadas con motivo y permisos reales.
  await goTo(page, 'new-job');
  for (const id of ['coordinated', 'execution', 'quality', 'agent']) {
    await expect(page.locator(`[data-capability="${id}"]`)).toHaveAttribute('data-available', 'false');
    await expect(page.locator(`[data-capability="${id}"]`)).toHaveClass(/choice-card--disabled/);
  }
  await expect(page.locator('[data-capability="coverage"]')).toHaveAttribute('data-available', 'true');
  await page.locator('[data-capability="coordinated"]').click();
  await expect(page.locator('[data-capability="coordinated"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.field-error[role="alert"]')).toContainText('Tu sesión no tiene permiso para crear y ejecutar trabajos coordinados.');
  await expect(page.locator('.field-error[role="alert"]')).toContainText('mission:create, agent:execute');
  await expect(page.locator('.toast').filter({ hasText: 'Tu sesión no tiene permiso para crear y ejecutar trabajos coordinados.' })).toBeVisible();
  await page.locator('[data-capability="coverage"]').click();
  await expect(page.locator('[data-capability="coverage"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
});

test('16. Interactividad y errores: Mis trabajos con fallo total/parcial, mensaje comprensible, detalle tecnico y reintento', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  const fail = (message: string) => ({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message }, request_id: 'req-m56-jobs' }),
  });
  const matchGet = (pattern: RegExp) => async (route: import('@playwright/test').Route) => {
    if (route.request().method() === 'GET' && pattern.test(new URL(route.request().url()).pathname)) {
      await route.fulfill(fail('Backend caido M56'));
      return;
    }
    await route.continue();
  };
  const missionsPattern = /\/api\/v1\/projects\/PROJ-API\/missions$/;
  const executionsPattern = /\/api\/v1\/projects\/PROJ-API\/executions$/;
  const tasksPattern = /\/api\/v1\/projects\/PROJ-API\/agent-tasks$/;
  await page.route('**/api/v1/projects/PROJ-API/missions*', matchGet(missionsPattern));
  await page.route('**/api/v1/projects/PROJ-API/executions*', matchGet(executionsPattern));
  await page.route('**/api/v1/projects/PROJ-API/agent-tasks*', matchGet(tasksPattern));

  await goTo(page, 'my-jobs');
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible();
  await expect(page.getByText('El servidor tuvo un problema. Intentá nuevamente en unos instantes.')).toBeVisible();
  const errorBox = page.locator('.state--error');
  const details = errorBox.locator('details').filter({ hasText: 'Detalles técnicos' });
  await details.locator('summary').click();
  await expect(details.locator('pre').first()).toContainText('Backend caido M56');
  await expect(details).toContainText('req-m56-jobs');
  await page.unroute('**/api/v1/projects/PROJ-API/missions*');
  await page.unroute('**/api/v1/projects/PROJ-API/executions*');
  await page.unroute('**/api/v1/projects/PROJ-API/agent-tasks*');
  await errorBox.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Todavía no hay trabajos')).toBeVisible();

  // Fallo parcial: una fuente falla y las demas siguen mostrando trabajos reales.
  const missionId = await seedMission(harness, 'Misión con fuente parcial M56');
  const executionId = await seedPipelineExecution(harness);
  await page.route('**/api/v1/projects/PROJ-API/missions*', matchGet(missionsPattern));
  await goTo(page, 'agents');
  await goTo(page, 'my-jobs');
  const notice = page.locator('.notice--warn[role="status"]');
  await expect(notice).toContainText('Algunas fuentes de trabajos no se pudieron consultar en este momento:');
  await expect(notice).toContainText('Trabajos coordinados: El servidor tuvo un problema. Intentá nuevamente en unos instantes.');
  await expect(page.locator(`.job-item[data-job-key="execution:${executionId}"]`)).toBeVisible();
  await expect(page.locator(`.job-item[data-job-key="mission:${missionId}"]`)).toHaveCount(0);
  await page.unroute('**/api/v1/projects/PROJ-API/missions*');
});

test('17. Accesibilidad automatizada y responsive de las pantallas M-56', async ({ page }) => {
  await seedPipelineExecution(harness);
  await seedMission(harness, 'Misión accesibilidad M56');
  seedTrace(harness);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page, harness, harness.api.tokens.admin);
  const routes = ['overview', 'assistant', 'new-job', 'my-jobs', 'results', 'evidences', 'agents', 'configuration'];
  for (const route of routes) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(250);
    const scan = await scanAccessibility(page, `DASHBOARD-${route.toUpperCase()}-M56`, 'chromium');
    expect(scan.scanCompleted, route).toBe(true);
    const severe = scan.findings.filter((f) => f.severity === 'critical' || f.severity === 'serious');
    expect(severe, `${route}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of routes) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    const dimensions = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      docScroll: document.documentElement.scrollWidth,
      bodyScroll: document.body.scrollWidth,
    }));
    expect(dimensions.docScroll, `${route}@mobile`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
    expect(dimensions.bodyScroll, `${route}@mobile`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
  }
  await goTo(page, 'overview');
  const toggle = page.getByRole('button', { name: 'Alternar navegacion' });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#sidebar')).toHaveClass(/sidebar--open/);
  await page.getByRole('button', { name: 'Cerrar navegacion' }).click();
  await expect(page.locator('#sidebar')).not.toHaveClass(/sidebar--open/);
});

test('18. Recorrido integral: las 36 rutas renderizan con errores explicados y controles accesibles', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page, harness, harness.api.tokens.admin);
  for (const route of ROUTES) {
    await goTo(page, route.id);
    await expect(page.getByRole('heading', { level: 1 }), route.id).toBeVisible({ timeout: 20_000 });
    const errorStates = page.locator('.state--error:visible');
    const errorCount = await errorStates.count();
    if (errorCount > 0) {
      // Los servicios opcionales no inyectados en el harness (multi-tenancy,
      // comercial) deben degradar con un mensaje comprensible y sin codigos internos.
      const message = await errorStates.first().innerText();
      expect(message, route.id).toContain('falta configurar un servicio');
      expect(message, route.id).not.toContain('DEPENDENCY_NOT_CONFIGURED');
      expect(await errorStates.first().getByRole('button', { name: 'Reintentar' }).count(), route.id).toBe(0);
    }
    const issues = await page.evaluate(() => {
      const bad: string[] = [];
      const visible = (node: Element): boolean => {
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      for (const node of document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')) {
        if (!visible(node)) continue;
        const element = node as HTMLElement;
        let name = (element.getAttribute('aria-label') || element.getAttribute('title') || '').trim();
        if (!name && (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement)) {
          const label = node.id ? document.querySelector(`label[for="${CSS.escape(node.id)}"]`) : null;
          const wrapping = node.closest('label');
          name = ((label?.textContent ?? '') || (wrapping?.textContent ?? '') || node.getAttribute('placeholder') || '').trim();
        }
        if (!name && !(node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement)) {
          name = (element.textContent || '').trim();
        }
        if (!name) bad.push(`${node.tagName.toLowerCase()}.${element.className}`);
      }
      const deadAnchors = [...document.querySelectorAll('a[href="#"]')].filter(visible).length;
      return { bad, deadAnchors };
    });
    expect(issues.bad, route.id).toEqual([]);
    expect(issues.deadAnchors, route.id).toBe(0);
  }
});
