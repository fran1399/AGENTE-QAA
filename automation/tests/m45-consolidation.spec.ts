/**
 * M-45 - Consolidacion: cableado CLI->M-30, operaciones de misiones, eventos
 * M-29 desde M-30, referencias de skills, adaptadores canonicos y sandbox
 * temporal por tarea. Sin mocks de integracion real (la ejecucion del test 1
 * corre el runner real contra la demo autocontenida).
 */
import { test, expect } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AgentRuntimeService } from '../agents/agent-runtime.js';
import { QaApiServer } from '../api/api-server.js';
import { buildPipelineForCli } from '../api/cli.js';
import { hashApiToken, type ApiServerConfig } from '../api/index.js';
import { OpenCodeAgentRegistry } from '../orchestration/agent-selector.js';
import { CloudWatchAdapter as CloudWatchFlat } from '../runner/adapters/cloudwatch.js';
import { CloudWatchAdapter as CloudWatchNested } from '../runner/adapters/cloudwatch/cloudwatch.js';
import { DatabaseAdapter as DatabaseFlat } from '../runner/adapters/database.js';
import { DatabaseAdapter as DatabaseNested } from '../runner/adapters/database/database.js';
import { FigmaAdapter as FigmaFlat } from '../runner/adapters/figma.js';
import { FigmaAdapter as FigmaNested } from '../runner/adapters/figma/figma.js';
import { GitLabAdapter as GitLabFlat } from '../runner/adapters/gitlab.js';
import { GitLabAdapter as GitLabNested } from '../runner/adapters/gitlab/gitlab.js';
import { api, createM31Harness, REPO_ROOT } from './m31-helpers.js';
import { createM32Harness } from './m32-helpers.js';
import { makeGate, makePolicy } from './m30-helpers.js';
import { reservePort } from './port-lock.js';

