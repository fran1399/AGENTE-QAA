/**
 * M-57 - Pulido final de QANTERA: centro operativo en Inicio, conversacion visual
 * honesta en el Asistente, agentes con actividad y resultados reales, timeline y
 * actividad reales en Mis trabajos, modo avanzado mas claro, wizard con proximos
 * pasos y verificacion responsive/accesibilidad/seguridad.
 *
 * Todo se valida contra la API real de M-31 sobre stores temporales. Los unicos
 * intercepts simulan un fallo de API para verificar el tratamiento de errores.
 */
import { test, expect } from '@playwright/test';

import { scanAccessibility } from '../runner/accessibility.js';
import { api } from './m31-helpers.js';
import {
  createM32Harness, goTo, login, seedMission, seedPipelineExecution, seedTrace, type M32Harness,
} from './m32-helpers.js';

test.setTimeout(240_000);

let harness: M32Harness;
test.beforeEach(async () => { harness = await createM32Harness('m57polish', { enableSecurity: true }); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function getData<T = Record<string, unknown>>(path: string): Promise<T> {
  const res = await api(harness.api, 'GET', path, { token: harness.api.tokens.admin });
  expect(res.status, `${path}: ${res.text}`).toBe(200);
  return res.json.data as T;
}

async function switchMode(page: import('@playwright/test').Page, mode: 'simple' | 'advanced'): Promise<void> {
  await page.locator(`[data-mode-switch="sidebar"] [data-mode-option="${mode}"]`).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
}

test('1. Inicio como centro operativo: accesos rapidos, metricas reales, trabajos activos, resultado y actividad', async ({ page }) => {
  const disable = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/quality/rules/R4/toggle', {
    token: harness.api.tokens.admin,
    body: { enabled: false },
  });
  expect(disable.status, disable.text).toBe(200);

  await login(page, harness, harness.api.tokens.admin);
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible();
  await expect(page.locator('.home-welcome')).toBeVisible();
  await expect(page.locator('.home-metrics')).toHaveCount(0);
  await expect(page.locator('.stat-grid')).toHaveCount(0);

  const quick = page.getByRole('region', { name: 'Accesos rápidos' });
  await expect(quick).toBeVisible();
  await expect(quick.locator('.quick-action')).toHaveCount(5);
  await quick.locator('.quick-action').filter({ hasText: 'Crear trabajo' }).click();
  await expect(page).toHaveURL(/#\/new-job$/);
  await expect(page.getByRole('heading', { name: 'Nuevo trabajo', level: 1 })).toBeVisible();
  await goTo(page, 'overview');
  await quick.locator('.quick-action').filter({ hasText: 'Explorar evidencias' }).click();
  await expect(page).toHaveURL(/#\/evidences$/);
  await expect(page.getByRole('heading', { name: 'Evidencias', level: 1 })).toBeVisible();
  await goTo(page, 'overview');

  const missionId = await seedMission(harness, 'Revisión operativa M57');
  const executionId = await seedPipelineExecution(harness);
  await goTo(page, 'agents');
  await goTo(page, 'overview');

  const missions = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/missions?limit=100');
  const executions = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/executions?limit=100');
  const tasks = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/agent-tasks');
  const agents = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/agents');
  const events = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/events?limit=12');
  const totalJobs = missions.length + executions.length + tasks.length;
  expect(totalJobs).toBeGreaterThanOrEqual(2);

  const metric = (label: string) => page.locator('.home-metric').filter({
    has: page.locator('.home-metric-label', { hasText: label }),
  });
  await expect(page.getByRole('region', { name: 'Estado del proyecto' })).toBeVisible();
  await expect(metric('Trabajos registrados').locator('.home-metric-value')).toHaveText(String(totalJobs));
  await expect(metric('Trabajos registrados')).toContainText(`${missions.length} coordinado(s)`);

  const activeStatuses = new Set(['PENDING', 'QUEUED', 'PLANNING', 'RUNNING', 'REVIEWING', 'REQUIRES_APPROVAL', 'ACTIVE', 'IN_PROGRESS']);
  const rawStatuses = [
    ...missions.map((m) => m.status),
    ...executions.map((e) => e.result_status ?? e.status),
    ...tasks.map((t) => t.state),
  ].map((value) => String(value ?? '').toUpperCase());
  const activeExpected = rawStatuses.filter((status) => activeStatuses.has(status)).length;
  await expect(metric('En curso').locator('.home-metric-value')).toHaveText(String(activeExpected));

  const available = agents.filter((agent) => String((agent.availability as Record<string, unknown> | undefined)?.state) === 'AVAILABLE').length;
  await expect(metric('Agentes disponibles').locator('.home-metric-value')).toHaveText(`${available} de ${agents.length}`);

  if (activeExpected > 0) {
    await expect(page.locator('.home-active')).toBeVisible();
    await expect(page.locator('.active-job')).toHaveCount(Math.min(activeExpected, 4));
    await expect(page.locator('.active-job-list')).toContainText('Revisión operativa M57');
  }

  await expect(page.locator('.home-recent')).toBeVisible();
  await expect(page.locator('.recent-job')).toHaveCount(Math.min(totalJobs, 5));
  await expect(page.locator('.recent-job-list')).toContainText('Revisión operativa M57');
  await expect(page.locator('.recent-job-list')).toContainText('Ejecución de pruebas · SUITE-demo-qaa-web');
  await expect(page.locator(`.recent-job[data-recent-job="execution:${executionId}"]`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver todos' })).toBeVisible();

  await expect(page.locator('.home-latest-result')).toBeVisible();
  await page.locator('.home-latest-result').getByRole('button', { name: 'Ver resultado' }).click();
  await expect(page).toHaveURL(/#\/results$/);
  await expect(page.getByRole('heading', { name: 'Resultados', level: 1 })).toBeVisible();
  await goTo(page, 'overview');

  expect(events.length).toBeGreaterThan(0);
  const activityCard = page.locator('.home-activity');
  await expect(activityCard).toBeVisible();
  await expect(activityCard).toContainText('Actividad reciente');
  await expect(activityCard.locator('.home-activity-item')).toHaveCount(Math.min(events.length, 6));
});

test('2. Asistente IA: conversacion persistente, error claro y nueva conversacion guardada', async ({ page }) => {
  // M-58: la conversacion ahora se persiste en el servidor; se actualizan las
  // aserciones de copy de M-57 que afirmaban "sin memoria" (ver docs M-58).
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'assistant');
  await expect(page.getByRole('heading', { name: 'Asistente IA', level: 1 })).toBeVisible();

  const conversation = page.locator('.assistant-conversation');
  await expect(conversation).toBeVisible();
  await expect(conversation.locator('.chat-log')).toBeVisible();
  await expect(conversation).toContainText('Todavía no hay mensajes en esta conversación');
  await expect(conversation).toContainText('Cada pedido queda guardado en esta conversación');
  await expect(page.locator('.chat-msg')).toHaveCount(0);
  await expect(page.locator('.chat-toolbar')).toContainText('Sin pedidos en esta conversación');

  const storageKeys = await page.evaluate(() => Object.keys(window.localStorage));
  for (const key of storageKeys) {
    expect(['agente-qaa.dashboard.mode', 'agente-qaa.dashboard.density', 'agente-qaa.dashboard.activeProject', 'agente-qaa.dashboard.apiBase']).toContain(key);
    expect(key).not.toMatch(/chat|conversation|assistant|token|apikey/i);
  }

  let posts = 0;
  await page.route('**/api/v1/projects/PROJ-API/missions*', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/missions')) {
      posts += 1;
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Falla simulada M57' }, request_id: 'req-m57-assistant' }),
      });
      return;
    }
    await route.continue();
  });

  const instruction = page.getByLabel('Instrucción');
  const prompt = 'Revisá la calidad del proyecto M57 y contame qué encontrás.';
  await instruction.fill(prompt);
  await page.getByRole('button', { name: 'Revisar pedido' }).click();
  await page.getByRole('button', { name: 'Ejecutar' }).click();
  await expect(page.getByRole('heading', { name: 'No se pudo completar la consulta' })).toBeVisible({ timeout: 15_000 });
  expect(posts).toBe(1);

  await expect(conversation.locator('.chat-msg[data-chat-role="user"]')).toHaveCount(1);
  await expect(conversation.locator('.chat-msg[data-chat-role="user"]')).toContainText(prompt);
  await expect(conversation.locator('.chat-msg[data-chat-role="assistant"]')).toHaveCount(1);
  await expect(conversation.locator('.chat-msg--error')).toContainText('No se pudo completar el pedido.');
  await expect(conversation.locator('.chat-msg--error')).not.toContainText('El servidor tuvo un problema');
  await expect(conversation.locator('.chat-toolbar')).toContainText('1 pedido(s) en esta conversación');
  await expect(conversation.locator('.chat-msg-meta').first()).toContainText('Vos');
  await expect(conversation.locator('.chat-msg-meta').nth(1)).toContainText('QANTERA');
  await page.unroute('**/api/v1/projects/PROJ-API/missions*');

  await conversation.getByRole('button', { name: 'Nueva conversación' }).click();
  await expect(conversation.locator('.chat-msg')).toHaveCount(0);
  await expect(conversation).toContainText('Todavía no hay mensajes en esta conversación');
  await expect(conversation.locator('.chat-toolbar')).toContainText('Sin pedidos en esta conversación');
  await expect(instruction).toHaveValue('');
  await expect(page.getByText('Revisá el pedido antes de ejecutar')).toHaveCount(0);
});

