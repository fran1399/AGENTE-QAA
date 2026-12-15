/**
 * M-26 — Adaptador de ejecución del ecosistema.
 *
 * Traduce cada tarea del orquestador autónomo a un handler del agente asignado.
 * No es un segundo runner: las tareas de ejecución delegan en `composeAndRun`
 * (M-22..M-27) y las demás producen artefactos reales en disco a partir de
 * contexto/entradas verificables. Si falta una precondición o un agente no
 * tiene capacidad verificada, la tarea se informa BLOCKED (nunca se simula).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ChangedFile } from '../selection/selection-base.js';
import type { TaskExecutor } from './autonomous-orchestrator.js';
import {
  composeAndRun,
  type ComposeConfig,
  type E2EResult,
  type TestExecutor,
} from './compose.js';
import type {
  Mission,
  MissionTask,
  TaskEvidence,
  TaskExecutionResult,
} from './mission-contracts.js';

export interface AgentTaskHandler {
  agent_id: string;
  execute(task: MissionTask, mission: Mission): Promise<TaskExecutionResult> | TaskExecutionResult;
}

export interface EcosystemExecutorOptions {
  root_dir: string;
  evidence_dir?: string;
  all_test_cases?: string[];
  changed_files?: ChangedFile[];
  /** Ejecutor de pruebas inyectado (determinista local o runner CLI real M-27). */
  test_executor?: TestExecutor;
  /** Permite reemplazar composeAndRun en pruebas de infraestructura claramente identificadas. */
  compose?: (config: ComposeConfig) => Promise<E2EResult>;
}

function evidenceRoot(options: EcosystemExecutorOptions): string {
  return options.evidence_dir ?? join(options.root_dir, 'evidence', 'missions');
}

function writeArtifact(
  options: EcosystemExecutorOptions,
  mission: Mission,
  task: MissionTask,
  name: string,
  data: unknown,
  summary: string,
  type: TaskEvidence['type'] = 'REPORT'
): TaskEvidence {
  const dir = join(evidenceRoot(options), mission.mission_id, task.task_id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data, null, 2), 'utf8');
  return {
    evidence_id: `M26-EV-${mission.mission_id}-${task.task_id}-${name.replace(/\W+/g, '-')}`,
    type,
    path_or_reference: path,
    summary,
    exists_on_disk: existsSync(path),
    produced_by_execution: true,
  };
}

function ok(
  observed: string,
  evidence: TaskEvidence[],
  extra: Partial<TaskExecutionResult> = {}
): TaskExecutionResult {
  return {
    status: 'SUCCESS',
    observed,
    evidence,
    resource_units: 1,
    duration_ms: 1,
    tool_invoked: 'ecosystem-handler',
    tool_succeeded: true,
    result_obtained: true,
    result_validated: false,
    ...extra,
  };
}

function blocked(observed: string, extra: Partial<TaskExecutionResult> = {}): TaskExecutionResult {
  return {
    status: 'BLOCKED',
    observed,
    evidence: [],
    resource_units: 0,
    duration_ms: 1,
    tool_invoked: 'ecosystem-handler',
    tool_succeeded: false,
    result_obtained: false,
    result_validated: false,
    failure_classification: 'BLOCKED',
    ...extra,
  };
}

function contextCases(mission: Mission, options: EcosystemExecutorOptions): string[] {
  const fromOptions = options.all_test_cases ?? [];
  if (fromOptions.length > 0) return [...fromOptions];
  const contextCases = mission.context.all_test_cases;
  return Array.isArray(contextCases) ? contextCases.filter((c): c is string => typeof c === 'string') : [];
}

function existingPath(path: string): boolean {
  return typeof path === 'string' && path.length > 0 && existsSync(path);
}

