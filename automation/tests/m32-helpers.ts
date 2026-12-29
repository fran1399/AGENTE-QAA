/** M-32 - Helpers: Dashboard real + API M-31 real sobre stores temporales. */
import type { Page } from '@playwright/test';

import { createDashboardServer, type DashboardServer } from '../dashboard/server.js';
import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

export interface M32Harness {
  dashboard: DashboardServer;
  dashboardUrl: string;
  api: M31Harness;
  pageUrl: string;
  cleanup: () => Promise<void>;
}

export async function createM32Harness(
  prefix: string,
  options: {
    enableSecurity?: boolean;
    sessionTtlMs?: number;
    /** M-42.3: null = runner real M-27 sin executor inyectado. */
    pipelineExecutor?: import('../orchestration/compose.js').TestExecutor | null;
    pipelineProject?: Record<string, unknown>;
  } = {},
): Promise<M32Harness> {
  const dashboard = createDashboardServer({ repoRoot: process.cwd() });
  const address = await dashboard.start();
  const api = await createM31Harness(prefix, {
    corsAllowedOrigins: [address.base_url],
    ...(options.enableSecurity ? { enableSecurity: true } : {}),
    ...(options.sessionTtlMs ? { sessionTtlMs: options.sessionTtlMs } : {}),
    ...('pipelineExecutor' in options ? { pipelineExecutor: options.pipelineExecutor } : {}),
    ...(options.pipelineProject ? { pipelineProject: options.pipelineProject } : {}),
  });
  return {
    dashboard,
    dashboardUrl: address.base_url,
    api,
    pageUrl: `${address.base_url}/?api=${encodeURIComponent(api.baseUrl)}`,
    cleanup: async () => {
      await dashboard.stop();
      await api.cleanup();
    },
  };
}

export async function login(page: Page, harness: M32Harness, token: string): Promise<void> {
  await page.goto(harness.pageUrl);
  await page.getByLabel('API key').fill(token);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.getByRole('navigation', { name: 'Navegacion principal' }).waitFor();
}

export async function goTo(page: Page, routeId: string): Promise<void> {
  const link = page.locator(`[data-nav-id="${routeId}"]`);
  // M-56: el modo simple solo muestra las 8 secciones aprobadas. Si la ruta
  // pedida vive en el modo avanzado, se cambia de modo para alcanzarla.
  if ((await link.count()) === 0 || !(await link.first().isVisible())) {
    const advanced = page.locator('[data-mode-switch="sidebar"] [data-mode-option="advanced"]');
    if (await advanced.count()) {
      await advanced.first().click();
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'advanced');
    }
  }
  const target = page.locator(`[data-nav-id="${routeId}"]`).first();
  const toggle = page.locator('.menu-toggle');
  if ((await toggle.count()) > 0 && (await toggle.isVisible())) {
    // En móvil el sidebar queda cerrado tras re-renderizar el shell y los
    // enlaces fuera de pantalla siguen teniendo caja (Playwright los ve "visibles").
    const open = await page.locator('#sidebar').evaluate((node) => node.classList.contains('sidebar--open')).catch(() => false);
    if (!open) {
      await toggle.click();
      await page.locator('#sidebar.sidebar--open').waitFor();
    }
  }
  await target.click();
  await page.waitForFunction((id) => window.location.hash === `#/${id}`, routeId);
}

export async function seedPipelineExecution(
  harness: M32Harness,
  options: { policy?: string; eventType?: string; actions?: string[]; idempotencyKey?: string } = {},
): Promise<string> {
  const res = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/executions', {
    token: harness.api.tokens.tester,
    body: {
      idempotency_key: options.idempotencyKey ?? `m32-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      policy_id: options.policy ?? 'POLICY-FULL',
      event_type: options.eventType ?? 'REGRESSION_REQUEST',
      requested_actions: options.actions ?? ['RUN_FULL'],
    },
  });
  if (res.status !== 201) throw new Error(`No se pudo iniciar ejecucion: HTTP ${res.status} ${res.text}`);
  return String(res.json.data.execution_id);
}

export async function seedMission(harness: M32Harness, objective = 'Mision sembrada para Dashboard'): Promise<string> {
  const res = await api(harness.api, 'POST', '/api/v1/projects/PROJ-API/missions', {
    token: harness.api.tokens.tester,
    body: { objective, priority: 'MEDIUM' },
  });
  if (res.status !== 201) throw new Error(`No se pudo crear mision: HTTP ${res.status} ${res.text}`);
  return String(res.json.data.mission_id);
}

export function seedObservability(harness: M32Harness, count = 3): string[] {
  const project = harness.api.services.project('PROJ-API');
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const event = project.observability.emit({
      project_id: 'PROJ-API',
      event_type: i === count - 1 ? 'CASE_FAIL' : 'CASE_PASS',
      source: 'm32-seed',
      severity: i === count - 1 ? 'MEDIUM' : 'INFO',
      status: i === count - 1 ? 'FAIL' : 'PASS',
      execution_id: `EX-SEED-${i}`,
      metadata: { index: i, duration_ms: 5 + i },
    } as never);
    ids.push(event.event_id);
  }
  return ids;
}

export function seedTrace(harness: M32Harness): void {
  const project = harness.api.services.project('PROJ-API');
  const at = new Date().toISOString();
  project.trace.addNode({ node_id: 'REQ-UI-1', type: 'REQUIREMENT', project_id: 'PROJ-API', label: 'Requisito UI', metadata: {}, created_at: at });
  project.trace.addNode({ node_id: 'TC-UI-1', type: 'TEST_CASE', project_id: 'PROJ-API', label: 'Caso UI', metadata: {}, created_at: at });
  project.trace.addNode({ node_id: 'EV-UI-1', type: 'EVIDENCE', project_id: 'PROJ-API', label: 'evidencia-ui.json', metadata: { path: 'qa/evidence/evidencia-ui.json', exists: true }, created_at: at });
  project.trace.addNode({ node_id: 'RES-UI-1', type: 'RESULT', project_id: 'PROJ-API', label: 'PASS', metadata: {}, created_at: at });
  project.trace.link('REQ-UI-1', 'TC-UI-1', 'covered_by');
  project.trace.link('TC-UI-1', 'EV-UI-1', 'evidenced_by');
  project.trace.link('EV-UI-1', 'RES-UI-1', 'resulted_in');
}

export function seedAutomationDesign(harness: M32Harness): string {
  const project = harness.api.services.project('PROJ-API');
  const [opportunity] = project.automations.discover([{
    title: 'home renders the product catalog',
    description: 'Home visible',
    source_kind: 'MANUAL_TEST_CASE',
    test_case_id: 'TC-M32-UI',
    expected_behavior: 'Home visible',
    platform: 'web',
  }]);
  const design = project.automations.design({
    opportunity_id: opportunity.opportunity_id,
    objective: 'home renders the product catalog',
    steps: [
      { step_id: 'S1', order: 1, action: 'navigate', target: '/' },
      { step_id: 'S2', order: 2, action: 'assert_visible', target: 'h1', assertion: 'heading visible' },
    ],
    expected_results: ['Home visible'],
    verifications: ['heading visible'],
    required_evidence: ['screenshot', 'trace'],
    acceptance_criteria: ['AC-UI'],
    cleanup_strategy: ['none'],
    execution_conditions: ['demo up'],
  });
  project.automations.designer.approve(design.design_id, 'PROJ-API');
  return design.design_id;
}