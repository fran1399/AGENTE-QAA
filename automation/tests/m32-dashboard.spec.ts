/**
 * M-32 - Dashboard central: pruebas de UI contra API M-31 real.
 */
import { test, expect } from '@playwright/test';

import { scanAccessibility } from '../runner/accessibility.js';
import { api } from './m31-helpers.js';
import {
  createM32Harness,
  goTo,
  login,
  seedAutomationDesign,
  seedMission,
  seedObservability,
  seedPipelineExecution,
  seedTrace,
  type M32Harness,
} from './m32-helpers.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

let harness: M32Harness;

test.beforeEach(async () => {
  harness = await createM32Harness('dashboard');
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

test('1. inicia la aplicacion y autentica contra M-31', async ({ page }) => {
  await page.goto(harness.pageUrl);
  await expect(page.getByRole('heading', { name: 'QANTERA' })).toBeVisible();
  await expect(page.getByText(/AGENTE-QAA technical identifier/)).toBeVisible();
  await expect(page.getByLabel('Servidor API')).toHaveValue(harness.api.baseUrl);
  await page.getByLabel('API key').fill(harness.api.tokens.admin);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('navigation', { name: 'Navegacion principal' })).toBeVisible();
  await expect(page.getByLabel('Proyecto activo')).toHaveValue('PROJ-API');
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
});

test('2. navega por todas las secciones autorizadas', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  const sections: Array<[string, string]> = [
    ['workspace', 'Workspace'],
    ['projects', 'Proyectos'],
    ['applications', 'Aplicaciones y entornos'],
    ['missions', 'Misiones'],
    ['executions', 'Ejecuciones QA'],
    ['automations', 'Automatizaciones'],
    ['agents', 'Agentes'],
    ['agent-evaluation', 'Evaluacion de agentes'],
    ['skills', 'Skills y MCP'],
    ['memory', 'Memoria y conocimiento'],
    ['evals', 'EVALS'],
    ['metrics', 'Metricas y calidad'],
    ['quality', 'Alertas y calidad continua'],
    ['observability', 'Observabilidad'],
    ['traceability', 'Trazabilidad y evidencias'],
    ['integrations', 'Integraciones'],
    ['pipelines', 'CI/CD'],
    ['budgets', 'Presupuestos y politicas'],
    ['approvals', 'Aprobaciones'],
    ['admin', 'Administracion'],
    ['security', 'Seguridad'],
    ['audit', 'Auditoria'],
    ['audit-center', 'Centro de auditoria'],
    ['configuration', 'Configuración'],
    ['overview', 'Inicio'],
  ];
  for (const [id, title] of sections) {
    await goTo(page, id);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }
});

test('3. rechaza una API key invalida y no entra al Dashboard', async ({ page }) => {
  await page.goto(harness.pageUrl);
  await page.getByLabel('API key').fill('token-invalido');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: 'API key invalida' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navegacion principal' })).toHaveCount(0);
});

test('4. rol viewer: solo lectura, sin acciones de escritura ni auditoria', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await expect(page.locator('[data-nav-id="audit"]')).toHaveCount(0);
  await goTo(page, 'missions');
  await expect(page.getByText('no tiene permiso mission:create')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Crear mision' })).toHaveCount(0);
  await goTo(page, 'executions');
  await expect(page.getByRole('button', { name: 'Iniciar ejecucion' })).toHaveCount(0);
});

test('5. rol tester: puede crear mision e iniciar ejecucion, no aprobar', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'missions');
  await expect(page.getByRole('button', { name: 'Crear mision' })).toBeVisible();
  await goTo(page, 'executions');
  await expect(page.getByRole('button', { name: 'Iniciar ejecucion' })).toBeVisible();
  await expect(page.locator('[data-nav-id="audit"]')).toHaveCount(0);
});

test('6. cambio de proyecto activo actualiza el contexto', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  const selector = page.getByLabel('Proyecto activo');
  await expect(selector).toHaveValue('PROJ-API');
  await selector.selectOption('PROJ-OTHER');
  await expect(selector).toHaveValue('PROJ-OTHER');
  await goTo(page, 'projects');
  await expect(page.getByRole('heading', { name: /Proyecto activo: Proyecto aislado/ })).toBeVisible();
});

