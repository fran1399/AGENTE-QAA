/**
 * M-41.2 - Autonomia multiagente REAL.
 *
 * Crea una mision M-26 de 3 tareas encadenadas (qa-lead + 2 especialistas),
 * la ejecuta por la API con AgentRuntimeTaskExecutor y OpenCode CLI real,
 * y verifica procesos, estados, evidencias y persistencia.
 */
import { test, expect } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
let harness: M31Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(900_000);

test.beforeEach(async () => { harness = await createM31Harness('m412'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

async function createMission(): Promise<string> {
  const res = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: harness.tokens.tester,
    body: {
      objective: 'M41.2: coordinar un analisis pequeño y revisar su evidencia',
      priority: 'MEDIUM',
      budget: { max_tasks: 6, max_agents: 6, max_retries_per_task: 1, max_delegation_depth: 1, max_duration_ms: 600_000, max_resource_units: 50 },
      tasks: [
        {
          objective: 'Coordina el objetivo y resume el plan en una frase. NO uses herramientas ni subagentes; responde solo el JSON del contrato con blocked=false.',
          work_type: 'COORDINATION',
          inputs: { demo: true },
          required_evidence: ['LOG'],
          execution_limit_ms: 120_000,
        },
        {
          objective: 'A partir del resultado de qa-lead, propone tres verificaciones concretas. NO uses herramientas; responde solo el JSON del contrato. Si hay gaps, ponlos en findings y usa blocked=false.',
          work_type: 'DESIGN',
          depends_on: ['m41-task-1'],
          inputs: { source: 'm41.2' },
          required_evidence: ['LOG'],
          execution_limit_ms: 120_000,
        },
        {
          objective: 'Revisa las tres verificaciones recibidas: marca gaps en findings. NO uses herramientas; responde solo el JSON del contrato con blocked=false. No confirmes defectos sin evidencia.',
          work_type: 'REVIEW',
          depends_on: ['m41-task-2'],
          inputs: { source: 'm41.2' },
          required_evidence: ['LOG'],
          execution_limit_ms: 120_000,
        },
      ].map((task, index) => ({ ...task, task_id: `m41-task-${index + 1}` })),
    },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data.mission_id as string;
}

test('mision autonoma real: qa-lead + especialistas, evidencias y persistencia', async () => {
  const missionId = await createMission();
  const run = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions/${missionId}/run`, {
    token: harness.tokens.tester,
    body: {},
  });
  expect(run.status, run.text).toBe(202);
  expect(run.json.data.executor).toBe('agent-runtime');

  let mission: Record<string, any> | null = null;
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline) {
    const res = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}`, { token: harness.tokens.tester });
    expect(res.status, res.text).toBe(200);
    mission = res.json.data as Record<string, any>;
    if (['COMPLETED', 'FAILED', 'BLOCKED', 'CANCELLED'].includes(String(mission.status))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  expect(mission, 'la mision debe terminar').toBeTruthy();
  expect(['COMPLETED', 'FAILED', 'BLOCKED'], `estado=${mission!.status}`).toContain(mission!.status);

  const missionResult = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/result`, { token: harness.tokens.tester });
  const tasks = await api(harness, 'GET', `${V1}/projects/PROJ-API/agent-tasks`, { token: harness.tokens.tester });
  expect(tasks.status, tasks.text).toBe(200);
  let missionTasks = (tasks.json.data as Array<Record<string, any>>).filter((t) => t.parent_mission_id === missionId);
  const terminalDeadline = Date.now() + 120_000;
  while (!missionTasks.every((t) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.state)) && Date.now() < terminalDeadline) {
    await new Promise((r) => setTimeout(r, 1000));
    const refreshed = await api(harness, 'GET', `${V1}/projects/PROJ-API/agent-tasks`, { token: harness.tokens.tester });
    missionTasks = (refreshed.json.data as Array<Record<string, any>>).filter((t) => t.parent_mission_id === missionId);
  }
  expect(missionTasks.length, JSON.stringify({ mission, missionTasks, missionResult: missionResult.json?.data })).toBeGreaterThanOrEqual(3);
  expect(new Set(missionTasks.map((t) => t.agent_id)).size).toBeGreaterThanOrEqual(3);
  expect(missionTasks.some((t) => t.agent_id === 'qa-lead')).toBe(true);
  expect(missionTasks.every((t) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.state))).toBe(true);

  const evidenceDir = join(harness.project.data_root, 'missions', missionId, 'runtime-evidence');
  expect(existsSync(evidenceDir)).toBe(true);
  const evidenceFiles = readdirSync(evidenceDir, { recursive: true }).filter((f) => String(f).endsWith('.json'));
  expect(evidenceFiles.length).toBeGreaterThanOrEqual(3);

  const result = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/result`, { token: harness.tokens.tester });
  expect(result.status, result.text).toBe(200);
  expect(Object.keys(result.json.data.results ?? {}).length).toBeGreaterThanOrEqual(3);
  expect(result.json.data.note).toContain('No se infiere APP_BUG');
});
