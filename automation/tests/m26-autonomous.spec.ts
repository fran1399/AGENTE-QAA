// M-26 — Orquestador autónomo: pruebas unitarias y de integración.
//
// Reglas respetadas: NO EVIDENCE = NO CONFIRMED RESULT y FAIL != APP_BUG.
// Los ejecutores "ScriptedExecutor" de esta suite son dobles de prueba
// identificados; las integraciones reales se demuestran en
// m26-autonomous-e2e.spec.ts con QAComposition + motores reales.
import { test, expect } from '@playwright/test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  AutonomousMissionOrchestrator,
  taskResult,
  type TaskExecutor,
} from '../orchestration/autonomous-orchestrator.js';
import {
  OpenCodeAgentRegistry,
  selectAgent,
  type AgentRegistry,
} from '../orchestration/agent-selector.js';
import {
  MissionPlanner,
  detectCycle,
  parallelBatches,
  topologicalOrder,
} from '../orchestration/mission-planner.js';
import {
  canTransitionMission,
  canTransitionTask,
  MISSION_TRANSITIONS,
  validateMissionHistory,
} from '../orchestration/mission-state-machine.js';
import {
  DEFAULT_BUDGET,
  type Mission,
  type MissionInput,
  type MissionTask,
  type TaskEvidence,
  type TaskExecutionResult,
} from '../orchestration/mission-contracts.js';

const tempDirs: string[] = [];
let evidenceCounter = 0;