test('7. aislamiento: una key solo ve sus proyectos autorizados', async ({ page }) => {
  await login(page, harness, harness.api.tokens.other);
  await goTo(page, 'projects');
  const rows = page.locator('table tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('PROJ-OTHER');
  await expect(page.getByText('PROJ-API')).toHaveCount(0);
});

test('8. inicio: trabajos recientes reales desde M-31', async ({ page }) => {
  await seedPipelineExecution(harness);
  await seedMission(harness, 'Mision reciente visible en Inicio');
  await login(page, harness, harness.api.tokens.admin);
  // M-56: Inicio muestra trabajos recientes comprensibles, sin volcar métricas ni IDs internos.
  const missionRow = page.locator('.recent-job[data-recent-job^="mission:"]').first();
  await expect(missionRow).toContainText('Mision reciente visible en Inicio');
  const executionRow = page.locator('.recent-job[data-recent-job^="execution:"]').first();
  await expect(executionRow).toContainText('Ejecución de pruebas');
  await expect(page.locator('.recent-job').first()).toBeVisible();
});
test('9. misiones: crear desde UI y abrir detalle con tareas y agentes', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'missions');
  await page.getByLabel('Objetivo').fill('Mision creada desde el Dashboard');
  await page.getByLabel('Prioridad', { exact: true }).selectOption('HIGH');
  await page.getByRole('button', { name: 'Crear mision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Mision creada' })).toBeVisible();
  const firstRow = page.locator('table tbody tr').first();
  await expect(firstRow).toBeVisible();
  const missionId = (await firstRow.locator('code').first().textContent())!.trim();
  await firstRow.click();
  await expect(page.getByRole('heading', { name: `Mision ${missionId}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tareas' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Agentes asignados' })).toBeVisible();
});

test('10. misiones: cancelacion desde detalle respeta dialogo y estado real', async ({ page }) => {
  const missionId = await seedMission(harness, 'Mision para cancelar desde UI');
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'missions');
  await page.locator('table tbody tr').filter({ hasText: missionId }).click();
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'prompt') void dialog.accept('motivo UI');
    else void dialog.accept();
  });
  await page.getByRole('button', { name: 'Solicitar cancelacion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Cancelacion procesada' })).toBeVisible();
  await expect(page.locator('table tbody tr').filter({ hasText: missionId })).toContainText('CANCELLED');
});

test('11. ejecuciones: iniciar desde UI ejecuta M-30 y agrega la fila', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'executions');
  await page.getByLabel('Politica M-30').selectOption('POLICY-FULL');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Iniciar ejecucion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Ejecucion' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('table tbody tr').first()).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toContainText('PASS');
});

test('12. ejecuciones: detalle con casos, reporte y quality gate', async ({ page }) => {
  const executionId = await seedPipelineExecution(harness);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'executions');
  await page.locator('table tbody tr').filter({ hasText: executionId }).click();
  await expect(page.getByRole('heading', { name: `Ejecucion ${executionId}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Casos' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Reportes y quality gate' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Evidencias autorizadas' })).toBeVisible();
});

test('13. evidencias: abrir contenido autorizado de una ejecucion', async ({ page }) => {
  const executionId = await seedPipelineExecution(harness);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'executions');
  await page.locator('table tbody tr').filter({ hasText: executionId }).click();
  const firstView = page.getByRole('button', { name: 'Ver' }).first();
  await expect(firstView).toBeVisible();
  await firstView.click();
  await expect(page.getByRole('heading', { name: /Evidencia / })).toBeVisible();
  await expect(page.locator('#evidence-content .code-block').first()).toBeVisible();
});

test('14. automatizaciones: generar, validar y READY con aprobador lead', async ({ page }) => {
  const designId = seedAutomationDesign(harness);
  await login(page, harness, harness.api.tokens.lead);
  await goTo(page, 'automations');
  await page.getByLabel('Design ID').fill(designId);
  await page.getByLabel('Target URL (opcional)').fill('http://127.0.0.1:4173/');
  await page.getByRole('button', { name: 'Solicitar generacion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Automatizacion generada' })).toBeVisible();
  await page.locator('table tbody tr').first().getByRole('button', { name: 'Validar' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Validacion:' })).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('table tbody tr').first().getByRole('button', { name: 'READY' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Estado: READY' })).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toContainText('READY');
});

