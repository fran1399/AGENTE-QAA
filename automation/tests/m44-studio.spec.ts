/** M-44 - Studio QA, inteligencia de agentes, generacion y conocimiento. */
import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AgentRuntimeService } from '../agents/agent-runtime.js';
import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';
import { deleteProject } from '../runner/project-context.js';
import { api, REPO_ROOT } from './m31-helpers.js';
import { createM32Harness, goTo, login, type M32Harness } from './m32-helpers.js';
import { reservePort } from './port-lock.js';

const V1 = '/api/v1';
const DEMO_SPEC = 'automation/specs/demo-web/site.spec.ts';
const SCREENS = join(REPO_ROOT, 'automation', '.artifacts', 'm44', 'screens');
let harness: M32Harness;
const createdProjects: string[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);
test.beforeEach(async () => { harness = await createM32Harness('m44', { pipelineExecutor: null }); });
test.afterEach(async () => {
  while (createdProjects.length) { try { deleteProject(createdProjects.pop()!); } catch { /* best effort */ } }
  if (harness) await harness.cleanup();
});

interface DemoServer { url: string; stop: () => void }

async function startDemoServer(): Promise<DemoServer> {
  const reservation = await reservePort();
  const { port } = reservation;
  const child: ChildProcess = spawn(process.execPath, ['automation/scripts/serve-demo.mjs', String(port)], {
    cwd: REPO_ROOT, stdio: 'ignore', windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const res = await fetch(`${url}/`);
      if (res.ok) break;
    } catch { /* aun no */ }
    if (Date.now() > deadline) {
      child.kill();
      reservation.release();
      throw new Error('demo server no respondio a tiempo');
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, stop: () => { child.kill(); reservation.release(); } };
}

async function assertOk(res: { status: number; text: string }, status = 200): Promise<any> {
  expect(res.status, res.text).toBe(status);
  return (res as any).json.data;
}

async function seedSuiteCase(projectId: string, prefix: string, baseUrl = 'https://example.com'): Promise<{ app: any; env: any; suite: any; testCase: any }> {
  const app = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/visual-catalog/applications`, {
    token: harness.api.tokens.admin,
    body: { name: `App ${prefix}`, base_url: 'https://example.com' },
  }));
  const env = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/visual-catalog/environments`, {
    token: harness.api.tokens.admin,
    body: { application_id: app.application_id, name: 'QA', base_url: baseUrl },
  }));
  const suite = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/test-suites`, {
    token: harness.api.tokens.admin,
    body: { name: `Suite ${prefix}`, application_id: app.application_id, environment_id: env.environment_id },
  }));
  const testCase = await assertOk(await api(harness.api, 'POST', `${V1}/projects/${projectId}/test-cases`, {
    token: harness.api.tokens.admin,
    body: {
      suite_id: suite.suite_id,
      name: 'Home visible',
      objective: 'Verificar la home',
      preconditions: 'App disponible',
      steps: 'Ir a la Home\nVerificar el precio mayor que 100 visible',
      expected_result: 'El precio mayor que 100 es visible',
      priority: 'HIGH',
      type: 'E2E',
      spec: DEMO_SPEC,
      test_name: 'home renders the product catalog',
    },
  }));
  return { app, env, suite, testCase };
}

test('1. API Studio: planes, plantillas, datasets, dependencias, duplicados, negativos, comentarios, defecto y conocimiento', async () => {
  test.setTimeout(360_000);
  const demo = await startDemoServer();
  try {
    const { app, env, suite, testCase } = await seedSuiteCase('PROJ-API', 'studio', demo.url);
    const base = `${V1}/projects/PROJ-API`;

    // Plan
    const plan = await assertOk(await api(harness.api, 'POST', `${base}/test-plans`, {
      token: harness.api.tokens.admin,
      body: { name: 'Plan M44', objective: 'regresion', suite_ids: [suite.suite_id] },
    }));
    expect(plan.plan_id).toMatch(/^PLAN-/);
    const dupPlan = await api(harness.api, 'POST', `${base}/test-plans`, { token: harness.api.tokens.admin, body: { name: 'plan m44' } });
    expect(dupPlan.status).toBe(409);
    const badSuitePlan = await api(harness.api, 'POST', `${base}/test-plans`, {
      token: harness.api.tokens.admin, body: { name: 'Plan X', suite_ids: ['SUITE-NOEXISTE'] },
    });
    expect(badSuitePlan.status).toBe(404);

    // Plantilla + aplicar
    const template = await assertOk(await api(harness.api, 'POST', `${base}/test-templates`, {
      token: harness.api.tokens.admin,
      body: {
        name: 'TPL home', objective: 'home generica', steps: 'Ir a la Home\nVerificar titulo',
        expected_result: 'Titulo visible', priority: 'MEDIUM', type: 'E2E',
      },
    }));
    const applied = await assertOk(await api(harness.api, 'POST', `${base}/test-templates/${template.template_id}/apply`, {
      token: harness.api.tokens.admin, body: { suite_id: suite.suite_id, name: 'Caso desde plantilla' },
    }));
    expect(applied.name).toBe('Caso desde plantilla');
    expect(applied.suite_id).toBe(suite.suite_id);

    // Dataset + preview sintetica
    const dataset = await assertOk(await api(harness.api, 'POST', `${base}/test-data-sets`, {
      token: harness.api.tokens.admin,
      body: { name: 'Datos home', kind: 'FIXTURE', fields: 'email, precio, cantidad, nombre' },
    }));
    const preview = await assertOk(await api(harness.api, 'GET', `${base}/test-data-sets/${dataset.dataset_id}/preview`, { token: harness.api.tokens.viewer }));
    expect(preview.synthetic).toBe(true);
    expect(preview.rows[0].email).toBe('user1@example.com');
    expect(preview.rows[0].precio).toBe('10.00');
    const badDataset = await api(harness.api, 'POST', `${base}/test-data-sets`, {
      token: harness.api.tokens.admin, body: { name: 'Malo', fields: '1bad' },
    });
    expect(badDataset.status).toBe(400);

    // Dependencias + asignado + ciclo
    const second = await assertOk(await api(harness.api, 'POST', `${base}/test-cases`, {
      token: harness.api.tokens.admin,
      body: {
        suite_id: suite.suite_id, name: 'Segundo caso', steps: 'Paso dos', assigned_to: 'api-tester',
        depends_on: [testCase.test_case_id],
      },
    }));
    expect(second.assigned_to).toBe('api-tester');
    expect(second.depends_on).toEqual([testCase.test_case_id]);
    const cycle = await api(harness.api, 'POST', `${base}/test-cases`, {
      token: harness.api.tokens.admin,
      body: {
        suite_id: suite.suite_id, name: 'Home visible', steps: 'Ir a la Home', test_case_id: testCase.test_case_id,
        depends_on: [second.test_case_id],
      },
    });
    expect(cycle.status).toBe(409);
    const missingDep = await api(harness.api, 'POST', `${base}/test-cases`, {
      token: harness.api.tokens.admin,
      body: { suite_id: suite.suite_id, name: 'Huerfano dep', steps: 'Paso', depends_on: ['TC-NOEXISTE'] },
    });
    expect(missingDep.status).toBe(404);

    // Duplicados: caso casi identico al primero
    const similar = await assertOk(await api(harness.api, 'POST', `${base}/test-cases`, {
      token: harness.api.tokens.admin,
      body: {
        suite_id: suite.suite_id, name: 'Home visible duplicado',
        steps: 'Ir a la Home\nVerificar el precio mayor que 100 visible',
        expected_result: 'El precio mayor que 100 es visible',
      },
    }));
    const duplicates = await assertOk(await api(harness.api, 'GET', `${base}/test-cases/duplicates`, { token: harness.api.tokens.viewer }));
    expect(duplicates.candidates.some((c: any) =>
      (c.test_case_id_a === testCase.test_case_id && c.test_case_id_b === similar.test_case_id)
      || (c.test_case_id_b === testCase.test_case_id && c.test_case_id_a === similar.test_case_id))).toBe(true);

    // Sugerencias negativas (borde numerico desde el esperado)
    const suggestions = await assertOk(await api(harness.api, 'GET', `${base}/test-cases/${testCase.test_case_id}/negative-suggestions`, { token: harness.api.tokens.viewer }));
    expect(suggestions.proposals.length).toBeGreaterThanOrEqual(3);
    expect(suggestions.proposals.some((p: any) => String(p.name).includes('100'))).toBe(true);

    // Comentarios: tester escribe, viewer lee y no escribe
    const comment = await assertOk(await api(harness.api, 'POST', `${base}/comments`, {
      token: harness.api.tokens.tester,
      body: { target_type: 'CASE', target_id: testCase.test_case_id, body: 'Revisar este caso en la regresion' },
    }), 201);
    expect(comment.author).toBe('api-tester');
    const viewerComment = await api(harness.api, 'POST', `${base}/comments`, {
      token: harness.api.tokens.viewer,
      body: { target_type: 'CASE', target_id: testCase.test_case_id, body: 'no deberia' },
    });
    expect(viewerComment.status).toBe(403);
    const listed = await assertOk(await api(harness.api, 'GET', `${base}/comments?target_type=CASE&target_id=${testCase.test_case_id}`, { token: harness.api.tokens.viewer }));
    expect(listed.comments.map((c: any) => c.comment_id)).toContain(comment.comment_id);

    // Ejecucion real -> defecto en triage + conocimiento aprendido
    const execution = await assertOk(await api(harness.api, 'POST', `${base}/test-suites/${suite.suite_id}/execute`, {
      token: harness.api.tokens.tester,
      body: { application_id: app.application_id, environment_id: env.environment_id, test_case_ids: [testCase.test_case_id] },
    }), 201);
    // La app sembrada apunta a example.com: si el entorno no responde, la ejecucion
    // puede no ser PASS; el defecto exige ejecucion existente, no un resultado concreto.
    const defect = await assertOk(await api(harness.api, 'POST', `${base}/defects`, {
      token: harness.api.tokens.tester,
      body: { execution_id: execution.execution_id, test_case_id: testCase.test_case_id, title: 'Fallo en home (triage)', severity: 'HIGH' },
    }), 201);
    expect(defect.status).toBe('OPEN');
    expect(defect.suite_id).toBe(suite.suite_id);
    const bogusDefect = await api(harness.api, 'POST', `${base}/defects`, {
      token: harness.api.tokens.tester,
      body: { execution_id: 'PEX-NOEXISTE', title: 'Imposible' },
    });
    expect(bogusDefect.status).toBe(404);
    const triaged = await assertOk(await api(harness.api, 'POST', `${base}/defects/${defect.defect_id}/status`, {
      token: harness.api.tokens.lead, body: { status: 'IN_TRIAGE' },
    }));
    expect(triaged.status).toBe('IN_TRIAGE');

    // Conocimiento: la ejecucion verificada deja registro (PASS -> TEST_CASE, otro -> DEFECT)
    const knowledge = await api(harness.api, 'GET', `${base}/knowledge`, { token: harness.api.tokens.viewer });
    expect(knowledge.status).toBe(200);
    const knowledgeText = JSON.stringify(knowledge.json.data);
    expect(knowledgeText).toContain(testCase.test_case_id);
    expect(knowledgeText.toLowerCase()).toContain('m44-visual-execution');
  } finally {
    demo.stop();
  }
});

test('2. requisitos M-10: crear historia, vincular, cobertura y generar automatizaciones desde criterios', async () => {
  const demo = await startDemoServer();
  const projectId = `PROJ-M44-${Date.now()}`;
  createdProjects.push(projectId);
  try {
    await assertOk(await api(harness.api, 'POST', `${V1}/projects`, {
      token: harness.api.tokens.admin,
      body: { project_id: projectId, name: 'Proyecto M44', description: 'dinamico m44' },
    }), 201);
    const base = `${V1}/projects/${projectId}`;
    const story = await assertOk(await api(harness.api, 'POST', `${base}/requirements`, {
      token: harness.api.tokens.admin,
      body: {
        story_id: 'US-M44-1',
        title: 'Home de la demo',
        description: 'La home muestra el catalogo',
        acceptance_criteria: [
          'El titulo Demo Store QA es visible en la home',
          'El catalogo muestra al menos 3 productos',
        ],
      },
    }));
    expect(story.story_id).toBe('US-M44-1');
    const dupStory = await api(harness.api, 'POST', `${base}/requirements`, {
      token: harness.api.tokens.admin, body: { story_id: 'US-M44-1', title: 'Duplicada' },
    });
    expect(dupStory.status).toBe(409);

    const before = await assertOk(await api(harness.api, 'GET', `${base}/requirements/coverage`, { token: harness.api.tokens.admin }));
    expect(before.stories[0].coverage_gaps).toContain('sin_casos_vinculados');

    const { testCase } = await seedSuiteCase(projectId, 'req');
    const linked = await assertOk(await api(harness.api, 'POST', `${base}/requirements/US-M44-1/link-case`, {
      token: harness.api.tokens.admin, body: { test_case_id: testCase.test_case_id },
    }));
    expect(linked.linked_test_cases).toContain(testCase.test_case_id);
    const after = await assertOk(await api(harness.api, 'GET', `${base}/requirements/coverage`, { token: harness.api.tokens.admin }));
    expect(after.stories[0].coverage_gaps).toEqual([]);
    expect(after.stories[0].linked_existing).toContain(testCase.test_case_id);
    const badLink = await api(harness.api, 'POST', `${base}/requirements/US-M44-1/link-case`, {
      token: harness.api.tokens.admin, body: { test_case_id: 'TC-NOEXISTE' },
    });
    expect(badLink.status).toBe(404);

    // Generacion M-28 desde criterios (sin ejecutar; requiere pipelineExecutor null no afecta a M-28)
    const generated = await assertOk(await api(harness.api, 'POST', `${base}/automations/from-stories`, {
      token: harness.api.tokens.admin, body: { story_id: 'US-M44-1' },
    }));
    expect(generated.generated.length + generated.skipped.length).toBe(2);
    for (const item of generated.generated) {
      expect(item.automation_id).toBeTruthy();
      expect(item.state).toBeTruthy();
    }
    void demo;
  } finally {
    demo.stop();
  }
});

test('3. UI Chromium: Studio (plan, requisito vinculado, plantilla, dataset, defectos) y comentarios en casos', async ({ page }) => {
  test.setTimeout(300_000);
  mkdirSync(SCREENS, { recursive: true });
  const projectId = `PROJ-M44UI-${Date.now()}`;
  createdProjects.push(projectId);
  await assertOk(await api(harness.api, 'POST', `${V1}/projects`, {
    token: harness.api.tokens.admin,
    body: { project_id: projectId, name: 'Proyecto Studio UI', description: 'dinamico m44 ui' },
  }), 201);
  const { suite, testCase } = await seedSuiteCase(projectId, 'studio-ui');
  await login(page, harness, harness.api.tokens.admin);
  await page.getByLabel('Proyecto activo').selectOption(projectId);
  await goTo(page, 'studio');
  await expect(page.getByRole('table', { name: 'Planes de prueba' })).toBeVisible();
  await page.screenshot({ path: join(SCREENS, '01-studio.png'), fullPage: true });

  await page.getByLabel('Nombre del plan').fill('Plan UI M44');
  await page.getByLabel(`Suite studio-ui`, { exact: false }).check().catch(async () => {
    await page.locator('.check-row', { hasText: 'Suite studio-ui' }).locator('input').check();
  });
  await page.getByRole('button', { name: 'Guardar plan', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Plan guardado' }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Planes de prueba' }).locator('tbody tr').filter({ hasText: 'Plan UI M44' })).toBeVisible();
  await page.screenshot({ path: join(SCREENS, '02-plan-created.png'), fullPage: true });

  await page.getByLabel('Titulo de la historia').fill('Historia UI M44');
  await page.getByLabel('Criterios de aceptacion (uno por linea)').fill('El titulo es visible\nEl catalogo se ve');
  await page.getByRole('button', { name: 'Crear requisito' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Requisito creado' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Vincular caso' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Caso vinculado' }).first()).toBeVisible();
  await page.screenshot({ path: join(SCREENS, '03-requirements-coverage.png'), fullPage: true });

  await page.getByLabel('Nombre de la plantilla').fill('TPL UI M44');
  await page.getByLabel('Objetivo de la plantilla').fill('home generica ui');
  await page.getByLabel('Pasos de la plantilla (uno por linea)').fill('Ir a la Home\nVerificar titulo');
  await page.getByLabel('Resultado esperado de la plantilla').fill('Titulo visible');
  await page.getByRole('button', { name: 'Guardar plantilla', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Plantilla guardada' }).first()).toBeVisible();
  await page.getByLabel('Nombre del caso aplicado (opcional)').fill('Caso UI desde plantilla');
  await page.getByRole('button', { name: 'Aplicar plantilla' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Caso creado desde plantilla' }).first()).toBeVisible();

  await page.getByLabel('Nombre del dataset').fill('Datos UI');
  await page.getByLabel('Campos del dataset (coma)').fill('email, nombre');
  await page.getByRole('button', { name: 'Guardar dataset' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Dataset guardado' }).first()).toBeVisible();
  await page.getByRole('table', { name: 'Datos de prueba' }).locator('tbody tr').filter({ hasText: 'Datos UI' }).getByRole('button', { name: 'Vista previa' }).click();
  await expect(page.getByText(/user1@example\.com/)).toBeAttached();
  await page.screenshot({ path: join(SCREENS, '04-dataset-preview.png'), fullPage: true });

  // Comentarios desde Suites y casos
  await goTo(page, 'test-management');
  const row = page.getByRole('table', { name: 'Casos de prueba' }).locator('tbody tr').filter({ hasText: testCase.test_case_id });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Comentarios' }).click();
  await expect(page.locator('#case-comments')).toContainText('Comentarios');
  await page.getByLabel('Nuevo comentario').fill('Comentario de equipo M44');
  await page.getByRole('button', { name: 'Agregar comentario' }).click();
  await expect(page.locator('#case-comments')).toContainText('Comentario de equipo M44');
  await page.screenshot({ path: join(SCREENS, '05-case-comments.png'), fullPage: true });

  // Sugerencias negativas -> borrador INACTIVE
  await row.getByRole('button', { name: 'Sugerir negativos' }).click();
  await expect(page.locator('#case-suggestions')).toContainText('Escenarios negativos sugeridos');
  await page.locator('#case-suggestions').getByRole('button', { name: 'Crear caso borrador' }).first().click();
  await expect(page.locator('.toast').filter({ hasText: 'Borrador creado' }).first()).toBeVisible();
});

test('4. inteligencia: recomendaciones declaradas y consistencia con contradicciones/sin evidencia', async () => {
  const base = `${V1}/projects/PROJ-API`;
  const objective = 'Coordina un equipo de especialistas para disenar casos, revisar accesibilidad y ejecutar verificaciones';
  const recommendations = await assertOk(await api(harness.api, 'GET', `${base}/agent-recommendations?objective=${encodeURIComponent(objective)}`, { token: harness.api.tokens.viewer }));
  const ids = recommendations.recommendations.map((r: any) => r.agent_id);
  expect(ids).toContain('qa-lead');
  expect(ids).toContain('test-designer');
  expect(recommendations.coordinator).toContain('qa-lead');
  for (const rec of recommendations.recommendations) {
    expect(rec.matched_work_types.length + rec.matched_skills.length + (rec.agent_id === 'qa-lead' ? 1 : 0)).toBeGreaterThan(0);
  }
  const agents = await assertOk(await api(harness.api, 'GET', `${base}/agents`, { token: harness.api.tokens.viewer }));
  const knownIds = new Set(agents.map((a: any) => a.agent_id));
  for (const rec of recommendations.recommendations) expect(knownIds.has(rec.agent_id)).toBe(true);

  // Mision + tareas runtime falsas con salidas controladas (blocked true/false y salida corta)
  const mission = await assertOk(await api(harness.api, 'POST', `${base}/missions`, {
    token: harness.api.tokens.tester,
    body: {
      objective: 'M44 consistencia',
      priority: 'MEDIUM',
      tasks: [
        { task_id: 'm44-c-1', objective: 'Coordina y resume', work_type: 'COORDINATION' },
        { task_id: 'm44-c-2', objective: 'Disena casos', work_type: 'DESIGN', depends_on: ['m44-c-1'] },
      ],
    },
  }), 201);
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m44-consistency-'));
  const script = join(dir, 'fake-cli.mjs');
  writeFileSync(script, `console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: process.env.M44_FAKE_OUTPUT ?? '{}' } }));\n`, 'utf8');
  try {
    const projectServices = harness.api.services.project('PROJ-API');
    const runtime = new AgentRuntimeService({
      rootDir: join(projectServices.dataRoot, 'agent-runtime'),
      projectId: 'PROJ-API',
      repoRoot: REPO_ROOT,
      agents: new OpenCodeAgentRegistry(REPO_ROOT),
      opencodeBin: process.execPath,
      opencodePrefixArgs: [script],
      timeoutMs: 30_000,
    });
    const runTask = async (agentId: string, output: string): Promise<void> => {
      process.env.M44_FAKE_OUTPUT = output;
      const task = runtime.start({ agent_id: agentId, prompt: 'tarea consistencia m44', created_by: 'test', parent_mission_id: mission.mission_id });
      const deadline = Date.now() + 30_000;
      for (;;) {
        const current = runtime.get(task.task_id);
        if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(current.state)) break;
        if (Date.now() > deadline) throw new Error('timeout fake cli');
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    await runTask('qa-lead', '{"blocked":false,"summary":"verificacion completa con evidencia suficiente para concluir"}');
    await runTask('test-designer', '{"blocked":true,"summary":"no se pudo verificar por falta de datos de entrada"}');
    await runTask('qa-reviewer', 'ok');
    delete process.env.M44_FAKE_OUTPUT;

    const consistency = await assertOk(await api(harness.api, 'GET', `${base}/missions/${mission.mission_id}/consistency`, { token: harness.api.tokens.tester }));
    const rules = consistency.flags.map((f: any) => f.rule);
    expect(rules).toContain('CONTRADICTORY_BLOCK');
    expect(rules).toContain('NO_EVIDENCE');
    expect(consistency.recommendation).toContain('qa-lead');
  } finally {
    delete process.env.M44_FAKE_OUTPUT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. generacion desde OpenAPI: casos borrador INACTIVE con pasos de request/status', async () => {
  const { suite } = await seedSuiteCase('PROJ-API', 'openapi');
  const base = `${V1}/projects/PROJ-API`;
  const openapi = {
    openapi: '3.1.0',
    info: { title: 'Items API', version: '1.0.0' },
    paths: {
      '/items': {
        get: { summary: 'Listar items', responses: { '200': { description: 'OK' } } },
        post: { summary: 'Crear item', responses: { '201': { description: 'Created' }, '400': { description: 'Bad' } } },
      },
      '/items/{id}': {
        delete: { responses: { '204': { description: 'Borrado' } } },
      },
    },
  };
  const generated = await assertOk(await api(harness.api, 'POST', `${base}/test-suites/${suite.suite_id}/generate-from-openapi`, {
    token: harness.api.tokens.admin, body: { openapi },
  }));
  expect(generated.total_operations).toBe(3);
  expect(generated.created.every((c: any) => c.status === 'INACTIVE')).toBe(true);
  const cases = await assertOk(await api(harness.api, 'GET', `${base}/test-cases?suite_id=${suite.suite_id}`, { token: harness.api.tokens.viewer }));
  const byName = new Map<string, any>(cases.cases.map((c: any) => [c.name, c]));
  expect(byName.get('GET /items')?.steps.map((s: any) => s.description)).toEqual(['Request GET /items', 'Assert status 200']);
  expect(byName.get('POST /items')?.expected_result).toContain('201');
  expect(byName.get('GET /items')?.type).toBe('API');
  const invalid = await api(harness.api, 'POST', `${base}/test-suites/${suite.suite_id}/generate-from-openapi`, {
    token: harness.api.tokens.admin, body: { openapi: {} },
  });
  expect(invalid.status).toBe(400);
  const viewerDenied = await api(harness.api, 'POST', `${base}/test-suites/${suite.suite_id}/generate-from-openapi`, {
    token: harness.api.tokens.viewer, body: { openapi },
  });
  expect(viewerDenied.status).toBe(403);
});
