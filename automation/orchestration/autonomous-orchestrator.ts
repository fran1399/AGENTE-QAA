/**
 * M-26 — Orquestador autónomo (capa de control).
 *
 * No crea un segundo runner, ni otra base de conocimiento. Coordina misiones
 * reales usando los servicios existentes:
 *  - M-12/M-19 memoria y conocimiento (inyectados);
 *  - M-18 EVALS (inyectado);
 *  - M-20 automatizaciones, M-21 trazabilidad (inyectados);
 *  - M-22..M-25 vía `orchestrateQA`/`QAComposition` (adaptador real opcional);
 *  - M-27 composición E2E (adaptador real opcional).
 *
 * La autonomía es verificable: cada decisión, transición, aprobación y
 * resultado se registra; se respetan presupuestos y NO EVIDENCE = NO CONFIRMED
 * RESULT. FAIL nunca se confirma como APP_BUG automáticamente.
 */
import { randomUUID } from 'node:crypto';

import {
  AgentEvaluationSystem,
  type AgentEvaluationReport,
} from '../memory/evals.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { PersistentMemoryStore, type MemoryRecord } from '../memory/store.js';
import { TraceStore } from '../traceability/trace-store.js';
import type { TraceNode } from '../traceability/trace-base.js';
import { FailureClassification } from '../memory/memory-base.js';

import { OpenCodeAgentRegistry, type AgentRegistry } from './agent-selector.js';
import { MissionPlanner, newMissionId, parallelBatches } from './mission-planner.js';
import {
  DEFAULT_BUDGET,
  type AgentAssignment,
  type ApprovalAction,
  type ApprovalRequest,
  type DecisionRecord,
  type ExecutionBudget,
  type Mission,
  type MissionEvidence,
  type MissionInput,
  type MissionResult,
  type MissionStatus,
  type MissionTask,
  type TaskExecutionResult,
} from './mission-contracts.js';
import {
  canTransitionTask,
  transitionMission,
  transitionTask,
  validateMissionHistory,
} from './mission-state-machine.js';

/** Adaptador de ejecución real o controlado. Los mocks se identifican en el nombre. */
export interface TaskExecutor {
  execute(task: MissionTask, mission: Mission): Promise<TaskExecutionResult> | TaskExecutionResult;
}

export interface AutonomousOrchestratorOptions {
  repoRoot?: string;
  rootDir: string;
  registry?: AgentRegistry;
  memory?: PersistentMemoryStore;
  knowledge?: ProjectKnowledgeBase;
  evals?: AgentEvaluationSystem;
  trace?: TraceStore;
  executor?: TaskExecutor;
  /** true = no reutilizar un mission_id guardado; por defecto se reanuda. */
  forceNew?: boolean;
  now?: () => string;
}

const SENSITIVE_ACTIONS: ApprovalAction[] = [
  'EXTERNAL_INCIDENT_WRITE',
  'JIRA_XRAY_WRITE',
  'PUBLISH_RESULTS',
  'DELETE_INFORMATION',
  'SENSITIVE_CONFIG',
  'CREDENTIAL_ACCESS',
  'IRREVERSIBLE_EXTERNAL_ACTION',
  'COMMIT_PUSH_TAG_RELEASE',
];

function isSensitive(action: unknown): action is ApprovalAction {
  return typeof action === 'string' && (SENSITIVE_ACTIONS as string[]).includes(action);
}

export class AutonomousMissionOrchestrator {
  readonly memory: PersistentMemoryStore;
  readonly knowledge: ProjectKnowledgeBase;
  readonly evals: AgentEvaluationSystem;
  readonly trace: TraceStore;
  readonly registry: AgentRegistry;
  private readonly planner: MissionPlanner;
  private readonly executor?: TaskExecutor;
  private readonly rootDir: string;
  private readonly now: () => string;