test('15. metricas: proyecto y suite desde M-23/M-29', async ({ page }) => {
  const project = harness.api.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'EXECUTION_FINISHED', source: 'test',
    severity: 'INFO', status: 'PASS', execution_id: 'EX-M32', metadata: { duration_ms: 5 },
  } as never);
  project.memory.record({
    project_id: 'PROJ-API', session_id: 's-m32', type: 'RESULT',
    content: { test_case_id: 'TC-1', status: 'PASS', suite_id: 'SUITE-X', duration_ms: 5 },
    evidence_ids: [], source: 'test', tags: ['m32'],
  });
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'metrics');
  await expect(page.locator('.stat').filter({ hasText: 'Fuente' }).locator('.stat-value')).toContainText('M-23');
  await page.getByLabel('Suite').fill('SUITE-X');
  await page.getByRole('button', { name: 'Consultar suite' }).click();
  await expect(page.getByRole('heading', { name: 'Metricas suite SUITE-X' })).toBeVisible();
  await expect(page.locator('.detail-host').getByText('SUFFICIENT').first()).toBeVisible();
});
test('16. observabilidad: filtros por tipo de evento sobre M-29', async ({ page }) => {
  seedObservability(harness, 3);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'observability');
  await expect(page.locator('table tbody tr')).toHaveCount(3);
  await page.getByLabel('Tipo de evento').fill('CASE_PASS');
  await page.getByRole('button', { name: 'Aplicar filtros' }).click();
  await expect(page.locator('table tbody tr')).toHaveCount(2);
  for (const row of await page.locator('table tbody tr').all()) await expect(row).toContainText('CASE_PASS');
  await page.getByLabel('Tipo de evento').fill('CASE_FAIL');
  await page.getByRole('button', { name: 'Aplicar filtros' }).click();
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  await expect(page.locator('table tbody tr').first()).toContainText('CASE_FAIL');
});

test('17. SSE: stream y actualizacion en tiempo real de eventos', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'observability');
  await page.getByRole('button', { name: 'Iniciar stream' }).click();
  await expect(page.getByText('SSE conectado - actualizacion en tiempo real')).toBeVisible({ timeout: 5000 });
  const project = harness.api.services.project('PROJ-API');
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'LIVE_EVENT_TEST', source: 'test',
    severity: 'INFO', status: 'PASS', metadata: { live: true },
  } as never);
  await expect(page.locator('table tbody').getByText('LIVE_EVENT_TEST').first()).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: 'Detener stream' }).click();
  await expect(page.getByText('SSE detenido')).toBeVisible();
});

test('18. trazabilidad: cadena y evidencias de un nodo', async ({ page }) => {
  seedTrace(harness);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'traceability');
  const reqRow = page.locator('table tbody tr').filter({ hasText: 'REQ-UI-1' }).first();
  await expect(reqRow).toBeVisible();
  await reqRow.click();
  await expect(page.getByRole('heading', { name: 'Cadena REQ-UI-1' })).toBeVisible();
  await expect(page.getByText('RES-UI-1').first()).toBeVisible();
  await expect(page.getByText('EV-UI-1').first()).toBeVisible();
});

