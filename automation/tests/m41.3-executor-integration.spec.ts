/** M-41.3 - Diagnostico de confirmacion M-26 con runtime controlado (sin modelo). */
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentRuntimeTaskExecutor } from '../agents/agent-runtime-executor.js';
import type { AgentRuntimeService, AgentTaskRecord } from '../agents/agent-runtime.js';
import { AutonomousMissionOrchestrator } from '../orchestration/autonomous-orchestrator.js';
import { createM31Harness, type M31Harness } from './m31-helpers.js';

let harness: M31Harness;
test.beforeEach(async () => { harness = await createM31Harness('m413'); });
test.afterEach(async () => { if (harness) await harness.cleanup(); });

test('diagnostico: M-26 confirma o explica por que rechaza evidencia del executor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm413-evidence-'));
  try {
    const project = harness.services.project('PROJ-API');
    const mission = project.missions.createMission({
      project_id: 'PROJ-API',
      objective: 'M41.3 diagnostico de confirmacion',
      priority: 'MEDIUM',
      budget: { max_tasks: 2, max_agents: 2, max_retries_per_task: 0, max_delegation_depth: 1, max_duration_ms: 60_000, max_resource_units: 20 },
      tasks: [{ task_id: 'diag-task-1', objective: 'Coordina y devuelve JSON valido.', work_type: 'COORDINATION', required_evidence: ['LOG'] }],
    });
    const output = JSON.stringify({
      summary: 'Diagnostico completado', findings: ['f1'], evidence: ['e1'], confidence: 'HIGH', blocked: false,
    });
    const record: AgentTaskRecord = {
      task_id: 'AGT-DIAG', project_id: 'PROJ-API', agent_id: 'qa-lead', title: 'diag',
      prompt_redacted: '[redacted]', prompt_sha256: 'a'.repeat(64), state: 'COMPLETED',
      created_at: new Date().toISOString(), created_by: 'diag', started_at: new Date().toISOString(),
      ended_at: new Date().toISOString(), duration_ms: 1, exit_code: 0, output_text: output,
      events: [], auto_approve: false, session_id: 'ses_diag',
    };
    const fakeRuntime = { start: () => record, waitFor: async () => record } as unknown as AgentRuntimeService;
    const executor = new AgentRuntimeTaskExecutor(fakeRuntime, { evidenceDir: dir, actor: 'diag' });
    const orchestrator = new AutonomousMissionOrchestrator({
      repoRoot: process.cwd(), rootDir: project.missionsRoot, memory: project.memory, trace: project.trace, executor,
    });
    const result = await orchestrator.runMission(mission);
    const task = mission.plan.tasks[0];
    const resultNodeId = mission.trace_node_ids.find((id) => id.includes('M26-RES-'));
    const resultNode = resultNodeId ? project.trace.getNode(resultNodeId) : null;
    const detail = {
      mission_status: result.status,
      task_status: task.status,
      task_result_status: task.result?.status,
      task_result_validated: task.result?.result_validated,
      task_observed: task.result?.observed,
      result_node: resultNode?.metadata,
    };
    console.log('M413_DIAGNOSTIC ' + JSON.stringify(detail, null, 2));
    expect(task.result).toBeTruthy();
    expect(resultNode).toBeTruthy();
    expect(detail.task_result_status).toBe('SUCCESS');
    expect(detail.task_status).toBe('COMPLETED');
    expect(detail.task_result_validated).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