const V1 = '/api/v1';
const DEMO_SPEC = 'automation/specs/demo-web/site.spec.ts';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test('1. CLI cablea M-30: una ejecucion valida llega al pipeline real (runner demo PASS)', async () => {
  test.setTimeout(360_000);
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m45-cli-'));
  const policy = makePolicy({
    policy_id: 'POLICY-FULL-M45',
    name: 'Full M-45 CLI',
    strategy: 'FULL_REGRESSION',
    trigger: { event_types: ['REGRESSION_REQUEST'], requested_actions: ['RUN_FULL'] },
    selection: { mode: 'FULL', reason: 'Web demo completa via CLI' },
    quality_gate: makeGate({ gate_id: 'QG-M45', min_passed: 2, expected_tests: 2 }),
  });
  const pipelineConfigPath = join(dir, 'projects.json');
  writeFileSync(pipelineConfigPath, JSON.stringify({
    projects: [{
      project_id: 'PROJ-DEMO-QAA',
      name: 'Demo CLI M45',
      repositories: ['local/demo-qaa'],
      allowed_providers: ['local'],
      allowed_events: ['REGRESSION_REQUEST'],
      default_policy_id: 'POLICY-FULL-M45',
      suite_manifest: 'automation/manifests/SUITE-demo-qaa-web.json',
      all_test_cases: ['TC-DEMO-WEB-1', 'TC-DEMO-WEB-2'],
      authorized_actors: ['ci-bot'],
      authorized_approvers: ['qa-lead'],
      policies: [policy],
    }],
  }, null, 2), 'utf8');
  const config: ApiServerConfig = {
    host: '127.0.0.1',
    port: 0,
    api_version: 'v1',
    repo_root: REPO_ROOT,
    root_dir: join(dir, 'api'),
    projects: [{
      project_id: 'PROJ-DEMO-QAA',
      name: 'Demo CLI M45',
      repository: 'local/demo-qaa',
      data_root: join(dir, 'proj'),
      pipeline_project_id: 'PROJ-DEMO-QAA',
      suite_ids: ['SUITE-demo-qaa-web'],
      authorized_approvers: ['qa-lead'],
    }],
    auth: {
      keys: [{
        key_id: 'KEY-M45',
        token_sha256: hashApiToken('m45-cli-token'),
        subject: 'ci-bot',
        roles: ['admin'],
        projects: '*',
      }],
    },
    rate_limit: { window_ms: 60_000, max_requests: 1000 },
    max_body_bytes: 1_000_000,
  };
  let server: QaApiServer | undefined;
  try {
    const pipeline = buildPipelineForCli(config, { pipelineConfigPath, allowUnsignedLocal: true });
    expect(pipeline, 'el helper CLI debe registrar M-30').toBeTruthy();
    server = new QaApiServer({ config, pipeline });
    const address = await server.start();
    const res = await fetch(`${address.base_url}${V1}/projects/PROJ-DEMO-QAA/executions`, {
      method: 'POST',
      headers: { authorization: 'Bearer m45-cli-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        idempotency_key: 'm45-cli-1',
        policy_id: 'POLICY-FULL-M45',
        event_type: 'REGRESSION_REQUEST',
        requested_actions: ['RUN_FULL'],
      }),
    });
    const body = await res.json() as any;
    expect(res.status, JSON.stringify(body)).toBe(201);
    expect(body.data.status).toBe('COMPLETED');
    expect(body.data.result_status).toBe('PASS');
    expect(body.data.summary.executed).toBe(2);

    // Configuracion pipeline ausente explicita -> error claro; por defecto -> undefined honesto.
    expect(() => buildPipelineForCli(config, { pipelineConfigPath: join(dir, 'nope.json'), explicit: true }))
      .toThrow(/no encontrada/);
    const emptyRoot = join(dir, 'empty-root');
    mkdirSync(emptyRoot, { recursive: true });
    expect(buildPipelineForCli({ ...config, repo_root: emptyRoot })).toBeUndefined();
  } finally {
    await server?.stop().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. missionOperations refleja el endpoint real de ejecucion (run) segun estado', async () => {
  const harness = await createM31Harness('m45ops');
  try {
    const mission = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
      token: harness.tokens.tester,
      body: {
        objective: 'M45 operaciones de mision',
        priority: 'MEDIUM',
        tasks: [{ task_id: 't1', objective: 'Coordina el objetivo en una frase. NO uses herramientas.', work_type: 'COORDINATION' }],
      },
    });
    expect(mission.status, mission.text).toBe(201);
    const missionId = mission.json.data.mission_id as string;
    const activity = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/plan`, { token: harness.tokens.tester });
    expect(activity.status, activity.text).toBe(200);
    expect(activity.json.data.operations.run.available).toBe(true);
    expect(activity.json.data.operations.pause.available).toBe(false);
    const cancelled = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions/${missionId}/cancel`, {
      token: harness.tokens.lead, body: { reason: 'cierre m45 test' },
    });
    expect(cancelled.status, cancelled.text).toBe(200);
    const after = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/plan`, { token: harness.tokens.tester });
    expect(after.json.data.operations.run.available).toBe(false);
  } finally {
    await harness.cleanup();
  }
});

test('3. eventos M-29 desde ejecuciones M-30: tendencias y flakiness dejan de ser cero', async () => {
  test.setTimeout(360_000);
  const harness = await createM32Harness('m45events', { pipelineExecutor: null });
  const reservation = await reservePort();
  const demo: ChildProcess = spawn(process.execPath, ['automation/scripts/serve-demo.mjs', String(reservation.port)], {
    cwd: REPO_ROOT, stdio: 'ignore', windowsHide: true,
  });
  const demoUrl = `http://127.0.0.1:${reservation.port}`;
  try {
    const deadline = Date.now() + 15_000;
    for (;;) {
      try {
        const res = await fetch(`${demoUrl}/`);
        if (res.ok) break;
      } catch { /* aun no */ }
      if (Date.now() > deadline) throw new Error('demo no respondio');
      await new Promise((r) => setTimeout(r, 200));
    }
    const assertOk = async (res: { status: number; text: string }, status = 200): Promise<any> => {
      expect(res.status, res.text).toBe(status);
      return (res as any).json.data;
    };
    const app = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/visual-catalog/applications`, {
      token: harness.api.tokens.admin, body: { name: 'Demo events', base_url: demoUrl },
    }));
    const env = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/visual-catalog/environments`, {
      token: harness.api.tokens.admin,
      body: { application_id: app.application_id, name: 'Local', base_url: demoUrl },
    }));
    const suite = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites`, {
      token: harness.api.tokens.admin,
      body: { name: 'Suite events', application_id: app.application_id, environment_id: env.environment_id },
    }));
    const testCase = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-cases`, {
      token: harness.api.tokens.admin,
      body: {
        suite_id: suite.suite_id, name: 'Home visible', steps: 'Ir a la Home\nVerificar heading',
        expected_result: 'Heading visible', spec: DEMO_SPEC, test_name: 'home renders the product catalog',
      },
    }));
    const execution = await assertOk(await api(harness.api, 'POST', `${V1}/projects/PROJ-API/test-suites/${suite.suite_id}/execute`, {
      token: harness.api.tokens.tester,
      body: { application_id: app.application_id, environment_id: env.environment_id, test_case_ids: [testCase.test_case_id] },
    }), 201);
    expect(execution.result_status).toBe('PASS');

    const insights = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/insights`, { token: harness.api.tokens.viewer }));
    const totalByTrend = (insights.trends.points as Array<{ metrics: Record<string, number> }>)
      .reduce((sum, p) => sum + Number(p.metrics.executions ?? 0), 0);
    expect(totalByTrend).toBeGreaterThanOrEqual(1);

    const flakiness = await assertOk(await api(harness.api, 'GET', `${V1}/projects/PROJ-API/flakiness?test_case_id=${testCase.test_case_id}`, { token: harness.api.tokens.viewer }));
    const entry = (flakiness as Array<Record<string, unknown>>).find((f) => f.test_case_id === testCase.test_case_id);
    expect(entry, 'flakiness debe observar el caso ejecutado').toBeTruthy();
    expect(Number(entry!.observations)).toBeGreaterThanOrEqual(1);
  } finally {
    demo.kill();
    reservation.release();
    await harness.cleanup();
  }
});

test('4. las 17 skills tienen al menos una referencia en los prompts de agentes', async () => {
  const skillsDir = join(REPO_ROOT, '.opencode', 'skills');
  const agentFiles = readdirSync(join(REPO_ROOT, '.opencode', 'agents')).filter((f) => f.endsWith('.md'));
  const agentText = agentFiles.map((f) => readFileSync(join(REPO_ROOT, '.opencode', 'agents', f), 'utf8')).join('\n');
  const skillNames = readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  expect(skillNames.length).toBe(17);
  for (const skill of skillNames) {
    expect(agentText.includes(skill), `skill sin referencia en agentes: ${skill}`).toBe(true);
  }
});

test('5. adaptadores canonicos: la via anidada re-exporta la implementacion plana', async () => {
  expect(FigmaNested).toBe(FigmaFlat);
  expect(GitLabNested).toBe(GitLabFlat);
  expect(CloudWatchNested).toBe(CloudWatchFlat);
  expect(DatabaseNested).toBe(DatabaseFlat);
});

test('6. runtime: TMP/TEMP por tarea dentro de task-temps y limpieza al finalizar', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m45-sandbox-'));
  const script = join(dir, 'fake-cli.mjs');
  writeFileSync(script, `console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: 'TMPCHECK:' + (process.env.TMP ?? '') } }));\n`, 'utf8');
  try {
    const service = new AgentRuntimeService({
      rootDir: join(dir, 'runtime'),
      projectId: 'PROJ-M45',
      repoRoot: REPO_ROOT,
      agents: new OpenCodeAgentRegistry(REPO_ROOT),
      opencodeBin: process.execPath,
      opencodePrefixArgs: [script],
      timeoutMs: 30_000,
    });
    const task = service.start({ agent_id: 'qa-lead', prompt: 'tarea sandbox m45', created_by: 'test' });
    const deadline = Date.now() + 30_000;
    let done = service.get(task.task_id);
    while (!['COMPLETED', 'FAILED', 'CANCELLED'].includes(done.state) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      done = service.get(task.task_id);
    }
    expect(done.state).toBe('COMPLETED');
    expect(done.output_text).toContain('task-temps');
    expect(done.output_text).toContain(task.task_id);
    expect(existsSync(join(dir, 'runtime', 'task-temps', task.task_id))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