test('19. integraciones: estados M-25 sin secretos', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'integrations');
  const adapters = page.getByRole('table', { name: 'Integraciones disponibles' });
  await expect(adapters.locator('tbody tr')).toHaveCount(5);
  await adapters.locator('tbody tr').filter({ hasText: 'jira-xray' }).click();
  await expect(page.getByRole('heading', { name: 'Integracion jira-xray' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Capacidades' })).toBeVisible();
  const content = await page.content();
  expect(content).not.toContain('m31-github-secret');
  expect(content).not.toContain('m31-gitlab-token');
  await expect(page.locator('.topbar')).not.toContainText('Bearer ');
});

test('20. CI/CD: pipeline, quality gate, artefactos y proveedores honestos', async ({ page }) => {
  const executionId = await seedPipelineExecution(harness);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'pipelines');
  await page.locator('table tbody tr').filter({ hasText: executionId }).click();
  await expect(page.getByRole('heading', { name: `Pipeline ${executionId}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quality gate' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Artefactos' })).toBeVisible();
  await expect(page.getByText('REMOTE NOT VERIFIED').first()).toBeVisible();
  await expect(page.getByText('remote not verified').first()).toBeVisible();
});

test('21. aprobaciones: aprobar una solicitud M-30 autoriza solo esa accion', async ({ page }) => {
  const executionId = await seedPipelineExecution(harness, {
    policy: 'POLICY-APPROVAL', eventType: 'REGRESSION_REQUEST', actions: ['RUN_REGRESSION'],
  });
  await login(page, harness, harness.api.tokens.reviewer);
  await goTo(page, 'approvals');
  await page.locator('table tbody tr').filter({ hasText: 'PENDING' }).first().click();
  await page.getByLabel('Motivo').fill('Evidencia revisada en Dashboard');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Registrar decision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Aprobacion APPROVED' })).toBeVisible();
  await expect(page.locator('table tbody tr').filter({ hasText: 'APPROVED' }).first()).toBeVisible();
  const result = await api(harness.api, 'GET', `/api/v1/projects/PROJ-API/pipelines/${executionId}/result`, { token: harness.api.tokens.reviewer });
  expect(result.status).toBe(200);
  expect(result.json.data.publication.status).toBe('AUTHORIZED');
  expect(result.json.data.publication.published).toBe(false);
});

test('22. auditoria: registra la operacion y no expone tokens', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);
  await api(harness.api, 'GET', '/api/v1/projects/PROJ-API', {
    token: harness.api.tokens.lead,
    headers: { 'x-qa-reason': 'motivo-auditoria-dashboard' },
  });
  await goTo(page, 'audit');
  await expect(page.locator('table tbody tr').filter({ hasText: 'motivo-auditoria-dashboard' }).first()).toBeVisible();
  await expect(page.getByText('projects.get').first()).toBeVisible();
  const content = await page.content();
  expect(content).not.toContain(harness.api.tokens.lead);
  expect(content).not.toContain('Bearer ');
});

test('23. paginacion: eventos en paginas de 20', async ({ page }) => {
  seedObservability(harness, 25);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'observability');
  await expect(page.locator('.pager-info')).toHaveText('1-20 de 25');
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await expect(page.locator('.pager-info')).toHaveText('21-25 de 25');
  await expect(page.locator('table tbody tr')).toHaveCount(5);
});

test('24. errores de API: servidor M-31 no disponible muestra error controlado', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await harness.api.server.stop();
  await goTo(page, 'metrics');
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible();
  await expect(page.getByRole('paragraph').filter({ hasText: 'No se pudo conectar con el servidor de QANTERA' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navegacion principal' })).toBeVisible();
});

test('25. estados vacios: proyecto sin datos no inventa actividad', async ({ page }) => {
  await login(page, harness, harness.api.tokens.other);
  await goTo(page, 'missions');
  await expect(page.getByText('Sin misiones. Crea una si tienes permiso.')).toBeVisible();
  await goTo(page, 'executions');
  await expect(page.getByText('Sin ejecuciones. Inicia una si tienes permiso.')).toBeVisible();
  await goTo(page, 'automations');
  await expect(page.getByText('Sin automatizaciones. Genera una desde un diseno M-28 si tienes permiso.')).toBeVisible();
});
test('26. responsividad: menu movil y navegacion adaptable', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = page.getByRole('button', { name: 'Alternar navegacion' });
  await expect(toggle).toBeVisible();
  const sidebar = page.locator('#sidebar');
  await expect(sidebar).not.toHaveClass(/sidebar--open/);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar).toHaveClass(/sidebar--open/);
  await goTo(page, 'projects');
  await expect(page.getByRole('heading', { level: 1, name: 'Proyectos' })).toBeVisible();
});

test('27. accesibilidad automatizada M-09 sin hallazgos critical/serious', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await page.waitForTimeout(300);
  const scan = await scanAccessibility(page, 'DASHBOARD-M32', 'chromium');
  expect(scan.scanCompleted).toBe(true);
  const severe = scan.findings.filter((f) => f.severity === 'critical' || f.severity === 'serious');
  expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);
});

test('28. operacion sensible cancelada por el usuario no ejecuta nada', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'executions');
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('button', { name: 'Iniciar ejecucion' }).click();
  await page.waitForTimeout(300);
  await expect(page.locator('table tbody tr').filter({ hasText: 'PEX-' })).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: 'Ejecucion' })).toHaveCount(0);
});

test('29. tabla reutilizable: busqueda y ordenamiento accesibles', async ({ page }) => {
  seedObservability(harness, 3);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'observability');
  await page.getByRole('searchbox', { name: 'Buscar en Eventos M-29' }).fill('CASE_FAIL');
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Buscar en Eventos M-29' }).fill('');
  await page.getByRole('button', { name: 'Ordenar por Evento' }).click();
  await expect(page.locator('th[aria-sort="ascending"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Ordenar por Evento' }).click();
  await expect(page.locator('th[aria-sort="descending"]')).toHaveCount(1);
});

test('30. validacion de formulario: mision sin objetivo no se envia', async ({ page }) => {
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'missions');
  await page.getByRole('button', { name: 'Crear mision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'El objetivo debe tener al menos 3 caracteres' })).toBeVisible();
  await expect(page.locator('table tbody tr').filter({ hasText: 'MIS-' })).toHaveCount(0);
});

test('31. E2E integrado: mision -> ejecucion -> pipeline -> aprobacion -> auditoria', async ({ page }) => {
  await login(page, harness, harness.api.tokens.lead);

  await goTo(page, 'missions');
  await page.getByLabel('Objetivo').fill('Mision E2E integrada del Dashboard');
  await page.getByRole('button', { name: 'Crear mision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Mision creada' })).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toBeVisible();

  await goTo(page, 'executions');
  await page.getByLabel('Politica M-30').selectOption('POLICY-APPROVAL');
  await page.getByLabel('Acciones solicitadas (coma)').fill('RUN_REGRESSION');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Iniciar ejecucion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Ejecucion' })).toBeVisible({ timeout: 30_000 });
  const executionId = (await page.locator('table tbody tr').first().locator('code').first().textContent())!.trim();

  await goTo(page, 'pipelines');
  await page.locator('table tbody tr').filter({ hasText: executionId }).click();
  await expect(page.getByRole('heading', { name: 'Quality gate' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar detalle' }).click();

  await goTo(page, 'approvals');
  await page.locator('table tbody tr').filter({ hasText: 'PENDING' }).first().click();
  await page.getByLabel('Motivo').fill('Aprobacion E2E integrada');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Registrar decision' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Aprobacion APPROVED' })).toBeVisible();

  await goTo(page, 'audit');
  await expect(page.locator('table tbody tr').filter({ hasText: 'executions.start' }).first()).toBeVisible();
  await expect(page.locator('table tbody tr').filter({ hasText: 'pipelines.approval.resolve' }).first()).toBeVisible();
});
test('32. agentes: catalogo y detalle con permisos, tareas y operaciones no disponibles', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'agents');
  await expect(page.locator('.agent-card')).toHaveCount(16);
  await page.locator('[data-agent-id="qa-lead"]').getByRole('button', { name: 'Ver detalle' }).click();
  await expect(page.getByRole('heading', { name: 'Agente qa-lead' })).toBeVisible();
  await page.getByRole('tab', { name: 'Configuración avanzada' }).click();
  await expect(page.getByRole('heading', { name: 'Permisos' })).toBeVisible();
  await expect(page.getByText('NO DISPONIBLE').first()).toBeVisible();
});

test('33. skills y MCP: catalogo, detalle y estado honesto sin secretos', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'skills');
  const skills = page.getByRole('table', { name: 'Skills disponibles' });
  await expect(skills.locator('tbody tr')).toHaveCount(17);
  await skills.locator('tbody tr').filter({ hasText: 'playwright-qa' }).click();
  await expect(page.getByRole('heading', { name: 'Skill playwright-qa' })).toBeVisible();
  const mcp = page.getByRole('table', { name: 'Servidores MCP' });
  await mcp.locator('tbody tr').filter({ hasText: 'context7' }).click();
  await expect(page.getByRole('heading', { name: 'MCP context7' })).toBeVisible();
  await expect(page.getByText('DISABLED').first()).toBeVisible();
  await expect(page.getByText('NOT VERIFIED').first()).toBeVisible();
});

test('34. memoria y conocimiento: consulta, filtros y flakiness M-29', async ({ page }) => {
  const project = harness.api.services.project('PROJ-API');
  project.memory.record({
    project_id: 'PROJ-API', session_id: 'session-mem-ui', type: 'LEARNING',
    content: { note: 'patron observado', test_case_id: 'TC-MEM-UI' }, evidence_ids: [],
    source: 'm32-ui-seed', tags: ['mem-ui'],
  });
  project.missions.knowledge.learn('PROJ-API', {
    category: 'COMPONENT', key: 'home-ui', value: { path: 'src/home.ts' },
    status: 'CONFIRMED', source: 'm32-ui', evidence_ids: ['EV-K-1'], related_test_cases: ['TC-MEM-UI'],
  });
  project.observability.emit({
    project_id: 'PROJ-API', event_type: 'EXECUTION_FINISHED', source: 'm32-ui',
    severity: 'INFO', status: 'PASS', execution_id: 'EX-MEM-1',
    metadata: { test_case_id: 'TC-MEM-UI', duration_ms: 4 },
  } as never);
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'memory');
  await expect(page.getByRole('table', { name: 'Registros de memoria' }).locator('tbody tr').filter({ hasText: 'session-mem-ui' })).toBeVisible();
  await page.getByLabel('Tags (coma)').fill('mem-ui');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByRole('table', { name: 'Registros de memoria' }).locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('table', { name: 'Conocimiento del proyecto' }).locator('tbody tr').filter({ hasText: 'home-ui' })).toBeVisible();
  await page.getByRole('button', { name: 'Analizar flakiness' }).click();
  await expect(page.getByRole('heading', { name: 'TC-MEM-UI' })).toBeVisible();
});

test('35. EVALS: reportes y metricas existentes; lanzamiento no disponible', async ({ page }) => {
  const evals = harness.api.services.project('PROJ-API').missions.evals;
  evals.evaluateScenario('qa-lead', {
    scenario_id: 'SC-UI-1', kind: 'NORMAL', expected: {},
    observations: [
      { test_case_id: 'TC-EV-1', executed_at: new Date().toISOString(), success: true, duration_ms: 1, evidence_ids: ['EV-1'], context_snapshot: { project_id: 'PROJ-API' } },
      { test_case_id: 'TC-EV-2', executed_at: new Date().toISOString(), success: false, duration_ms: 1, evidence_ids: ['EV-2'], context_snapshot: { project_id: 'PROJ-API' } },
    ],
  });
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'evals');
  await expect(page.getByRole('table', { name: 'Reportes EVALS' }).locator('tbody tr').filter({ hasText: 'SC-UI-1' })).toBeVisible();
  await expect(page.getByText('NO DISPONIBLE').first()).toBeVisible();
});

test('36. presupuestos: mision con limites, consumo y notas de medicion', async ({ page }) => {
  const missionId = await seedMission(harness, 'Mision con presupuesto visible');
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'budgets');
  const table = page.getByRole('table', { name: 'Presupuestos por mision' });
  await table.locator('tbody tr').filter({ hasText: missionId }).click();
  await expect(page.getByRole('heading', { name: `Presupuesto ${missionId}` })).toBeVisible();
  await expect(page.getByText('Ver limites')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Notas de medicion' })).toBeVisible();
});

test('37. configuracion: estado seguro, SSO no disponible y escrituras bloqueadas', async ({ page }) => {
  await login(page, harness, harness.api.tokens.viewer);
  await goTo(page, 'configuration');
  await expect(page.locator('.stat').filter({ hasText: 'SSO' }).locator('.stat-value')).toHaveText('NO');
  await expect(page.getByRole('table', { name: 'Operaciones de escritura' }).locator('tbody tr').filter({ hasText: 'agent_config' })).toContainText('NO DISPONIBLE');
  await expect(page.getByRole('table', { name: 'Integraciones configuradas' }).locator('tbody tr').filter({ hasText: 'jira-xray' })).toBeVisible();
  const content = await page.content();
  expect(content).not.toContain(harness.api.tokens.admin);
  expect(content).not.toContain('m31-github-secret');
});
test('38. reintento de ejecucion informa la decision real de la politica', async ({ page }) => {
  const executionId = await seedPipelineExecution(harness);
  await login(page, harness, harness.api.tokens.tester);
  await goTo(page, 'executions');
  await page.locator('table tbody tr').filter({ hasText: executionId }).click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Reintentar ejecucion' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Reintento no permitido' })).toBeVisible();
});