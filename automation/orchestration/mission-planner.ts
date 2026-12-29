/**
 * M-26 — Planificador de misiones: convierte un objetivo en un grafo de tareas
 * con dependencias, skills, evidencia requerida, límites y locks de recursos.
 */
import { randomUUID } from 'node:crypto';

import {
  type AgentRegistry,
  selectAgent,
  type SelectionContext,
} from './agent-selector.js';
import {
  type ExecutionBudget,
  type MissionDependency,
  type MissionInput,
  type MissionTask,
  type WorkType,
  type ApprovalAction,
} from './mission-contracts.js';

export interface PlanResult {
  tasks: MissionTask[];
  dependencies: MissionDependency[];
  warnings: string[];
}

const DEFAULT_REQUIRED_EVIDENCE: Record<WorkType, string[]> = {
  COORDINATION: ['DECISION_RECORD'],
  RISK: ['RISK_RECORD'],
  DESIGN: ['TEST_CASES'],
  EXPLORATION: ['EXPLORATORY_FINDING'],
  TEST_DATA: ['TEST_DATA_RECORD'],
  EXECUTION: ['EXECUTION_TRACE', 'RUNNER_REPORT', 'EVIDENCE_FILES'],
  DIAGNOSIS: ['FAILURE_CLASSIFICATION'],
  REVIEW: ['REVIEWER_VERDICT'],
  CONTRACT_VALIDATION: ['CONTRACT_VALIDATION_RESULT'],
  INTEGRATION: ['INTEGRATION_STATUS'],
};

type PlannerTask = NonNullable<MissionInput['tasks']>[number] & { required_skills?: string[] };

function defaultTasks(objective: string): PlannerTask[] {
  const lower = objective.toLowerCase();
  const tasks: PlannerTask[] = [
    { objective: 'Analizar objetivo, contexto y restricciones de la misión', work_type: 'COORDINATION' },
    { objective: 'Evaluar riesgos y determinar nivel de validación proporcional', work_type: 'RISK', required_skills: ['regression'], depends_on: ['t-1'] },
    { objective: 'Diseñar casos/estrategia verificable', work_type: 'DESIGN', required_skills: ['test-design'], depends_on: ['t-2'] },
    { objective: 'Validar Test Data disponible antes de ejecutar', work_type: 'TEST_DATA', required_skills: ['test-data'], depends_on: ['t-3'] },
    { objective: 'Ejecutar pruebas con evidencia verificable', work_type: 'EXECUTION', required_skills: ['playwright-qa'], depends_on: ['t-4'], resource_locks: ['runner', 'project'] },
    { objective: 'Analizar fallos y clasificar sin asumir APP_BUG', work_type: 'DIAGNOSIS', required_skills: ['bug-analysis'], depends_on: ['t-5'] },
    { objective: 'Revisar resultados de forma independiente', work_type: 'REVIEW', required_skills: ['contract-validation'], depends_on: ['t-6'] },
    { objective: 'Consolidar resultado final con evidencia y confianza', work_type: 'COORDINATION', depends_on: ['t-7'] },
  ];
  if (lower.includes('explor')) {
    tasks.splice(3, 0, {
      objective: 'Explorar comportamiento no especificado',
      work_type: 'EXPLORATION',
      required_skills: ['exploratory-testing'],
      depends_on: ['t-2'],
    });
  }
  if (lower.includes('jira') || lower.includes('xray') || lower.includes('publicar') || lower.includes('commit')) {
    tasks.push({
      objective: 'Preparar acción externa sensible para aprobación humana',
      work_type: 'INTEGRATION',
      depends_on: ['t-8'],
      sensitive_action: 'EXTERNAL_INCIDENT_WRITE',
    });
  }
  return tasks;
}

export class MissionPlanner {
  constructor(private readonly registry: AgentRegistry) {}