function makeTemp(prefix = 'm26'): string {
  const dir = mkdtempSync(join(tmpdir(), `agente-qaa-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

test.afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function makeEvidence(root: string, mission: Mission, task: MissionTask): TaskEvidence {
  const dir = join(root, 'evidence', mission.mission_id, task.task_id);
  mkdirSync(dir, { recursive: true });
  evidenceCounter += 1;
  const path = join(dir, `evidence-${evidenceCounter}.json`);
  writeFileSync(path, JSON.stringify({ task_id: task.task_id, attempt: task.attempts }), 'utf8');
  return {
    evidence_id: `EV-${mission.mission_id}-${task.task_id}-${evidenceCounter}`,
    type: 'LOG',
    path_or_reference: path,
    summary: `Evidencia de ${task.task_id}`,
    exists_on_disk: existsSync(path),
    produced_by_execution: true,
  };
}

function successWithEvidence(
  root: string,
  mission: Mission,
  task: MissionTask,
  extra: Partial<TaskExecutionResult> = {}
): TaskExecutionResult {
  return taskResult('SUCCESS', `Resultado validado de ${task.task_id}`, [makeEvidence(root, mission, task)], {
    result_validated: true,
    resource_units: 1,
    ...extra,
  });
}

function infraFailure(observed = 'Fallo de infraestructura simulado'): TaskExecutionResult {
  return taskResult('FAIL', observed, [], {
    failure_classification: 'TEST_INFRASTRUCTURE',
    resource_units: 1,
  });
}

class ScriptedExecutor implements TaskExecutor {
  readonly calls: Array<{ task_id: string; agent_id: string; attempt: number; at: number }> = [];

  constructor(
    private readonly handler: (
      task: MissionTask,
      mission: Mission
    ) => TaskExecutionResult | Promise<TaskExecutionResult>
  ) {}

  async execute(task: MissionTask, mission: Mission): Promise<TaskExecutionResult> {
    this.calls.push({
      task_id: task.task_id,
      agent_id: task.assigned_agent?.agent_id ?? 'none',
      attempt: task.attempts,
      at: Date.now(),
    });
    return this.handler(task, mission);
  }
}

function successExecutor(root: string, delayMs = 0): ScriptedExecutor {
  return new ScriptedExecutor(async (task, mission) => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return successWithEvidence(root, mission, task);
  });
}

function makeOrchestrator(
  root: string,
  executor?: TaskExecutor,
  overrides: { registry?: AgentRegistry } = {}
): AutonomousMissionOrchestrator {
  return new AutonomousMissionOrchestrator({
    rootDir: root,
    repoRoot: process.cwd(),
    executor,
    registry: overrides.registry,
  });
}

function baseInput(overrides: Partial<MissionInput> = {}): MissionInput {
  return {
    project_id: 'proj-m26',
    objective: 'Smoke M-26 con evidencia verificable',
    context: { all_test_cases: ['TC-M26-1'] },
    budget: { ...DEFAULT_BUDGET },
    ...overrides,
  };
}

function explicitTasks(tasks: NonNullable<MissionInput['tasks']>): NonNullable<MissionInput['tasks']> {
  return tasks;
}

test.describe('M-26 — Máquina de estados', () => {
  test('1. acepta transiciones válidas y rechaza saltos inválidos', () => {
    expect(canTransitionMission('PENDING', 'PLANNING')).toBe(true);
    expect(canTransitionMission('PLANNING', 'READY')).toBe(true);
    expect(canTransitionMission('READY', 'RUNNING')).toBe(true);
    expect(canTransitionMission('RUNNING', 'REVIEWING')).toBe(true);
    expect(canTransitionMission('REVIEWING', 'COMPLETED')).toBe(true);
    expect(canTransitionMission('COMPLETED', 'RUNNING')).toBe(false);
    expect(canTransitionMission('CANCELLED', 'READY')).toBe(false);

    expect(canTransitionTask('PENDING', 'READY')).toBe(true);
    expect(canTransitionTask('READY', 'RUNNING')).toBe(true);
    expect(canTransitionTask('RUNNING', 'COMPLETED')).toBe(true);
    expect(canTransitionTask('COMPLETED', 'RUNNING')).toBe(false);

    expect(MISSION_TRANSITIONS.PENDING).toContain('PLANNING');
    expect(MISSION_TRANSITIONS.COMPLETED).toHaveLength(0);
  });

  test('2. una misión ejecutada conserva historial contiguo y verificable', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(baseInput({ project_id: 'proj-history' }));
    const result = await orchestrator.runMission(mission);

    const recovered = orchestrator.recoverMission(mission.mission_id);
    expect(recovered).not.toBeNull();
    expect(recovered?.status).toBe('COMPLETED');
    const history = validateMissionHistory(recovered as Mission);
    expect(history.valid).toBe(true);
    expect(recovered?.state_history.map((t) => t.to)).toEqual([
      'PLANNING',
      'READY',
      'RUNNING',
      'REVIEWING',
      'COMPLETED',
    ]);
    expect(result.confidence).toBe('HIGH');
  });
});

test.describe('M-26 — Creación, planificación y selección', () => {
  test('3. crea una misión PENDING persistida y recuperable', () => {
    const root = makeTemp();
    const orchestrator = makeOrchestrator(root);
    const mission = orchestrator.createMission(baseInput({ project_id: 'proj-create' }));

    expect(mission.mission_id).toMatch(/^MIS-/);
    expect(mission.status).toBe('PENDING');
    expect(mission.plan.tasks.length).toBe(8);
    const recovered = orchestrator.recoverMission(mission.mission_id);
    expect(recovered?.mission_id).toBe(mission.mission_id);
    expect(recovered?.project_id).toBe('proj-create');
  });

  test('4. planifica automáticamente tareas, dependencias y evidencia requerida', () => {
    const root = makeTemp();
    const orchestrator = makeOrchestrator(root);
    const mission = orchestrator.createMission(
      baseInput({ project_id: 'proj-plan', objective: 'Smoke test de la web' })
    );

    const tasks = mission.plan.tasks;
    expect(tasks.map((t) => t.work_type)).toEqual([
      'COORDINATION',
      'RISK',
      'DESIGN',
      'TEST_DATA',
      'EXECUTION',
      'DIAGNOSIS',
      'REVIEW',
      'COORDINATION',
    ]);
    expect(tasks.map((t) => t.assigned_agent?.agent_id)).toEqual([
      'qa-lead',
      'risk-analyst',
      'test-designer',
      'test-data',
      'test-executor',
      'bug-analyst',
      'qa-reviewer',
      'qa-lead',
    ]);
    for (const task of tasks) {
      expect(task.acceptance_criteria.length).toBeGreaterThan(0);
      expect(task.required_evidence.length).toBeGreaterThan(0);
      expect(task.execution_limit_ms).toBeGreaterThan(0);
      expect(task.max_attempts).toBe(2);
    }
    const execution = tasks.find((t) => t.work_type === 'EXECUTION') as MissionTask;
    expect(execution.required_evidence).toEqual(
      expect.arrayContaining(['EXECUTION_TRACE', 'RUNNER_REPORT', 'EVIDENCE_FILES'])
    );
    expect(execution.resource_locks).toContain('runner');
    expect(mission.plan.dependencies.length).toBeGreaterThanOrEqual(7);
    expect(mission.skills.map((s) => s.skill_id)).toEqual(
      expect.arrayContaining(['test-design', 'playwright-qa', 'bug-analysis'])
    );
    expect(topologicalOrder(tasks).map((t) => t.task_id)).toEqual(tasks.map((t) => t.task_id));
  });

  test('5. selecciona el agente correcto por capacidad verificable y asigna Skills', () => {
    const registry = new OpenCodeAgentRegistry(process.cwd());
    const cases: Array<[string, string]> = [
      ['COORDINATION', 'qa-lead'],
      ['RISK', 'risk-analyst'],
      ['DESIGN', 'test-designer'],
      ['EXPLORATION', 'exploratory-qa'],
      ['TEST_DATA', 'test-data'],
      ['EXECUTION', 'test-executor'],
      ['DIAGNOSIS', 'bug-analyst'],
      ['REVIEW', 'qa-reviewer'],
    ];
    for (const [workType, expected] of cases) {
      const outcome = selectAgent(registry, {
        work_type: workType as never,
        objective: 'objetivo de prueba',
        required_tools: workType === 'EXECUTION' ? ['playwright'] : [],
      });
      expect(outcome.selected?.agent_id).toBe(expected);
      expect(outcome.selected?.capability_verified).toBe(true);
    }
    const design = selectAgent(registry, { work_type: 'DESIGN', objective: 'diseñar' });
    expect(design.selected?.skills.map((s) => s.skill_id)).toContain('test-design');
    const execution = selectAgent(registry, {
      work_type: 'EXECUTION',
      objective: 'ejecutar',
      required_tools: ['playwright'],
    });
    expect(execution.selected?.skills.map((s) => s.skill_id)).toContain('playwright-qa');

    const unavailable = selectAgent(registry, {
      work_type: 'EXECUTION',
      objective: 'ejecutar',
      availability: { 'test-executor': false },
    });
    expect(unavailable.selected).toBeNull();
    const unauthorizedTool = selectAgent(registry, {
      work_type: 'EXECUTION',
      objective: 'ejecutar',
      required_tools: ['herramienta-no-autorizada'],
    });
    expect(unauthorizedTool.selected).toBeNull();
    const tooDeep = selectAgent(registry, {
      work_type: 'DESIGN',
      objective: 'diseñar',
      delegation_depth: 3,
      max_delegation_depth: 2,
    });
    expect(tooDeep.selected).toBeNull();
  });

  test('6. detecta dependencias circulares antes de ejecutar', () => {
    const cycle = detectCycle([
      { task_id: 'a', depends_on: ['b'] },
      { task_id: 'b', depends_on: ['c'] },
      { task_id: 'c', depends_on: ['a'] },
    ]);
    expect(cycle.length).toBeGreaterThan(0);
    expect(cycle[0]).toBe(cycle[cycle.length - 1]);

    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-cycle',
        context: {},
        tasks: explicitTasks([
          { task_id: 'a', objective: 'A', work_type: 'COORDINATION', depends_on: ['b'] },
          { task_id: 'b', objective: 'B', work_type: 'COORDINATION', depends_on: ['a'] },
        ]),
      })
    );
    expect(mission.decisions[0].context.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('circular')])
    );
    return orchestrator.runMission(mission).then((result) => {
      expect(result.status).toBe('BLOCKED');
      expect(result.conclusion).toContain('circular');
      expect(executor.calls).toHaveLength(0);
    });
  });

  test('7. respeta el presupuesto de cantidad de tareas y de agentes', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const tooManyTasks = orchestrator.createMission(
      baseInput({ project_id: 'proj-budget-tasks', budget: { ...DEFAULT_BUDGET, max_tasks: 2 } })
    );
    expect(tooManyTasks.plan.tasks).toHaveLength(0);
    const result = await orchestrator.runMission(tooManyTasks);
    expect(result.status).toBe('BLOCKED');
    expect(result.conclusion).toContain('Plan sin tareas');
    expect(executor.calls).toHaveLength(0);

    const tooManyAgents = orchestrator.createMission(
      baseInput({ project_id: 'proj-budget-agents', budget: { ...DEFAULT_BUDGET, max_agents: 2 } })
    );
    const agentResult = await orchestrator.runMission(tooManyAgents);
    expect(agentResult.status).toBe('BLOCKED');
    expect(agentResult.conclusion).toContain('max_agents');
    expect(executor.calls).toHaveLength(0);
  });
});

test.describe('M-26 — Ejecución, supervisión y evidencia', () => {
  test('8. ejecuta secuencialmente respetando dependencias', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-sequential',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          {
            task_id: 't-2',
            objective: 'Ejecutar',
            work_type: 'EXECUTION',
            depends_on: ['t-1'],
            resource_locks: ['runner'],
          },
          { task_id: 't-3', objective: 'Revisar', work_type: 'REVIEW', depends_on: ['t-2'] },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('COMPLETED');
    expect(executor.calls.map((c) => c.task_id)).toEqual(['t-1', 't-2', 't-3']);
  });

  test('9. ejecuta en paralelo sólo tareas con locks disjuntos', async () => {
    let active = 0;
    let maxActive = 0;
    const root = makeTemp();
    const parallel = new ScriptedExecutor(async (task, mission) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      active -= 1;
      return successWithEvidence(root, mission, task);
    });
    const orchestrator = makeOrchestrator(root, parallel);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-parallel',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          {
            task_id: 't-2',
            objective: 'Ejecutar A',
            work_type: 'EXECUTION',
            depends_on: ['t-1'],
            resource_locks: ['runner-a'],
          },
          {
            task_id: 't-3',
            objective: 'Ejecutar B',
            work_type: 'EXECUTION',
            depends_on: ['t-1'],
            resource_locks: ['runner-b'],
          },
        ]),
      })
    );
    const batches = parallelBatches(mission.plan.tasks);
    expect(batches.map((b) => b.map((t) => t.task_id))).toEqual([['t-1'], ['t-2', 't-3']]);
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('COMPLETED');
    expect(maxActive).toBeGreaterThanOrEqual(2);

    let serialMax = 0;
    let serialActive = 0;
    const root2 = makeTemp();
    const serial = new ScriptedExecutor(async (task, mission) => {
      serialActive += 1;
      serialMax = Math.max(serialMax, serialActive);
      await new Promise((resolve) => setTimeout(resolve, 15));
      serialActive -= 1;
      return successWithEvidence(root2, mission, task);
    });
    const orchestrator2 = makeOrchestrator(root2, serial);
    const mission2 = orchestrator2.createMission(
      baseInput({
        project_id: 'proj-serial',
        context: {},
        tasks: explicitTasks([
          {
            task_id: 't-1',
            objective: 'Ejecutar A',
            work_type: 'EXECUTION',
            resource_locks: ['runner'],
          },
          {
            task_id: 't-2',
            objective: 'Ejecutar B',
            work_type: 'EXECUTION',
            resource_locks: ['runner'],
          },
        ]),
      })
    );
    expect(parallelBatches(mission2.plan.tasks).map((b) => b.map((t) => t.task_id))).toEqual([
      ['t-1'],
      ['t-2'],
    ]);
    await orchestrator2.runMission(mission2);
    expect(serialMax).toBe(1);
  });

  test('10. misión completa: evidencia, evals, trazabilidad y consolidación', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(baseInput({ project_id: 'proj-complete' }));
    const result = await orchestrator.runMission(mission);

    expect(result.status).toBe('COMPLETED');
    expect(result.completed_tasks).toHaveLength(8);
    expect(result.failed_tasks).toHaveLength(0);
    expect(result.blocked_tasks).toHaveLength(0);
    expect(result.confidence).toBe('HIGH');
    expect(result.conclusion).toContain('consolidada');
    expect(result.evidence.length).toBeGreaterThanOrEqual(8);
    expect(result.evidence.every((e) => e.confirmed)).toBe(true);
    expect(result.eval_summary.evaluated_agents).toBe(7);
    expect(result.eval_summary.observations).toBeGreaterThanOrEqual(8);
    expect(result.eval_summary.reports.length).toBeGreaterThanOrEqual(7);
    expect(result.decisions.map((d) => d.kind)).toContain('CONSOLIDATE');

    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    const reqId = `M26-REQ-${mission.mission_id}`;
    const chain = orchestrator.trace.getChain(reqId, 'forward');
    expect(chain.complete).toBe(true);
    const types = new Set(chain.nodes.map((n) => n.type));
    expect(types.has('REQUIREMENT')).toBe(true);
    expect(types.has('TEST_CASE')).toBe(true);
    expect(types.has('EXECUTION')).toBe(true);
    expect(types.has('EVIDENCE')).toBe(true);
    expect(types.has('RESULT')).toBe(true);
    const executionTask = recovered.plan.tasks.find((t) => t.work_type === 'EXECUTION') as MissionTask;
    const taskNode = orchestrator.trace.getNode(`M26-TC-${mission.mission_id}-${executionTask.task_id}`);
    expect(taskNode?.metadata.agent_id).toBe('test-executor');
    expect(taskNode?.metadata.skill_ids).toEqual(expect.arrayContaining(['playwright-qa']));
    expect(orchestrator.trace.getTestsForRequirement(reqId).length).toBe(8);
  });

  test('11. detecta un FAIL y lo analiza sin confirmarlo como APP_BUG', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor((task, mission) => {
      if (task.task_id === 't-1') {
        return taskResult('FAIL', 'Fallo controlado', [], {
          failure_classification: 'APP_BUG',
          resource_units: 1,
        });
      }
      return successWithEvidence(root, mission, task);
    });
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-fail',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Ejecutar', work_type: 'EXECUTION' },
          { task_id: 't-2', objective: 'Diagnosticar', work_type: 'DIAGNOSIS', depends_on: ['t-1'] },
          { task_id: 't-3', objective: 'Revisar', work_type: 'REVIEW', depends_on: ['t-2'] },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('FAILED');
    expect(result.failed_tasks).toEqual(['t-1']);
    expect(result.completed_tasks).toEqual(expect.arrayContaining(['t-2', 't-3']));
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.results['t-1'].failure_classification).toBe('APP_BUG');
    // Sin evidencia no hay RESULT confirmado ni incidente automático.
    expect(orchestrator.trace.getNode(`M26-RES-${mission.mission_id}-t-1-1`)).toBeNull();
    const allNodes = [
      ...orchestrator.trace.getChain(`M26-REQ-${mission.mission_id}`, 'forward').nodes,
    ];
    expect(allNodes.some((n) => n.type === 'INCIDENT')).toBe(false);
    const diagnosisDecision = result.decisions.find((d) => d.kind === 'SUPERVISE' && d.task_id === 't-1');
    expect(diagnosisDecision?.reason).toContain('FAIL');
  });

  test('12. reintentos acotados: no supera max_attempts ni duplica evidencia', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor(() => infraFailure());
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-retry',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_retries_per_task: 1, max_delegation_depth: 0 },
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Validar datos', work_type: 'TEST_DATA' },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('FAILED');
    expect(executor.calls).toHaveLength(2);
    expect(executor.calls.map((c) => c.attempt)).toEqual([1, 2]);
    const kinds = result.decisions.map((d) => d.kind);
    expect(kinds).toContain('RETRY');
    expect(kinds).toContain('REPLAN');
    expect(result.evidence).toHaveLength(0);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.plan.tasks[0].attempts).toBe(2);
  });

  test('13. replanifica delegando a otro agente autorizado dentro del límite', async () => {
    const root = makeTemp();
    let calls = 0;
    const executor = new ScriptedExecutor((task, mission) => {
      calls += 1;
      if (calls <= 2) return infraFailure();
      return successWithEvidence(root, mission, task);
    });
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-replan',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_retries_per_task: 1, max_delegation_depth: 2 },
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Validar contratos', work_type: 'CONTRACT_VALIDATION' },
        ]),
      })
    );
    const originalAgent = mission.plan.tasks[0].assigned_agent?.agent_id;
    const result = await orchestrator.runMission(mission);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    const task = recovered.plan.tasks[0];
    expect(result.status).toBe('COMPLETED');
    expect(task.assigned_agent?.agent_id).not.toBe(originalAgent);
    expect(task.delegation_depth).toBe(1);
    expect(task.assigned_agent?.delegated_by).toBe(originalAgent);
    expect(result.decisions.map((d) => d.kind)).toContain('DELEGATE');
    expect(executor.calls).toHaveLength(3);
  });

  test('14. bloquea la delegación cuando se alcanzó la profundidad máxima', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor(() => infraFailure());
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-no-delegation',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_retries_per_task: 1, max_delegation_depth: 0 },
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Validar contratos', work_type: 'CONTRACT_VALIDATION' },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('FAILED');
    expect(result.decisions.map((d) => d.kind)).not.toContain('DELEGATE');
    expect(executor.calls).toHaveLength(2);
  });

  test('15. bloquea tareas sin agente con capacidad verificada y no ejecuta', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const emptyRegistry: AgentRegistry = { list: () => [] };
    const orchestrator = new AutonomousMissionOrchestrator({
      rootDir: root,
      repoRoot: process.cwd(),
      executor,
      registry: emptyRegistry,
    });
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-no-agent',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('BLOCKED');
    expect(result.blocked_tasks).toContain('t-1');
    expect(executor.calls).toHaveLength(0);
    expect(result.decisions.map((d) => d.kind)).toContain('BLOCK');
  });
});

test.describe('M-26 — Aprobaciones, cancelación y recuperación', () => {
  test('16. exige aprobación humana para acción sensible y reanuda al aprobar', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-approval',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          {
            task_id: 't-2',
            objective: 'Publicar resultados en Jira/Xray',
            work_type: 'COORDINATION',
            depends_on: ['t-1'],
            sensitive_action: 'JIRA_XRAY_WRITE',
          },
        ]),
      })
    );
    const pending = await orchestrator.runMission(mission);
    expect(pending.status).toBe('REQUIRES_APPROVAL');
    expect(pending.requires_approval).toEqual(['t-2']);
    expect(pending.decisions.map((d) => d.kind)).toContain('APPROVAL');
    expect(executor.calls.map((c) => c.task_id)).toEqual(['t-1']);

    const again = await orchestrator.runMission(mission.mission_id);
    expect(again.status).toBe('REQUIRES_APPROVAL');
    expect(executor.calls).toHaveLength(1);

    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    const approval = recovered.approvals.find((a) => a.action === 'JIRA_XRAY_WRITE');
    expect(approval?.status).toBe('PENDING');
    expect(approval?.scope).toContain(mission.mission_id);
    expect(approval?.approver).toBeNull();

    const approved = orchestrator.approveAction(
      mission.mission_id,
      approval!.approval_id,
      'reviewer-humano',
      true,
      'Autorizado para esta acción puntual'
    );
    expect(approved?.status).toBe('APPROVED');
    expect(approved?.approver).toBe('reviewer-humano');

    const completed = await orchestrator.runMission(mission.mission_id);
    expect(completed.status).toBe('COMPLETED');
    expect(executor.calls.map((c) => c.task_id)).toEqual(['t-1', 't-2']);
    const finalMission = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(finalMission.approvals[0].resolved_at).toBeTruthy();
    expect(finalMission.status).toBe('COMPLETED');
  });

  test('17. una aprobación no autoriza otras acciones sensibles', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-approval-scope',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          {
            task_id: 't-2',
            objective: 'Escribir en Jira/Xray',
            work_type: 'COORDINATION',
            depends_on: ['t-1'],
            sensitive_action: 'JIRA_XRAY_WRITE',
          },
          {
            task_id: 't-3',
            objective: 'Publicar resultados',
            work_type: 'COORDINATION',
            depends_on: ['t-1'],
            sensitive_action: 'PUBLISH_RESULTS',
          },
        ]),
      })
    );
    const pending = await orchestrator.runMission(mission);
    expect(pending.status).toBe('REQUIRES_APPROVAL');
    expect(pending.requires_approval.sort()).toEqual(['t-2', 't-3']);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    const jira = recovered.approvals.find((a) => a.action === 'JIRA_XRAY_WRITE')!;
    const publish = recovered.approvals.find((a) => a.action === 'PUBLISH_RESULTS')!;
    expect(jira.approval_id).not.toBe(publish.approval_id);

    orchestrator.approveAction(mission.mission_id, jira.approval_id, 'reviewer', true, 'Sólo Jira/Xray');
    const afterFirst = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(afterFirst.approvals.find((a) => a.approval_id === jira.approval_id)?.status).toBe('APPROVED');
    expect(afterFirst.approvals.find((a) => a.approval_id === publish.approval_id)?.status).toBe('PENDING');
    expect(afterFirst.status).toBe('REQUIRES_APPROVAL');

    orchestrator.approveAction(mission.mission_id, publish.approval_id, 'reviewer', true, 'Publicación autorizada');
    const completed = await orchestrator.runMission(mission.mission_id);
    expect(completed.status).toBe('COMPLETED');
    expect(executor.calls.map((c) => c.task_id)).toEqual(['t-1', 't-2', 't-3']);
  });

  test('18. rechaza una aprobación y bloquea la misión sin ejecutar la acción', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-approval-reject',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          {
            task_id: 't-2',
            objective: 'Hacer commit y push',
            work_type: 'COORDINATION',
            depends_on: ['t-1'],
            sensitive_action: 'COMMIT_PUSH_TAG_RELEASE',
          },
        ]),
      })
    );
    await orchestrator.runMission(mission);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    const approval = recovered.approvals[0];
    orchestrator.approveAction(mission.mission_id, approval.approval_id, 'reviewer', false, 'No autorizado');
    const after = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(after.status).toBe('BLOCKED');
    expect(after.approvals[0].status).toBe('REJECTED');
    expect(after.plan.tasks.find((t) => t.task_id === 't-2')?.status).toBe('BLOCKED');
    expect(executor.calls.map((c) => c.task_id)).toEqual(['t-1']);
  });

  test('19. cancela de forma controlada sin ejecutar tareas pendientes', () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(baseInput({ project_id: 'proj-cancel' }));
    const result = orchestrator.cancelMission(mission.mission_id, 'Cancelada por el usuario');
    expect(result?.status).toBe('CANCELLED');
    expect(result?.conclusion).toContain('Cancelada');
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.status).toBe('CANCELLED');
    expect(recovered.plan.tasks.every((t) => t.status === 'CANCELLED')).toBe(true);
    expect(recovered.state_history[recovered.state_history.length - 1].to).toBe('CANCELLED');
    expect(executor.calls).toHaveLength(0);
  });

  test('20. recupera una tarea interrumpida sin duplicar su ejecución', async () => {
    const root = makeTemp();
    const executor = successExecutor(root);
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-recover',
        context: {},
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar', work_type: 'COORDINATION' },
          { task_id: 't-2', objective: 'Ejecutar', work_type: 'EXECUTION', depends_on: ['t-1'] },
        ]),
      })
    );
    const record = orchestrator.memory.recall('proj-recover', {
      type: 'CONTEXT',
      tags: [`mission:${mission.mission_id}`],
      limit: 1,
    })[0];
    const interrupted = JSON.parse(JSON.stringify(record.content.mission)) as Mission;
    interrupted.status = 'RUNNING';
    interrupted.plan.tasks[0].status = 'RUNNING';
    interrupted.state_history.push({
      from: 'READY',
      to: 'RUNNING',
      reason: 'Interrupción simulada para probar reanudación',
      at: new Date().toISOString(),
      actor: 'test',
    });
    orchestrator.memory.update('proj-recover', record.id, {
      content: { ...record.content, mission: interrupted },
    });

    const result = await orchestrator.runMission(mission.mission_id);
    expect(result.status).toBe('COMPLETED');
    expect(executor.calls.filter((c) => c.task_id === 't-1')).toHaveLength(1);
    expect(executor.calls.filter((c) => c.task_id === 't-2')).toHaveLength(1);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.plan.tasks[0].status).toBe('COMPLETED');
    expect(recovered.plan.tasks[0].attempts).toBe(1);
  });
});

test.describe('M-26 — Persistencia, memoria, límites y contrato', () => {
  test('21. persiste por proyecto y aísla misiones entre proyectos y raíces', () => {
    const rootA = makeTemp();
    const rootB = makeTemp();
    const orchestrator = makeOrchestrator(rootA);
    const missionA = orchestrator.createMission(baseInput({ project_id: 'proj-iso-a' }));
    const missionB = orchestrator.createMission(baseInput({ project_id: 'proj-iso-b' }));
    const fileA = join(rootA, 'memory', 'proj-iso-a', 'memory.json');
    const fileB = join(rootA, 'memory', 'proj-iso-b', 'memory.json');
    expect(existsSync(fileA)).toBe(true);
    expect(existsSync(fileB)).toBe(true);
    expect(readFileSync(fileA, 'utf8')).toContain(missionA.mission_id);
    expect(readFileSync(fileA, 'utf8')).not.toContain(missionB.mission_id);
    expect(readFileSync(fileB, 'utf8')).toContain(missionB.mission_id);
    expect(readFileSync(fileB, 'utf8')).not.toContain(missionA.mission_id);

    const otherRootOrchestrator = makeOrchestrator(rootB);
    expect(otherRootOrchestrator.recoverMission(missionA.mission_id)).toBeNull();
  });

  test('22. usa memoria/historial previos como señal histórica no validada', async () => {
    const root = makeTemp();
    const orchestrator = makeOrchestrator(root, successExecutor(root));
    const first = orchestrator.createMission(baseInput({ project_id: 'proj-memory' }));
    await orchestrator.runMission(first);
    const outcomes = orchestrator.memory.recall('proj-memory', {
      type: 'RESULT',
      tags: ['m26-agent-outcome'],
      limit: 100,
    });
    expect(outcomes.length).toBeGreaterThanOrEqual(8);

    const second = orchestrator.createMission(
      baseInput({ project_id: 'proj-memory', objective: 'Segunda misión con historial' })
    );
    const context = second.decisions[0].context as {
      historical_context: {
        provenance: string;
        observations: number;
        reliability: Record<string, number>;
        used_for: string[];
      };
    };
    expect(context.historical_context.provenance).toBe('HISTORICAL_UNVALIDATED');
    expect(context.historical_context.observations).toBeGreaterThanOrEqual(8);
    expect(context.historical_context.reliability['qa-lead']).toBe(1);
    expect(context.historical_context.used_for).toContain('agent_selection');
  });

  test('23. detiene la misión al agotar el presupuesto de recursos', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor((task, mission) =>
      successWithEvidence(root, mission, task, { resource_units: 2 })
    );
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-resources',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_resource_units: 2 },
        tasks: explicitTasks([
          { task_id: 't-1', objective: 'Coordinar A', work_type: 'COORDINATION' },
          { task_id: 't-2', objective: 'Coordinar B', work_type: 'COORDINATION' },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('BLOCKED');
    expect(result.blocked_tasks).toContain('t-2');
    expect(result.decisions.map((d) => d.reason)).toContain('Presupuesto de recursos agotado');
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.resource_units_used).toBe(4);
  });

  test('24. aplica timeout por tarea y clasifica como infraestructura', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor(async (task, mission) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return successWithEvidence(root, mission, task);
    });
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-timeout',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_retries_per_task: 0, max_delegation_depth: 0 },
        tasks: explicitTasks([
          {
            task_id: 't-1',
            objective: 'Coordinar con timeout',
            work_type: 'COORDINATION',
            execution_limit_ms: 5,
          },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('FAILED');
    expect(result.failed_tasks).toEqual(['t-1']);
    expect(executor.calls).toHaveLength(1);
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.results['t-1'].observed).toContain('Timeout');
    expect(recovered.results['t-1'].failure_classification).toBe('TEST_INFRASTRUCTURE');
    expect(result.decisions.map((d) => d.kind)).toContain('SUPERVISE');
  });

  test('25. detiene la misión al superar el tiempo máximo configurado', async () => {
    const root = makeTemp();
    const executor = new ScriptedExecutor(async (task, mission) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return successWithEvidence(root, mission, task);
    });
    const orchestrator = makeOrchestrator(root, executor);
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-duration',
        context: {},
        budget: { ...DEFAULT_BUDGET, max_duration_ms: 5 },
        tasks: explicitTasks([
          {
            task_id: 't-1',
            objective: 'Coordinar',
            work_type: 'COORDINATION',
            execution_limit_ms: 1000,
          },
          { task_id: 't-2', objective: 'Revisar', work_type: 'REVIEW', depends_on: ['t-1'] },
        ]),
      })
    );
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('BLOCKED');
    expect(result.decisions.map((d) => d.reason)).toContain('Tiempo máximo de misión agotado');
    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    expect(recovered.plan.tasks.find((t) => t.task_id === 't-2')?.status).toBe('PENDING');
    expect(executor.calls).toHaveLength(1);
  });

  test('26. el resultado consolidado cumple el contrato y conserva la evidencia', async () => {
    const root = makeTemp();
    const orchestrator = makeOrchestrator(root, successExecutor(root));
    const mission = orchestrator.createMission(baseInput({ project_id: 'proj-contract' }));
    const result = await orchestrator.runMission(mission);
    expect(result.status).toBe('COMPLETED');
    expect(result.mission_id).toBe(mission.mission_id);
    expect(result.project_id).toBe(mission.project_id);
    expect(result.objective).toBe(mission.objective);
    expect(result.confidence).toBe('HIGH');
    expect(result.requires_approval).toHaveLength(0);
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.evidence.every((e) => e.confirmed && e.linked_task_ids.length > 0)).toBe(true);
    expect(result.trace_node_ids.length).toBeGreaterThan(0);
    expect(result.started_at <= result.finished_at).toBe(true);

    const recovered = orchestrator.recoverMission(mission.mission_id) as Mission;
    for (const task of recovered.plan.tasks) {
      expect(task.assigned_agent).not.toBeNull();
      expect(task.assigned_agent?.capability_verified).toBe(true);
      expect(task.acceptance_criteria.length).toBeGreaterThan(0);
      expect(task.required_evidence.length).toBeGreaterThan(0);
      expect(task.status).toBe('COMPLETED');
    }
    expect(validateMissionHistory(recovered).valid).toBe(true);
    expect(recovered.plan.tasks.some((t) => t.status !== 'COMPLETED')).toBe(false);
    expect(recovered.decisions.some((d) => d.kind === 'CONSOLIDATE')).toBe(true);
  });
});