  constructor(private readonly options: AutonomousOrchestratorOptions) {
    this.rootDir = options.rootDir;
    this.memory = options.memory ?? new PersistentMemoryStore(`${root(options.rootDir)}/memory`);
    this.knowledge = options.knowledge ?? new ProjectKnowledgeBase(this.memory);
    this.evals = options.evals ?? new AgentEvaluationSystem();
    this.trace = options.trace ?? new TraceStore(`${root(options.rootDir)}/traceability`);
    this.registry = options.registry ?? new OpenCodeAgentRegistry(options.repoRoot ?? process.cwd());
    this.planner = new MissionPlanner(this.registry);
    this.executor = options.executor;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** Crea o recupera una misión. Nunca duplica un mission_id ya persistido. */
  createMission(input: MissionInput): Mission {
    if (!this.options.forceNew && input.context?.mission_id && typeof input.context.mission_id === 'string') {
      const resumed = this.recoverMission(input.context.mission_id);
      if (resumed) return resumed;
    }
    const id = newMissionId();
    const budget: ExecutionBudget = { ...DEFAULT_BUDGET, ...(input.budget ?? {}) };
    const createdAt = this.now();
    const historical = this.historicalContext(input.project_id);
    const plannerInput: MissionInput = {
      ...input,
      context: {
        ...(input.context ?? {}),
        reliability: { ...historical.reliability, ...(input.context?.reliability ?? {}) },
      },
    };
    const plan = this.planner.plan(plannerInput, budget, id);
    const mission: Mission = {
      mission_id: id,
      project_id: input.project_id,
      objective: input.objective,
      context: {
        ...(input.context ?? {}),
        historical_context: historical,
      },
      status: 'PENDING',
      priority: input.priority ?? 'MEDIUM',
      budget,
      plan: { tasks: plan.tasks, dependencies: plan.dependencies, created_at: createdAt },
      assigned_agents: dedupeAgents(plan.tasks),
      skills: dedupeSkills(plan.tasks),
      decisions: [{
        decision_id: `DEC-${id}-PLAN`,
        mission_id: id,
        kind: 'PLAN',
        reason: `Plan generado con ${plan.tasks.length} tareas${plan.warnings.length ? `; advertencias: ${plan.warnings.join('; ')}` : ''}`,
        context: {
          objective: input.objective,
          warnings: plan.warnings,
          historical_context: historical,
        },
        decided_by: 'qa-lead',
        created_at: createdAt,
      }],
      approvals: [],
      results: {},
      evidence: [],
      state_history: [],
      trace_node_ids: [],
      resource_units_used: 0,
      created_at: createdAt,
      updated_at: createdAt,
    };
    this.persist(mission);
    return mission;
  }

  /**
   * Consulta memoria/conocimiento existentes (M-12/M-19) para mejorar la
   * planificación. La información histórica se marca como NO validada y sólo se
   * usa como señal de selección; nunca reemplaza evidencia de la misión actual.
   */
  private historicalContext(projectId: string): {
    provenance: 'HISTORICAL_UNVALIDATED';
    source: string;
    observations: number;
    reliability: Record<string, number>;
    knowledge_entries: number;
    missing_information: string[];
    used_for: string[];
  } {
    const outcomes = this.memory.recall(projectId, {
      type: 'RESULT',
      tags: ['m26-agent-outcome'],
      limit: 200,
    });
    const tally = new Map<string, { success: number; total: number }>();
    for (const record of outcomes) {
      const content = record.content as { agent_id?: unknown; success?: unknown };
      if (typeof content.agent_id !== 'string' || typeof content.success !== 'boolean') continue;
      const current = tally.get(content.agent_id) ?? { success: 0, total: 0 };
      current.total += 1;
      if (content.success) current.success += 1;
      tally.set(content.agent_id, current);
    }
    const reliability: Record<string, number> = {};
    for (const [agentId, data] of tally) {
      // Menos de 2 observaciones no es evidencia suficiente para ajustar el score.
      if (data.total >= 2) reliability[agentId] = Number((data.success / data.total).toFixed(3));
    }
    const knowledge = this.knowledge.recall(projectId);
    return {
      provenance: 'HISTORICAL_UNVALIDATED',
      source: 'M-12 memory + M-19 knowledge',
      observations: outcomes.length,
      reliability,
      knowledge_entries: knowledge.entries.length,
      missing_information: knowledge.missing_information,
      used_for: Object.keys(reliability).length > 0 ? ['agent_selection'] : [],
    };
  }

  /** Recupera misión persistida; busca dentro de cada proyecto (aislamiento M-10).
   * Devuelve la versión con updated_at más reciente, evitando devolver una copia
   * antigua cuando createMission y runMission persisten en el mismo milisegundo. */
  recoverMission(missionId: string): Mission | null {
    let best: Mission | null = null;
    for (const project of this.memory.listProjects()) {
      const records = this.memory.recall(project, {
        type: 'CONTEXT',
        tags: [`mission:${missionId}`],
      });
      for (const record of records) {
        const snapshot = record.content.mission as Mission | undefined;
        if (!snapshot || snapshot.mission_id !== missionId) continue;
        if (snapshot.project_id !== record.project_id) continue;
        if (!best || snapshot.updated_at > best.updated_at) {
          best = snapshot;
        }
      }
    }
    return best;
  }

  /** Ejecuta una misión completa, respetando presupuestos y aprobaciones. */
  async runMission(missionOrId: Mission | string): Promise<MissionResult> {
    const mission = typeof missionOrId === 'string' ? this.recoverMission(missionOrId) : missionOrId;
    if (!mission) throw new Error(`Misión no encontrada: ${missionOrId}`);
    if (!this.executor && mission.plan.tasks.some((t) => t.work_type === 'EXECUTION')) {
      throw new Error('Se requiere TaskExecutor para ejecutar tareas de ejecución');
    }

    if (mission.status === 'REQUIRES_APPROVAL') {
      this.persist(mission);
      return this.consolidate(mission, 'Misión detenida: aprobación humana pendiente');
    }
    if (mission.status === 'COMPLETED' || mission.status === 'CANCELLED' || mission.status === 'REVIEWING') {
      return this.consolidate(mission, `Misión ya finalizada en estado ${mission.status}`);
    }

    if (mission.status === 'PENDING' || mission.status === 'PLANNING') {
      if (mission.status === 'PENDING') {
        this.changeMissionState(mission, 'PLANNING', 'Validando plan, dependencias y presupuesto');
      }
      const validation = this.validatePlan(mission);
      if (!validation.valid) {
        this.changeMissionState(mission, 'BLOCKED', validation.reason);
        this.persist(mission);
        return this.consolidate(mission, validation.reason);
      }
      this.changeMissionState(mission, 'READY', 'Plan válido; dependencias y presupuesto verificados');
    } else if (mission.status === 'BLOCKED' || mission.status === 'FAILED') {
      const validation = this.validatePlan(mission);
      if (!validation.valid) {
        this.persist(mission);
        return this.consolidate(mission, validation.reason);
      }
      this.changeMissionState(mission, 'READY', 'Reanudación solicitada tras estado ' + mission.status);
    }

    // Recuperación de tareas interrumpidas: RUNNING sin proceso vivo vuelve a READY.
    for (const task of mission.plan.tasks) {
      if (task.status === 'RUNNING') {
        transitionTask(task, 'READY', 'Recuperada de interrupción; se reanuda sin duplicar evidencia');
      }
    }

    if (mission.status === 'READY') {
      this.changeMissionState(mission, 'RUNNING', 'Inicio de ejecución supervisada');
    }

    const started = Date.now();
    const batches = parallelBatches(mission.plan.tasks);
    for (const batch of batches) {
      if (Date.now() - started > mission.budget.max_duration_ms) {
        this.recordDecision(mission, undefined, 'BLOCK', 'Tiempo máximo de misión agotado', { elapsed_ms: Date.now() - started });
        this.changeMissionState(mission, 'BLOCKED', 'max_duration_ms agotado');
        break;
      }
      // Paralelismo seguro: tasks con locks disjuntos. Se ejecutan en paralelo real.
      await Promise.all(batch.map((task) => this.runTask(mission, task)));
      if (missionStatusIs(mission, 'REQUIRES_APPROVAL') || missionStatusIs(mission, 'BLOCKED')) break;
    }

    if (mission.status === 'RUNNING') this.changeMissionState(mission, 'REVIEWING', 'Supervisión y revisión final');
    if (missionStatusIs(mission, 'REVIEWING')) {
      const requiresApproval = mission.plan.tasks.some((t) => t.status === 'REQUIRES_APPROVAL');
      const hasBlockedTask = mission.plan.tasks.some((t) => t.status === 'BLOCKED');
      const hasFailedTask = mission.plan.tasks.some(
        (t) => t.status === 'FAILED' || t.result?.status === 'FAIL'
      );
      if (requiresApproval) {
        this.changeMissionState(mission, 'REQUIRES_APPROVAL', 'Existen tareas pendientes de aprobación humana');
      } else if (hasBlockedTask) {
        this.changeMissionState(mission, 'BLOCKED', 'Existen tareas bloqueadas sin resolver');
      } else if (hasFailedTask) {
        this.changeMissionState(mission, 'FAILED', 'Existen tareas FAIL sin resolver');
      } else {
        this.changeMissionState(mission, 'COMPLETED', 'Misión consolidada con evidencia verificable');
      }
    }

    const result = this.consolidate(mission, conclusionFor(mission));
    this.persist(mission);
    return result;
  }

  private validatePlan(mission: Mission): { valid: boolean; reason: string } {
    const { tasks } = mission.plan;
    if (tasks.length === 0) return { valid: false, reason: 'Plan sin tareas' };
    if (tasks.length > mission.budget.max_tasks) {
      return { valid: false, reason: `max_tasks excedido (${tasks.length}/${mission.budget.max_tasks})` };
    }
    const ids = new Set(tasks.map((t) => t.task_id));
    if (ids.size !== tasks.length) return { valid: false, reason: 'task_id duplicado' };
    for (const task of tasks) {
      if (task.depends_on.some((dep) => !ids.has(dep))) {
        return { valid: false, reason: `Dependencia inexistente en ${task.task_id}` };
      }
    }
    const cycle = findCycle(tasks);
    if (cycle.length > 0) return { valid: false, reason: `Dependencia circular: ${cycle.join(' -> ')}` };
    if (dedupeAgents(tasks).length > mission.budget.max_agents) {
      return { valid: false, reason: `max_agents excedido (${dedupeAgents(tasks).length}/${mission.budget.max_agents})` };
    }
    return { valid: true, reason: 'Plan válido' };
  }

  private async runTask(mission: Mission, task: MissionTask): Promise<void> {
    if (task.status !== 'PENDING' && task.status !== 'READY') return;
    if (!task.depends_on.every((d) => this.dependencySatisfied(mission, task, d))) {
      transitionTask(task, 'BLOCKED', 'Dependencias no satisfechas');
      return;
    }
    if (!task.assigned_agent?.capability_verified) {
      transitionTask(task, 'BLOCKED', 'Sin agente autorizado/capacidad verificable');
      this.recordDecision(mission, task, 'BLOCK', 'Agente no autorizado', { work_type: task.work_type });
      return;
    }

    // La tarea queda READY antes de evaluar una acción sensible: la máquina de
    // estados sólo permite REQUIRES_APPROVAL desde READY/RUNNING.
    transitionTask(task, 'READY', 'Dependencias y permisos verificados');

    const sensitive = task.inputs.sensitive_action;
    if (isSensitive(sensitive)) {
      const approved = mission.approvals.find(
        (a) => a.task_id === task.task_id && a.action === sensitive && a.status === 'APPROVED'
      );
      if (!approved) {
        const approval = this.requestApproval(mission, task, sensitive);
        if (!approval.approved) {
          transitionTask(task, 'REQUIRES_APPROVAL', `Acción sensible requiere aprobación: ${sensitive}`);
          if (missionStatusIs(mission, 'RUNNING')) {
            this.changeMissionState(mission, 'REQUIRES_APPROVAL', `Aprobación pendiente para ${sensitive}`);
          }
          this.persist(mission);
          return;
        }
      }
    }

    if (taskStatusIs(task, 'REQUIRES_APPROVAL')) {
      transitionTask(task, 'READY', 'Aprobación concedida para la acción sensible');
    }
    while (task.attempts < task.max_attempts) {
      task.attempts += 1;
      transitionTask(task, 'RUNNING', `Intento ${task.attempts}/${task.max_attempts}`);
      let out: TaskExecutionResult;
      const attemptStarted = Date.now();
      try {
        out = await Promise.resolve(this.executor!.execute(task, mission));
      } catch (error) {
        out = {
          status: 'BLOCKED',
          observed: `Error de infraestructura: ${error instanceof Error ? error.message : String(error)}`,
          evidence: [],
          failure_classification: 'TEST_INFRASTRUCTURE',
          resource_units: 0,
          duration_ms: 0,
        };
      }
      const elapsed = Date.now() - attemptStarted;
      if (out.duration_ms <= 0) out.duration_ms = elapsed;
      if (elapsed > task.execution_limit_ms) {
        out = {
          ...out,
          status: 'FAIL',
          failure_classification: 'TEST_INFRASTRUCTURE',
          observed: `Timeout de tarea: ${elapsed}ms > ${task.execution_limit_ms}ms. ${out.observed}`,
        };
        this.recordDecision(mission, task, 'SUPERVISE', 'Timeout de tarea detectado', {
          elapsed_ms: elapsed,
          limit_ms: task.execution_limit_ms,
        });
      }
      task.result = out;
      mission.results[task.task_id] = out;
      mission.resource_units_used += Math.max(0, out.resource_units);
      this.linkEvidence(mission, task, out);

      if (
        mission.budget.max_resource_units > 0
        && mission.resource_units_used > mission.budget.max_resource_units
      ) {
        this.recordDecision(mission, task, 'BLOCK', 'Presupuesto de recursos agotado', {
          used: mission.resource_units_used,
          max: mission.budget.max_resource_units,
        });
        transitionTask(task, 'BLOCKED', 'max_resource_units agotado');
        this.changeMissionState(mission, 'BLOCKED', 'Presupuesto de recursos agotado');
        return;
      }

      const success = out.status === 'SUCCESS' && out.result_validated === true && out.evidence.some((e) => e.exists_on_disk);
      if (success) {
        transitionTask(task, 'COMPLETED', 'Resultado validado con evidencia');
        this.evaluateTask(mission, task, out);
        return;
      }

      this.recordDecision(mission, task, 'SUPERVISE', `Resultado no válido: ${out.status} (${out.observed})`, {
        status: out.status,
        classification: out.failure_classification ?? null,
        attempts: task.attempts,
      });

      const retryable = out.failure_classification === 'TEST_INFRASTRUCTURE'
        || out.failure_classification === 'INSUFFICIENT_EVIDENCE';
      if (retryable && task.attempts < task.max_attempts) {
        this.recordDecision(mission, task, 'RETRY', 'Reintento acotado por fallo de infraestructura/evidencia', {
          attempts: task.attempts,
          max_attempts: task.max_attempts,
        });
        transitionTask(task, 'READY', 'Reintento controlado');
        continue;
      }
      if (retryable && task.attempts >= task.max_attempts) {
        this.recordDecision(mission, task, 'REPLAN', 'Reintentos agotados; se requiere replanificación/delegación', {
          attempts: task.attempts,
        });
        const delegated = this.replanWithDelegation(mission, task);
        if (delegated) continue;
      }
      transitionTask(task, out.status === 'BLOCKED' ? 'BLOCKED' : 'FAILED', out.observed);
      if (out.status === 'BLOCKED') this.changeMissionState(mission, 'BLOCKED', `Tarea ${task.task_id} bloqueada`);
      return;
    }
  }

  /**
   * Política de dependencias:
   * - Tareas de ejecución/diseño requieren que la dependencia haya COMPLETADO con éxito.
   * - Diagnóstico, revisión y consolidación pueden operar sobre FAIL/BLOCKED para
   *   analizarlos (un FAIL no se convierte en APP_BUG por sí solo).
   */
  private dependencySatisfied(mission: Mission, task: MissionTask, dependencyId: string): boolean {
    const dep = mission.plan.tasks.find((t) => t.task_id === dependencyId);
    if (!dep || !dep.result) return false;
    const analysisWork: MissionTask['work_type'][] = ['DIAGNOSIS', 'REVIEW', 'COORDINATION'];
    if (analysisWork.includes(task.work_type)) {
      return dep.status === 'COMPLETED' || dep.status === 'FAILED' || dep.status === 'BLOCKED';
    }
    return dep.status === 'COMPLETED';
  }

  private replanWithDelegation(mission: Mission, task: MissionTask): boolean {
    if (task.delegation_depth >= mission.budget.max_delegation_depth) return false;
    const current = task.assigned_agent?.agent_id ?? '';
    const candidates = this.registry.list().filter(
      (a) => a.agent_id !== current && a.work_types.includes(task.work_type)
    );
    const next = candidates[0];
    if (!next) return false;
    const assignment: AgentAssignment = {
      agent_id: next.agent_id,
      work_type: task.work_type,
      reason: `Replanificación: delegación controlada tras reintentos agotados (desde ${current})`,
      skills: task.assigned_agent?.skills ?? [],
      allowed_tools: next.allowed_tools,
      delegated_by: current || 'qa-lead',
      delegation_depth: task.delegation_depth + 1,
      capabilities: next.work_types,
      capability_verified: true,
    };
    task.assigned_agent = assignment;
    task.delegation_depth = assignment.delegation_depth;
    task.attempts = Math.max(0, task.max_attempts - 1);
    this.recordDecision(mission, task, 'DELEGATE', assignment.reason, {
      from: current,
      to: next.agent_id,
      depth: assignment.delegation_depth,
    });
    transitionTask(task, 'READY', 'Replanificado con nuevo agente autorizado');
    return true;
  }

  /** Aprueba una acción puntual; la aprobación no autoriza otras acciones. */
  approveAction(
    missionId: string,
    approvalId: string,
    approver: string,
    approved: boolean,
    reason: string
  ): ApprovalRequest | null {
    const mission = this.recoverMission(missionId);
    if (!mission) return null;
    const approval = mission.approvals.find((a) => a.approval_id === approvalId);
    if (!approval || approval.status !== 'PENDING') return null;
    approval.approved = approved;
    approval.approver = approver;
    approval.status = approved ? 'APPROVED' : 'REJECTED';
    approval.resolved_at = this.now();
    approval.resolution_reason = reason;
    this.recordDecision(mission, undefined, 'APPROVAL', `${approval.action} ${approval.status} por ${approver}`, {
      approval_id: approvalId,
      scope: approval.scope,
    });
    if (approved && mission.status === 'REQUIRES_APPROVAL') {
      const task = mission.plan.tasks.find((t) => t.task_id === approval.task_id);
      if (task && task.status === 'REQUIRES_APPROVAL') {
        transitionTask(task, 'READY', 'Aprobación humana concedida; tarea habilitada para reanudar');
      }
      // La misión sigue detenida si otra tarea conserva una aprobación pendiente.
      const otherPending = mission.plan.tasks.some(
        (t) =>
          t.task_id !== approval.task_id
          && t.status === 'REQUIRES_APPROVAL'
          && mission.approvals.some((a) => a.task_id === t.task_id && a.status === 'PENDING')
      );
      if (!otherPending) {
        this.changeMissionState(mission, 'READY', `Aprobación concedida para ${approval.action}`);
      }
    } else if (!approved && mission.status === 'REQUIRES_APPROVAL') {
      this.changeMissionState(mission, 'BLOCKED', `Aprobación rechazada para ${approval.action}`);
      const task = mission.plan.tasks.find((t) => t.task_id === approval.task_id);
      if (task && canTransitionTask(task.status, 'BLOCKED')) {
        transitionTask(task, 'BLOCKED', 'Aprobación humana rechazada');
      }
    }
    this.persist(mission);
    return approval;
  }

  /** Cancelación controlada: no ejecuta tareas pendientes y conserva historial. */
  cancelMission(missionId: string, reason: string): MissionResult | null {
    const mission = this.recoverMission(missionId);
    if (!mission) return null;
    for (const task of mission.plan.tasks) {
      if (task.status === 'PENDING' || task.status === 'READY') {
        transitionTask(task, 'CANCELLED', 'Misión cancelada');
      }
    }
    this.changeMissionState(mission, 'CANCELLED', reason);
    const result = this.consolidate(mission, `Cancelada: ${reason}`);
    this.persist(mission);
    return result;
  }

  private requestApproval(mission: Mission, task: MissionTask, action: ApprovalAction): ApprovalRequest {
    const existing = mission.approvals.find((a) => a.task_id === task.task_id && a.action === action && a.status === 'PENDING');
    if (existing) return existing;
    const approval: ApprovalRequest = {
      approval_id: `APR-${mission.mission_id}-${task.task_id}-${randomUUID().slice(0, 6)}`,
      mission_id: mission.mission_id,
      task_id: task.task_id,
      action,
      reason: `La tarea ${task.objective} requiere aprobación humana explícita antes de ejecutar ${action}`,
      requested_by: task.assigned_agent?.agent_id ?? 'qa-lead',
      project_id: mission.project_id,
      scope: `${mission.mission_id}/${task.task_id}/${action}`,
      risk: mission.priority,
      approver: null,
      approved: false,
      status: 'PENDING',
      created_at: this.now(),
    };
    mission.approvals.push(approval);
    this.recordDecision(mission, task, 'APPROVAL', approval.reason, { action, scope: approval.scope });
    return approval;
  }

  private linkEvidence(mission: Mission, task: MissionTask, out: TaskExecutionResult): void {
    for (const ev of out.evidence) {
      const evidence: MissionEvidence = {
        evidence_id: ev.evidence_id,
        type: ev.type,
        path_or_reference: ev.path_or_reference,
        summary: ev.summary,
        linked_task_ids: [task.task_id],
        linked_trace_node_ids: out.trace_node_ids ?? [],
        confirmed: ev.exists_on_disk && ev.produced_by_execution,
      };
      if (!mission.evidence.some((e) => e.evidence_id === evidence.evidence_id)) {
        mission.evidence.push(evidence);
      }
    }
    if (!this.trace || out.evidence.length === 0) return;

    const reqId = `M26-REQ-${mission.mission_id}`;
    const storyId = `M26-STORY-${mission.mission_id}`;
    const acId = `M26-AC-${mission.mission_id}-${task.task_id}`;
    const tcId = `M26-TC-${mission.mission_id}-${task.task_id}`;
    const execId = `M26-EXEC-${mission.mission_id}-${task.task_id}-${task.attempts}`;
    const resultId = `M26-RES-${mission.mission_id}-${task.task_id}-${task.attempts}`;
    const assignment = task.assigned_agent;

    const ensureNode = (
      nodeId: string,
      type: 'REQUIREMENT' | 'STORY' | 'ACCEPTANCE_CRITERION' | 'TEST_CASE' | 'EXECUTION' | 'EVIDENCE' | 'RESULT' | 'INCIDENT',
      label: string,
      metadata: Record<string, unknown>
    ) => {
      if (!this.trace.getNode(nodeId)) {
        this.trace.addNode({
          node_id: nodeId,
          type,
          project_id: mission.project_id,
          label,
          metadata,
          created_at: this.now(),
        });
      }
      if (!mission.trace_node_ids.includes(nodeId)) mission.trace_node_ids.push(nodeId);
    };

    ensureNode(reqId, 'REQUIREMENT', `Misión ${mission.objective}`, {
      mission_id: mission.mission_id,
      objective: mission.objective,
      priority: mission.priority,
    });
    ensureNode(storyId, 'STORY', `Misión ${mission.mission_id} (${mission.project_id})`, {
      mission_id: mission.mission_id,
      project_id: mission.project_id,
      objective: mission.objective,
      priority: mission.priority,
    });
    ensureNode(acId, 'ACCEPTANCE_CRITERION', task.acceptance_criteria.join('; '), {
      mission_id: mission.mission_id,
      task_id: task.task_id,
      criteria: task.acceptance_criteria,
      required_evidence: task.required_evidence,
    });
    ensureNode(tcId, 'TEST_CASE', task.objective, {
      mission_id: mission.mission_id,
      task_id: task.task_id,
      work_type: task.work_type,
      // M-21 no define nodos AGENT/SKILL: la asignación se conserva en metadata.
      agent_id: assignment?.agent_id ?? null,
      skill_ids: assignment?.skills.map((s) => s.skill_id) ?? [],
      delegated_by: assignment?.delegated_by ?? null,
      delegation_depth: assignment?.delegation_depth ?? 0,
      acceptance_criteria: task.acceptance_criteria,
      required_evidence: task.required_evidence,
    });
    this.trace.link(reqId, storyId, 'refined_by');
    this.trace.link(storyId, acId, 'has_criterion');
    this.trace.link(acId, tcId, 'verified_by');
    this.trace.link(reqId, tcId, 'decomposes_to');

    ensureNode(execId, 'EXECUTION', `Ejecución ${task.task_id} intento ${task.attempts}`, {
      mission_id: mission.mission_id,
      task_id: task.task_id,
      attempt: task.attempts,
      status: out.status,
      agent_id: assignment?.agent_id ?? null,
      skill_ids: assignment?.skills.map((s) => s.skill_id) ?? [],
      tool_invoked: out.tool_invoked ?? null,
      tool_succeeded: out.tool_succeeded ?? null,
      result_obtained: out.result_obtained ?? null,
    });
    this.trace.link(tcId, execId, 'executed_as');

    const evidenceIds: string[] = [];
    out.evidence.forEach((ev, index) => {
      const evId = `M26-EV-${mission.mission_id}-${task.task_id}-${task.attempts}-${index}`;
      ensureNode(evId, 'EVIDENCE', ev.summary, {
        path: ev.path_or_reference,
        exists: ev.exists_on_disk,
        produced_by_execution: ev.produced_by_execution,
        type: ev.type,
      });
      this.trace.link(execId, evId, 'produced');
      evidenceIds.push(evId);
    });

    ensureNode(resultId, 'RESULT', `Resultado ${task.task_id} intento ${task.attempts}`, {
      mission_id: mission.mission_id,
      task_id: task.task_id,
      attempt: task.attempts,
      status: out.status,
      agent_id: assignment?.agent_id ?? null,
    });
    this.trace.link(execId, resultId, 'yields');
    for (const evId of evidenceIds) {
      this.trace.link(evId, resultId, 'supports');
    }

    const confirmation = this.trace.confirmResult(resultId, evidenceIds);
    // El runner puede vincular evidencia, pero si el archivo no existe en disco
    // no se confirma el resultado (NO EVIDENCE = NO CONFIRMED RESULT).
    out.result_validated = confirmation.confirmed && out.evidence.every((e) => e.exists_on_disk);
  }

  private evaluateTask(mission: Mission, task: MissionTask, out: TaskExecutionResult): void {
    if (!task.assigned_agent) return;
    const classification = out.failure_classification as FailureClassification | undefined;
    this.evals.evaluateAgentAfterExecution(
      task.assigned_agent.agent_id,
      task.task_id,
      out.status === 'SUCCESS',
      classification,
      {
        project_id: mission.project_id,
        session_id: mission.mission_id,
        user_id: 'autonomous-orchestrator',
        timestamp: this.now(),
        global_context: { work_type: task.work_type },
      }
    );
    // Historial observable por agente (M-12) para futuras selecciones.
    this.memory.record({
      project_id: mission.project_id,
      session_id: mission.mission_id,
      type: 'RESULT',
      content: {
        agent_id: task.assigned_agent.agent_id,
        task_id: task.task_id,
        work_type: task.work_type,
        success: out.status === 'SUCCESS',
        classification: classification ?? null,
        mission_id: mission.mission_id,
      },
      evidence_ids: out.evidence.map((e) => e.evidence_id),
      source: 'm26-agent-outcome',
      tags: ['m26-agent-outcome', `agent:${task.assigned_agent.agent_id}`],
    });
  }

  private changeMissionState(mission: Mission, to: MissionStatus, reason: string): void {
    const result = transitionMission(mission, to, reason, 'qa-lead');
    if (!result.valid) {
      this.recordDecision(mission, undefined, 'BLOCK', result.reason, { to, from: mission.status });
    }
  }

  private recordDecision(
    mission: Mission,
    task: MissionTask | undefined,
    kind: DecisionRecord['kind'],
    reason: string,
    context: Record<string, unknown>
  ): void {
    mission.decisions.push({
      decision_id: `DEC-${mission.mission_id}-${mission.decisions.length + 1}`,
      mission_id: mission.mission_id,
      task_id: task?.task_id,
      kind,
      reason,
      context,
      decided_by: 'qa-lead',
      created_at: this.now(),
    });
  }

  private consolidate(mission: Mission, conclusion: string): MissionResult {
    const reports: AgentEvaluationReport[] = this.evals.getReports();
    const metrics = [...this.evals.getAllAgentMetrics().values()];
    const history = validateMissionHistory(mission);
    const confirmedEvidence = mission.evidence.filter((e) => e.confirmed);
    const confidence: MissionResult['confidence'] = confirmedEvidence.length > 0 && history.valid
      ? 'HIGH'
      : confirmedEvidence.length > 0 ? 'MEDIUM' : 'LOW';

    this.recordDecision(mission, undefined, 'CONSOLIDATE', `Conclusión: ${conclusion}`, {
      completed: mission.plan.tasks.filter((t) => t.status === 'COMPLETED').length,
      evidence: confirmedEvidence.length,
    });

    return {
      mission_id: mission.mission_id,
      project_id: mission.project_id,
      objective: mission.objective,
      status: mission.status,
      conclusion,
      confidence,
      completed_tasks: mission.plan.tasks.filter((t) => t.status === 'COMPLETED').map((t) => t.task_id),
      failed_tasks: mission.plan.tasks.filter((t) => t.status === 'FAILED').map((t) => t.task_id),
      blocked_tasks: mission.plan.tasks.filter((t) => t.status === 'BLOCKED').map((t) => t.task_id),
      requires_approval: mission.plan.tasks
        .filter((t) => t.status === 'REQUIRES_APPROVAL')
        .map((t) => t.task_id),
      evidence: mission.evidence,
      decisions: mission.decisions,
      trace_node_ids: mission.trace_node_ids,
      eval_summary: {
        evaluated_agents: new Set([
          ...reports.map((r) => r.agent_id),
          ...metrics.map((m) => m.agent_id),
        ]).size,
        observations:
          reports.reduce((sum, r) => sum + r.metrics.observations, 0)
          + metrics.reduce((sum, m) => sum + m.evaluation_count, 0),
        reports: [
          ...reports.map((r) => ({
            agent_id: r.agent_id,
            scenario_id: r.scenario_id,
            confidence: r.confidence,
          })),
          ...metrics
            .filter((m) => !reports.some((r) => r.agent_id === m.agent_id))
            .map((m) => ({
              agent_id: m.agent_id,
              scenario_id: `MISSION-${mission.mission_id}`,
              confidence: m.evaluation_count >= 10 ? 'HIGH' : m.evaluation_count >= 5 ? 'MEDIUM' : 'LOW',
              reliability_score: m.reliability_score,
            })),
        ],
      },
      started_at: mission.started_at ?? mission.created_at,
      finished_at: mission.finished_at ?? this.now(),
    };
  }

  private persist(mission: Mission): void {
    this.memory.record({
      project_id: mission.project_id,
      session_id: mission.mission_id,
      type: 'CONTEXT',
      content: { mission: mission as unknown as Record<string, unknown>, mission_id: mission.mission_id },
      evidence_ids: mission.evidence.map((e) => e.evidence_id),
      source: 'autonomous-orchestrator',
      tags: [`mission:${mission.mission_id}`, 'm26-mission'],
    });
    const learning: MemoryRecord = this.memory.record({
      project_id: mission.project_id,
      session_id: mission.mission_id,
      type: 'DECISION',
      content: {
        mission_id: mission.mission_id,
        objective: mission.objective,
        status: mission.status,
        decision_count: mission.decisions.length,
        completed_tasks: mission.plan.tasks.filter((t) => t.status === 'COMPLETED').length,
      },
      evidence_ids: mission.evidence.map((e) => e.evidence_id),
      source: 'autonomous-orchestrator',
      tags: ['mission', mission.status.toLowerCase()],
    });
    void learning;
  }
}

function root(dir: string): string {
  return dir.replace(/[\\/]+$/, '');
}

function missionStatusIs(mission: Mission, status: MissionStatus): boolean {
  return mission.status === status;
}

function conclusionFor(mission: Mission): string {
  switch (mission.status) {
    case 'COMPLETED':
      return 'Misión consolidada con evidencia verificable y decisiones justificadas';
    case 'FAILED':
      return 'Misión finalizada con tareas fallidas; la clasificación requiere revisión (FAIL != APP_BUG)';
    case 'BLOCKED':
      return 'Misión bloqueada por condiciones no satisfechas; no se declara resultado confirmado';
    case 'REQUIRES_APPROVAL':
      return 'Misión detenida: aprobación humana pendiente';
    case 'CANCELLED':
      return 'Misión cancelada de forma controlada';
    default:
      return `Misión finalizada en estado ${mission.status}`;
  }
}

function taskStatusIs(task: MissionTask, status: MissionTask['status']): boolean {
  return task.status === status;
}

function dedupeAgents(tasks: MissionTask[]): AgentAssignment[] {
  const map = new Map<string, AgentAssignment>();
  for (const task of tasks) {
    if (task.assigned_agent) map.set(task.assigned_agent.agent_id, task.assigned_agent);
  }
  return [...map.values()];
}

function dedupeSkills(tasks: MissionTask[]): Array<{ skill_id: string; reason: string; source: 'OPENCODE' | 'RUNTIME' }> {
  const map = new Map<string, { skill_id: string; reason: string; source: 'OPENCODE' | 'RUNTIME' }>();
  for (const task of tasks) {
    for (const skill of task.assigned_agent?.skills ?? []) {
      if (!map.has(skill.skill_id)) map.set(skill.skill_id, skill);
    }
  }
  return [...map.values()];
}

function findCycle(tasks: MissionTask[]): string[] {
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
      const c = visit(dep);
      if (c.length > 0) return c;
    }
    path.pop();
    visiting.delete(id);
    visited.add(id);
    return [];
  };
  for (const t of tasks) {
    const c = visit(t.task_id);
    if (c.length > 0) return c;
  }
  return [];
}

export function taskResult(
  status: TaskExecutionResult['status'],
  observed: string,
  evidence: TaskExecutionResult['evidence'] = [],
  extra: Partial<TaskExecutionResult> = {}
): TaskExecutionResult {
  return {
    status,
    observed,
    evidence,
    resource_units: extra.resource_units ?? 0,
    duration_ms: extra.duration_ms ?? 0,
    result_obtained: extra.result_obtained ?? status !== 'BLOCKED',
    result_validated: extra.result_validated ?? false,
    tool_invoked: extra.tool_invoked,
    tool_succeeded: extra.tool_succeeded,
    failure_classification: extra.failure_classification,
    trace_node_ids: extra.trace_node_ids,
  };
}