  plan(input: MissionInput, budget: ExecutionBudget, missionId: string): PlanResult {
    const warnings: string[] = [];
    const now = new Date().toISOString();
    const rawTasks: PlannerTask[] = input.tasks ?? defaultTasks(input.objective);
    if (rawTasks.length > budget.max_tasks) {
      return {
        tasks: [],
        dependencies: [],
        warnings: [`Presupuesto excedido: ${rawTasks.length} tareas > max_tasks ${budget.max_tasks}`],
      };
    }

    const tasks: MissionTask[] = [];
    const dependencies: MissionDependency[] = [];
    const usedAgents = new Set<string>();
    const reliability = (input.context?.reliability as Record<string, number> | undefined) ?? {};
    const availability = (input.context?.availability as Record<string, boolean> | undefined) ?? {};

    for (let i = 0; i < rawTasks.length; i += 1) {
      const raw = rawTasks[i];
      const taskId = raw.task_id ?? `t-${i + 1}`;
      const selection: SelectionContext = {
        work_type: raw.work_type,
        objective: raw.objective,
        required_tools: raw.work_type === 'EXECUTION'
          ? ['playwright']
          : raw.work_type === 'CONTRACT_VALIDATION'
            ? ['validate_contracts']
            : [],
        required_skills: raw.work_type === 'DESIGN' ? ['test-design'] : [],
        used_agents: [...usedAgents],
        availability,
        risk: input.priority === 'CRITICAL' || input.priority === 'HIGH' ? 'HIGH' : 'MEDIUM',
        reliability,
        delegation_depth: 0,
        max_delegation_depth: budget.max_delegation_depth,
      };
      const selected = selectAgent(this.registry, selection).selected;
      if (!selected) {
        warnings.push(`Sin agente autorizado para ${taskId} (${raw.work_type})`);
      } else if (!usedAgents.has(selected.agent_id)) {
        if (usedAgents.size >= budget.max_agents) {
          warnings.push(`Presupuesto de agentes agotado antes de ${taskId}`);
        } else {
          usedAgents.add(selected.agent_id);
        }
      }

      const deps = raw.depends_on ?? [];
      for (const dep of deps) {
        dependencies.push({
          from_task_id: dep,
          to_task_id: taskId,
          kind: 'BLOCKS',
          reason: `${taskId} requiere resultado de ${dep}`,
        });
      }

      tasks.push({
        task_id: taskId,
        mission_id: missionId,
        objective: raw.objective,
        work_type: raw.work_type,
        status: 'PENDING',
        assigned_agent: selected,
        inputs: { ...(raw.inputs ?? {}), ...(raw.sensitive_action ? { sensitive_action: raw.sensitive_action } : {}) },
        expected_results: raw.expected_results?.length ? raw.expected_results : [`Resultado verificable de ${raw.work_type}`],
        acceptance_criteria: raw.acceptance_criteria?.length
          ? raw.acceptance_criteria
          : ['Evidencia suficiente y estado coherente'],
        required_evidence: raw.required_evidence?.length
          ? raw.required_evidence
          : DEFAULT_REQUIRED_EVIDENCE[raw.work_type],
        resource_locks: raw.resource_locks ?? [],
        // M-58: los agentes reales (OpenCode CLI) pueden superar 30s en una tarea;
      // el limite por defecto acompana al presupuesto de la mision (tope 5 min).
      execution_limit_ms: raw.execution_limit_ms ?? Math.min(300_000, budget.max_duration_ms),
        max_attempts: 1 + Math.max(0, budget.max_retries_per_task),
        attempts: 0,
        delegation_depth: 0,
        depends_on: deps,
        result: null,
        decided_by: null,
        created_at: now,
        updated_at: now,
      });
    }

    if (usedAgents.size > budget.max_agents) {
      warnings.push(`Plan excede max_agents (${usedAgents.size}/${budget.max_agents})`);
    }

    const cycle = detectCycle(tasks);
    if (cycle.length > 0) {
      warnings.push(`Dependencia circular detectada: ${cycle.join(' -> ')}`);
    }

    return { tasks, dependencies, warnings };
  }
}

/** Detección de ciclos por DFS; devuelve el camino circular o [] si es acíclico. */
export function detectCycle(tasks: Array<{ task_id: string; depends_on: string[] }>): string[] {
  const ids = new Set(tasks.map((t) => t.task_id));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const path: string[] = [];

  const visit = (id: string): string[] => {
    if (visiting.has(id)) {
      const idx = path.indexOf(id);
      return [...path.slice(idx), id];
    }
    if (visited.has(id) || !ids.has(id)) return [];
    visiting.add(id);
    path.push(id);
    const task = tasks.find((t) => t.task_id === id);
    for (const dep of task?.depends_on ?? []) {
      const cycle = visit(dep);
      if (cycle.length > 0) return cycle;
    }
    path.pop();
    visiting.delete(id);
    visited.add(id);
    return [];
  };

  for (const task of tasks) {
    const cycle = visit(task.task_id);
    if (cycle.length > 0) return cycle;
  }
  return [];
}

/** Orden topológico: tareas sin dependencias pendientes primero. */
export function topologicalOrder(tasks: MissionTask[]): MissionTask[] {
  const done = new Set<string>();
  const result: MissionTask[] = [];
  const remaining = [...tasks];
  while (remaining.length > 0) {
    const ready = remaining.filter((t) => t.depends_on.every((d) => done.has(d)));
    if (ready.length === 0) break;
    for (const task of ready) {
      result.push(task);
      done.add(task.task_id);
    }
    remaining.splice(0, remaining.length, ...remaining.filter((t) => !done.has(t.task_id)));
  }
  return result;
}

/** Niveles paralelos seguros: mismas dependencias resueltas + locks disjuntos. */
export function parallelBatches(tasks: MissionTask[]): MissionTask[][] {
  const ordered = topologicalOrder(tasks);
  const batches: MissionTask[][] = [];
  const completed = new Set<string>();
  let pending = [...ordered];
  let guard = 0;
  while (pending.length > 0 && guard < tasks.length + 1) {
    guard += 1;
    const ready = pending.filter((t) => t.depends_on.every((d) => completed.has(d)));
    if (ready.length === 0) break;
    const batch: MissionTask[] = [];
    const usedLocks = new Set<string>();
    for (const task of ready) {
      const conflicts = task.resource_locks.some((lock) => usedLocks.has(lock));
      if (conflicts) continue;
      batch.push(task);
      task.resource_locks.forEach((lock) => usedLocks.add(lock));
    }
    if (batch.length === 0) break;
    batches.push(batch);
    for (const task of batch) completed.add(task.task_id);
    pending = pending.filter((t) => !completed.has(t.task_id));
  }
  return batches;
}

export function newMissionId(): string {
  return `MIS-${Date.now()}-${randomUUID().slice(0, 6)}`;
}