test('3. Agentes: trabajos reales por agente y resultados/errores en la pestana Actividad', async ({ page }) => {
  await seedMission(harness, 'Misión de agentes M57');
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'agents');
  await expect(page.locator('.agent-card')).toHaveCount(16);

  const agents = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/agents');
  const withWork = agents.find((agent) => Number(agent.missions_count ?? 0) > 0);
  expect(withWork, 'La misión sembrada debe asignar al menos un agente real').toBeTruthy();
  const agentId = String(withWork!.agent_id);
  const card = page.locator(`.agent-card[data-agent-id="${agentId}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('.agent-card-meta')).toContainText(`${withWork!.missions_count} trabajo(s) coordinado(s)`);
  if (Number(withWork!.active_tasks ?? 0) > 0) {
    await expect(card.locator('.agent-card-meta')).toContainText('en curso');
  }

  const detailAgent = await getData<Record<string, unknown>>(`/api/v1/projects/PROJ-API/agents/${encodeURIComponent(agentId)}`);
  const runtimeTasks = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/agent-tasks');
  const runtimeCount = runtimeTasks.filter((task) => String(task.agent_id) === agentId).length;
  const registeredExpected = (detailAgent.missions as unknown[]).length + (detailAgent.tasks as unknown[]).length + runtimeCount;

  await card.getByRole('button', { name: 'Ver detalle' }).click();
  const detail = page.locator('.agent-detail-card');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: `Agente ${agentId}` })).toBeVisible();
  await expect(detail.locator('.kv-grid dt', { hasText: 'Trabajos registrados' }).locator('xpath=following-sibling::dd[1]'))
    .toHaveText(String(registeredExpected));
  await expect(detail.locator('.kv-grid dt', { hasText: 'Resultados producidos' }).locator('xpath=following-sibling::dd[1]'))
    .toHaveText(String((detailAgent.results as unknown[]).length));

  await detail.getByRole('tab', { name: 'Actividad' }).click();
  const resultsCard = detail.locator('.agent-results-card');
  await expect(resultsCard).toBeVisible();
  await expect(resultsCard).toContainText('Resultados producidos');
  await expect(resultsCard).toContainText('Trabajos, resultados y errores reales del agente.');
  const results = detailAgent.results as unknown[];
  const errors = detailAgent.errors as unknown[];
  if (results.length > 0) {
    await expect(resultsCard.locator('.status-list li')).toHaveCount(results.length);
  } else {
    await expect(resultsCard).toContainText('Sin resultados registrados');
  }
  if (errors.length > 0) {
    await expect(resultsCard.locator('.agent-errors')).toContainText(`Errores registrados (${errors.length})`);
  } else {
    await expect(resultsCard.locator('.agent-errors')).toHaveCount(0);
  }
});

test('4. Mis trabajos: timeline y actividad construidos solo con etapas, pruebas, decisiones y eventos reales', async ({ page }) => {
  const missionId = await seedMission(harness, 'Misión timeline M57');
  const executionId = await seedPipelineExecution(harness);

  const execution = await getData<Record<string, unknown>>(`/api/v1/projects/PROJ-API/executions/${executionId}`);
  const events = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/events?limit=200');
  const executionEvents = events.filter((event) => String(event.execution_id) === executionId);
  const missionTasks = await getData<Array<Record<string, unknown>>>(`/api/v1/projects/PROJ-API/missions/${missionId}/tasks`);
  const missionActivity = await getData<Record<string, unknown>>(`/api/v1/projects/PROJ-API/missions/${missionId}/activity`);
  const missionDecisions = (missionActivity.decisions as unknown[]) ?? [];
  const missionEvents = (missionActivity.events as unknown[]) ?? [];

  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'my-jobs');
  const executionRow = page.locator(`.job-item[data-job-key="execution:${executionId}"]`);
  await executionRow.getByRole('button', { name: 'Consultar' }).click();
  const detail = page.locator('.job-detail-card');
  await expect(detail).toBeVisible();

  const timeline = detail.locator('.job-timeline-block');
  await expect(timeline).toContainText('Seguimiento y etapas');
  await expect(timeline).toContainText('no se estiman porcentajes ni duraciones');
  await expect(timeline.locator('.timeline-item[data-timeline-source="test"]')).toHaveCount((execution.tests as unknown[]).length);
  await expect(timeline.locator('.timeline-item[data-timeline-source="status"]')).toHaveCount(1);
  await expect(timeline.locator('.timeline')).not.toContainText('%');
  const facts = detail.locator('.job-facts');
  await expect(facts).toContainText('Política aplicada');
  await expect(facts).toContainText(String(execution.policy_id));
  await expect(facts).toContainText('Casos ejecutados');

  const activity = detail.locator('.job-activity-block');
  await expect(activity).toContainText(`Actividad registrada (${executionEvents.length})`);
  await expect(activity.locator('.activity-feed-item')).toHaveCount(Math.min(12, executionEvents.length));
  if (executionEvents.length === 0) {
    await expect(activity).toContainText('El servidor no registró eventos detallados para este trabajo.');
  }

  await detail.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('.job-detail-card')).toHaveCount(0);

  const missionRow = page.locator(`.job-item[data-job-key="mission:${missionId}"]`);
  await missionRow.getByRole('button', { name: 'Consultar' }).click();
  const missionDetail = page.locator('.job-detail-card');
  await expect(missionDetail).toBeVisible();
  const missionTimeline = missionDetail.locator('.job-timeline-block');
  await expect(missionTimeline.locator('.timeline-item[data-timeline-source="task"]')).toHaveCount(missionTasks.length);
  await expect(missionTimeline.locator('.timeline-item[data-timeline-source="decision"]')).toHaveCount(missionDecisions.length);
  await expect(missionTimeline.locator('.timeline-item[data-timeline-source="status"]')).toHaveCount(1);
  await expect(missionDetail.locator('.job-facts')).toContainText('Agente responsable');
  await expect(missionDetail.locator('.job-activity-block')).toContainText(`Actividad registrada (${missionEvents.length})`);
  await expect(missionDetail.locator('.activity-feed-item')).toHaveCount(Math.min(12, missionEvents.length));
});

test('5. Modo avanzado simplificado: grupos explicados, expandir/contraer todo y buscador intacto', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await switchMode(page, 'advanced');
  await expect(page.locator('details[data-nav-group]')).toHaveCount(7);
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id]')).toHaveCount(36);
  await expect(page.locator('.nav-group-desc')).toHaveCount(7);
  for (const description of await page.locator('.nav-group-desc').allTextContents()) {
    expect(description.trim().length).toBeGreaterThan(8);
  }

  const tools = page.locator('.sidebar-nav-tools');
  await expect(tools).toBeVisible();
  await tools.getByRole('button', { name: 'Contraer todo' }).click();
  await expect(page.locator('details[data-nav-group][open]')).toHaveCount(0);
  await tools.getByRole('button', { name: 'Expandir todo' }).click();
  await expect(page.locator('details[data-nav-group][open]')).toHaveCount(7);

  const search = page.getByRole('searchbox', { name: 'Buscar seccion del dashboard' });
  await search.fill('seguridad');
  await expect(page.locator('[data-nav-id="security"]')).toBeVisible();
  await expect(page.locator('[data-nav-id="quality"]')).toBeHidden();
  await search.fill('');
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id]')).toHaveCount(36);

  await switchMode(page, 'simple');
  await expect(page.locator('nav[aria-label="Navegacion principal"] [data-nav-id] .nav-link-label')).toHaveCount(8);
});

test('6. Nuevo trabajo: proximos pasos claros con datos reales y ejecucion de cobertura de bajo impacto', async ({ page }) => {
  await login(page, harness, harness.api.tokens.admin);
  await goTo(page, 'new-job');
  await expect(page.getByRole('heading', { name: 'Nuevo trabajo', level: 1 })).toBeVisible();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');

  await page.locator('[data-capability="coordinated"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
  await page.getByLabel('¿Qué querés lograr?').fill('Revisar el checkout M57');
  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');

  const agents = await getData<Array<Record<string, unknown>>>('/api/v1/projects/PROJ-API/agents');
  const coordinatedNext = page.locator('.next-steps');
  await expect(coordinatedNext).toBeVisible();
  await expect(coordinatedNext).toContainText('Qué va a pasar');
  await expect(coordinatedNext).toContainText('QANTERA crea un trabajo coordinado con un plan de etapas y asigna agentes del catálogo.');
  await expect(coordinatedNext).toContainText(`Hay ${agents.length} agentes registrados en el catálogo disponibles para coordinar el trabajo.`);
  await expect(coordinatedNext).toContainText('Vas a poder seguir el avance, las etapas y el resultado en Mis trabajos.');
  await expect(page.locator('.stepper li[aria-current="step"]')).toContainText('Confirmá');
  await expect(page.locator('dl.review-summary')).toContainText('Revisar el checkout M57');

  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 2 de 5: Datos necesarios');
  await expect(page.getByLabel('¿Qué querés lograr?')).toHaveValue('Revisar el checkout M57');
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 1 de 5: ¿Qué querés hacer?');

  await page.locator('[data-capability="coverage"]').click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Revisar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 3 de 5: Confirmá el trabajo');
  const coverageNext = page.locator('.next-steps');
  await expect(coverageNext).toContainText('Se consulta la cobertura de requisitos del proyecto en modo solo lectura.');
  await expect(coverageNext).toContainText('No se modifica ningún dato del proyecto.');
  await page.getByRole('button', { name: 'Confirmar e iniciar' }).click();
  await expect(page.locator('.wizard-card .card-title')).toHaveText('Paso 5 de 5: Resultado', { timeout: 30_000 });
  await expect(page.locator('section[aria-label="Resultado del trabajo"]')).toBeVisible();
});

test('7. Responsive escritorio/notebook/movil, accesibilidad y sin datos sensibles en cliente', async ({ page }) => {
  await seedPipelineExecution(harness);
  await seedMission(harness, 'Misión responsive M57');
  seedTrace(harness);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, harness, harness.api.tokens.admin);

  const routes = ['overview', 'assistant', 'new-job', 'my-jobs', 'results', 'evidences', 'agents', 'configuration'];
  const overflow = async (label: string): Promise<void> => {
    const dimensions = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      docScroll: document.documentElement.scrollWidth,
      bodyScroll: document.body.scrollWidth,
    }));
    expect(dimensions.docScroll, `${label}: documento`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
    expect(dimensions.bodyScroll, `${label}: cuerpo`).toBeLessThanOrEqual(dimensions.innerWidth + 2);
  };

  for (const route of routes) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 }), route).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(200);
    await overflow(`${route}@1440x1000`);
    const text = await page.locator('#main').innerText();
    expect(text, `token en ${route}`).not.toContain(harness.api.tokens.admin);
    expect(text, `valores invalidos en ${route}`).not.toMatch(/\[object Object\]|\bNaN\b/);
  }

  for (const route of ['overview', 'assistant', 'new-job', 'my-jobs', 'agents']) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 }), route).toBeVisible({ timeout: 20_000 });
    const scan = await scanAccessibility(page, `DASHBOARD-${route.toUpperCase()}-M57`, 'chromium');
    expect(scan.scanCompleted, route).toBe(true);
    const severe = scan.findings.filter((finding) => finding.severity === 'critical' || finding.severity === 'serious');
    expect(severe, `${route}: ${JSON.stringify(severe, null, 2)}`).toEqual([]);
  }

  await goTo(page, 'my-jobs');
  await page.locator('.job-item').first().getByRole('button', { name: 'Consultar' }).click();
  await expect(page.locator('.job-detail-card')).toBeVisible();
  await expect(page.locator('.job-timeline-block')).toBeVisible();
  await overflow('job-detail@1440x1000');
  const detailScan = await scanAccessibility(page, 'DASHBOARD-MYJOBS-DETAIL-M57', 'chromium');
  expect(detailScan.scanCompleted).toBe(true);
  expect(detailScan.findings.filter((finding) => finding.severity === 'critical' || finding.severity === 'serious')).toEqual([]);

  await page.setViewportSize({ width: 1280, height: 800 });
  for (const route of routes) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 }), route).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(150);
    await overflow(`${route}@1280x800`);
  }
  await goTo(page, 'my-jobs');
  await page.locator('.job-item').first().getByRole('button', { name: 'Consultar' }).click();
  await expect(page.locator('.job-detail-card')).toBeVisible();
  await overflow('job-detail@1280x800');

  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['overview', 'assistant', 'my-jobs', 'agents', 'new-job']) {
    await goTo(page, route);
    await expect(page.getByRole('heading', { level: 1 }), route).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(200);
    await overflow(`${route}@390x844`);
  }
  await goTo(page, 'my-jobs');
  await page.locator('.job-item').first().getByRole('button', { name: 'Consultar' }).click();
  await expect(page.locator('.job-detail-card')).toBeVisible();
  await overflow('job-detail@390x844');

  const storage = await page.evaluate(() => ({
    localKeys: Object.keys(window.localStorage),
    localValues: Object.values(window.localStorage),
    sessionKeys: Object.keys(window.sessionStorage),
    sessionValues: Object.values(window.sessionStorage),
  }));
  for (const key of storage.localKeys) {
    expect(['agente-qaa.dashboard.mode', 'agente-qaa.dashboard.density', 'agente-qaa.dashboard.activeProject', 'agente-qaa.dashboard.apiBase']).toContain(key);
    expect(key).not.toMatch(/chat|conversation|assistant|token|apikey/i);
  }
  for (const value of [...storage.localValues, ...storage.sessionValues]) {
    expect(value).not.toContain(harness.api.tokens.admin);
  }
});