/** Handlers reales por agente. Cada uno escribe su propia evidencia verificable. */
export function createEcosystemHandlers(options: EcosystemExecutorOptions): Map<string, AgentTaskHandler> {
  const handlers = new Map<string, AgentTaskHandler>();

  handlers.set('qa-lead', {
    agent_id: 'qa-lead',
    execute(task, mission) {
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'coordination.json',
        {
          mission_id: mission.mission_id,
          project_id: mission.project_id,
          objective: mission.objective,
          priority: mission.priority,
          budget: mission.budget,
          tasks: mission.plan.tasks.length,
          assigned_agents: mission.assigned_agents.map((a) => a.agent_id),
          skills: mission.skills.map((s) => s.skill_id),
          decisions: mission.decisions.length,
        },
        'Análisis de objetivo, restricciones, presupuesto y coordinación inicial',
        'CONTEXT'
      );
      return ok(`Objetivo analizado con ${mission.plan.tasks.length} tareas planificadas`, [artifact], {
        tool_invoked: 'mission-context',
      });
    },
  });

  handlers.set('risk-analyst', {
    agent_id: 'risk-analyst',
    execute(task, mission) {
      const factors = Array.isArray(mission.context.risk_factors)
        ? mission.context.risk_factors.filter((f): f is string => typeof f === 'string')
        : [];
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'risk_record.json',
        {
          risk_id: `RISK-${mission.mission_id}-${task.task_id}`,
          mission_id: mission.mission_id,
          project_id: mission.project_id,
          level: mission.priority,
          factors,
          based_on: ['mission_priority', 'declared_risk_factors'],
          confidence: factors.length > 0 ? 'MEDIUM' : 'LOW',
          note: factors.length === 0
            ? 'Sin factores de riesgo declarados; no se inventan riesgos.'
            : 'Riesgos derivados de factores declarados en el contexto.',
        },
        `Evaluación de riesgo ${mission.priority}`,
        'REPORT'
      );
      return ok(`Riesgo evaluado: ${mission.priority} (${factors.length} factores declarados)`, [artifact], {
        tool_invoked: 'risk-context',
      });
    },
  });

  handlers.set('test-designer', {
    agent_id: 'test-designer',
    execute(task, mission) {
      const cases = contextCases(mission, options);
      if (cases.length === 0) {
        return blocked('Sin Test Cases definidos; no se inventan casos de prueba');
      }
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'test_cases.json',
        {
          suite_id: `M26-${mission.mission_id}`,
          mission_id: mission.mission_id,
          test_cases: cases.map((id) => ({
            test_case_id: id,
            objective: `Validar ${id} en el alcance de la misión`,
            source: 'mission_context',
          })),
        },
        `Diseño trazable de ${cases.length} Test Cases existentes`,
        'REPORT'
      );
      return ok(`Diseño generado para ${cases.length} Test Cases declarados`, [artifact], {
        tool_invoked: 'test-design',
      });
    },
  });

  handlers.set('test-data', {
    agent_id: 'test-data',
    execute(task, mission) {
      const requires = mission.context.requires_test_data === true;
      const data = mission.context.test_data;
      const available = Array.isArray(data) ? data.length > 0 : data !== undefined && data !== null;
      if (requires && !available) {
        return blocked('Test Data requerida no disponible; no se inventan valores');
      }
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'test_data_record.json',
        {
          data_id: `TD-${mission.mission_id}-${task.task_id}`,
          mission_id: mission.mission_id,
          project_id: mission.project_id,
          required: requires,
          available,
          status: !requires ? 'NOT_REQUIRED' : available ? 'AVAILABLE' : 'MISSING',
          source: 'mission_context',
        },
        requires ? 'Verificación de Test Data requerida' : 'Misión sin Test Data requerida',
        'REPORT'
      );
      return ok(
        requires ? 'Test Data declarada disponible para la misión' : 'La misión no requiere Test Data',
        [artifact],
        { tool_invoked: 'test-data-check' }
      );
    },
  });

  handlers.set('test-executor', {
    agent_id: 'test-executor',
    async execute(task, mission) {
      const cases = contextCases(mission, options);
      if (cases.length === 0) {
        return blocked('Sin Test Cases para ejecutar; no se simula una ejecución');
      }
      const compose = options.compose ?? composeAndRun;
      const config: ComposeConfig = {
        project_id: mission.project_id,
        root_dir: join(options.root_dir, 'compose', mission.mission_id),
        all_test_cases: cases,
        changed_files: options.changed_files,
        executor: options.test_executor,
      };
      let result: E2EResult;
      try {
        result = await compose(config);
      } catch (error) {
        return {
          status: 'BLOCKED',
          observed: `Error de infraestructura en composición M-27: ${error instanceof Error ? error.message : String(error)}`,
          evidence: [],
          resource_units: 0,
          duration_ms: 0,
          tool_invoked: 'composeAndRun',
          tool_succeeded: false,
          result_obtained: false,
          result_validated: false,
          failure_classification: 'TEST_INFRASTRUCTURE',
        };
      }

      const evidence: TaskEvidence[] = [
        writeArtifact(
          options,
          mission,
          task,
          'execution_summary.json',
          {
            mission_id: mission.mission_id,
            trace_id: result.trace_id,
            executions: result.executions.map((e) => ({
              test_case_id: e.test_case_id,
              status: e.status,
              inconclusive: e.inconclusive ?? false,
              runner_artifacts: e.runner_artifacts ?? null,
            })),
            diagnoses: result.diagnoses,
            trace_chain_complete: result.trace_chain_complete,
            requires_human_approval: result.requires_human_approval,
            final_recommendation: result.final_recommendation,
          },
          'Resumen real de la composición E2E (M-22..M-27)',
          'REPORT'
        ),
      ];

      for (const execution of result.executions) {
        const artifacts = execution.runner_artifacts;
        if (artifacts) {
          for (const path of [
            artifacts.report_json,
            artifacts.report_html,
            artifacts.execution_trace,
            artifacts.summary_json,
            artifacts.preflight_record,
            artifacts.results_raw,
            ...artifacts.evidence_paths,
          ]) {
            if (path && existingPath(path) && !evidence.some((e) => e.path_or_reference === path)) {
              evidence.push({
                evidence_id: `M26-EV-${mission.mission_id}-${task.task_id}-${artifacts.run_id ?? execution.test_case_id}-${evidence.length}`,
                type: path.endsWith('.html') ? 'REPORT' : path.endsWith('.json') ? 'TRACE' : 'SCREENSHOT',
                path_or_reference: path,
                summary: `Artefacto real del runner para ${execution.test_case_id}`,
                exists_on_disk: true,
                produced_by_execution: true,
              });
            }
          }
        }
        for (const item of execution.evidence) {
          const path = join(result.persistence.evidence_dir, `${item.id}.log`);
          if (existingPath(path) && !evidence.some((e) => e.path_or_reference === path)) {
            evidence.push({
              evidence_id: `M26-EV-${mission.mission_id}-${task.task_id}-${item.id}`,
              type: 'LOG',
              path_or_reference: path,
              summary: item.summary,
              exists_on_disk: true,
              produced_by_execution: true,
            });
          }
        }
      }

      if (result.executions.length === 0) {
        return blocked('La composición no produjo ejecuciones verificables', {
          tool_invoked: 'composeAndRun',
          tool_succeeded: true,
        });
      }

      const failing = result.executions.filter((e) => e.status !== 'PASS' && e.status !== 'SKIPPED');
      const statuses = result.executions.map((e) => `${e.test_case_id}:${e.status}`).join(', ');
      const diagnosis = result.diagnoses.find((d) => failing.some((f) => f.test_case_id === d.test_case_id));
      if (failing.length > 0) {
        return {
          status: 'FAIL',
          observed: `Ejecuciones con resultado no PASS: ${statuses}`,
          evidence,
          failure_classification: diagnosis?.classification ?? 'INSUFFICIENT_EVIDENCE',
          resource_units: result.executions.length,
          duration_ms: result.executions.reduce((sum, e) => sum + e.duration_ms, 0),
          tool_invoked: 'composeAndRun',
          tool_succeeded: true,
          result_obtained: true,
          result_validated: false,
          trace_node_ids: result.trace_node_ids,
        };
      }
      return ok(`Ejecuciones verificables: ${statuses}`, evidence, {
        resource_units: result.executions.length,
        duration_ms: result.executions.reduce((sum, e) => sum + e.duration_ms, 0),
        tool_invoked: 'composeAndRun',
        trace_node_ids: result.trace_node_ids,
      });
    },
  });

  handlers.set('bug-analyst', {
    agent_id: 'bug-analyst',
    execute(task, mission) {
      const failed = mission.plan.tasks.filter(
        (t) => t.result && (t.result.status === 'FAIL' || t.result.status === 'BLOCKED')
      );
      const records = failed.map((t) => {
        const evidencePaths = (t.result?.evidence ?? []).map((e) => e.path_or_reference);
        const withDisk = evidencePaths.filter(existingPath);
        const classification = withDisk.length > 0
          ? t.result?.failure_classification ?? 'INSUFFICIENT_EVIDENCE'
          : 'INSUFFICIENT_EVIDENCE';
        return {
          classification_id: `FC-${mission.mission_id}-${t.task_id}`,
          task_id: t.task_id,
          failure_classification: classification,
          evidence: withDisk,
          confirmed_bug: false,
          note: 'FAIL != APP_BUG: el análisis no confirma un bug ni crea incidencias externas.',
        };
      });
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'failure_classification.json',
        {
          mission_id: mission.mission_id,
          analyzed_tasks: failed.map((t) => t.task_id),
          records,
          confirmed_bug: false,
        },
        `Análisis de ${failed.length} tareas con fallo/bloqueo`,
        'REPORT'
      );
      return ok(
        failed.length === 0
          ? 'Sin fallos que analizar; no se crea ningún bug'
          : `${failed.length} fallos analizados sin confirmar APP_BUG automáticamente`,
        [artifact],
        { tool_invoked: 'failure-diagnosis' }
      );
    },
  });

  handlers.set('qa-reviewer', {
    agent_id: 'qa-reviewer',
    execute(task, mission) {
      const missing = mission.evidence.filter((e) => !existingPath(e.path_or_reference));
      const failed = mission.plan.tasks.filter(
        (t) => t.result && (t.result.status === 'FAIL' || t.result.status === 'BLOCKED')
      );
      const verdict = mission.evidence.length === 0 || missing.length > 0
        ? 'INSUFFICIENT_EVIDENCE'
        : failed.length > 0
          ? 'REJECT'
          : 'ACCEPT';
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'reviewer_verdict.json',
        {
          mission_id: mission.mission_id,
          verdict,
          evidence_checked: mission.evidence.length,
          missing_evidence: missing.map((e) => e.path_or_reference),
          failed_tasks: failed.map((t) => t.task_id),
          independent_check: 'existencia de archivos en disco',
        },
        `Veredicto independiente: ${verdict}`,
        'REPORT'
      );
      if (verdict === 'INSUFFICIENT_EVIDENCE') {
        return {
          status: 'INSUFFICIENT_EVIDENCE',
          observed: `Revisión sin evidencia suficiente (${missing.length} referencias inexistentes)`,
          evidence: [artifact],
          failure_classification: 'INSUFFICIENT_EVIDENCE',
          resource_units: 1,
          duration_ms: 1,
          tool_invoked: 'independent-review',
          tool_succeeded: true,
          result_obtained: true,
          result_validated: false,
        };
      }
      return ok(`Revisión independiente completada: ${verdict}`, [artifact], {
        tool_invoked: 'independent-review',
      });
    },
  });

  handlers.set('exploratory-qa', {
    agent_id: 'exploratory-qa',
    execute(task, mission) {
      const findings = Array.isArray(mission.context.exploratory_findings)
        ? mission.context.exploratory_findings
        : [];
      if (findings.length === 0) {
        return {
          status: 'INSUFFICIENT_EVIDENCE',
          observed: 'Sin hallazgos exploratorios declarados; no se inventan observaciones',
          evidence: [],
          failure_classification: 'INSUFFICIENT_EVIDENCE',
          resource_units: 0,
          duration_ms: 1,
          tool_invoked: 'exploratory-context',
          tool_succeeded: false,
          result_obtained: false,
          result_validated: false,
        };
      }
      const artifact = writeArtifact(
        options,
        mission,
        task,
        'exploratory_findings.json',
        { mission_id: mission.mission_id, findings },
        `Registro de ${findings.length} hallazgos exploratorios declarados`,
        'REPORT'
      );
      return ok(`Exploración registrada con ${findings.length} hallazgos declarados`, [artifact], {
        tool_invoked: 'exploratory-context',
      });
    },
  });

  return handlers;
}

/**
 * Ejecutor que delega en el handler del agente asignado y rechaza cualquier
 * tarea sin capacidad verificada o sin handler autorizado.
 */
export class DelegatingTaskExecutor implements TaskExecutor {
  constructor(private readonly handlers: Map<string, AgentTaskHandler>) {}

  async execute(task: MissionTask, mission: Mission): Promise<TaskExecutionResult> {
    const assignment = task.assigned_agent;
    if (!assignment) return blocked('Tarea sin agente asignado');
    if (!assignment.capability_verified) {
      return blocked(`Capacidad no verificada para ${assignment.agent_id}`);
    }
    if (!assignment.capabilities.includes(task.work_type)) {
      return blocked(
        `El agente ${assignment.agent_id} no declara capacidad ${task.work_type}`
      );
    }
    const handler = this.handlers.get(assignment.agent_id);
    if (!handler) {
      return blocked(`Sin handler autorizado para ${assignment.agent_id}; no se simula ejecución`);
    }
    return handler.execute(task, mission);
  }
}

export function createEcosystemTaskExecutor(options: EcosystemExecutorOptions): DelegatingTaskExecutor {
  return new DelegatingTaskExecutor(createEcosystemHandlers(options));
}
