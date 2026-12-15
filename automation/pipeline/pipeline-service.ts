/**
 * M-30 - Servicio de integracion CI/CD.
 *
 * Flujo: EVENT -> validacion de origen -> proyecto -> politica -> mision M-26
 * -> ejecucion M-27/M-03 -> quality gate -> resultado/artefactos -> aprobacion
 * (si corresponde). No publica en servicios externos y no crea un segundo
 * runner/orquestador.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import {
  composeAndRun,
  createRunnerCliExecutor,
  type ComposeConfig,
  type E2EResult,
  type TestExecutor,
  type TestExecutionOutcome,
  type TestSelectionOverride,
} from '../orchestration/compose.js';
import { AutonomousMissionOrchestrator } from '../orchestration/autonomous-orchestrator.js';
import { createEcosystemTaskExecutor } from '../orchestration/ecosystem-executor.js';
import { DEFAULT_BUDGET, type MissionInput, type MissionResult } from '../orchestration/mission-contracts.js';
import { readGitChanges } from '../orchestration/git-changes.js';
import { FailureClassification } from '../memory/memory-base.js';
import type { ChangedFile } from '../selection/selection-base.js';

import {
  pipelineStatusToExitCode,
  uniqueStrings,
  type PipelineApproval,
  type PipelineArtifact,
  type PipelineChangeAnalysis,
  type PipelineEvent,
  type PipelineEventType,
  type PipelineExecution,
  type PipelineExecutionHistory,
  type PipelinePolicy,
  type PipelineProjectConfig,
  type PipelineProvider,
  type PipelineProviderId,
  type PipelineProviderDescriptor,
  type PipelineRawEvent,
  type PipelineResult,
  type PipelineStatus,
  type PipelineSummary,
  type PipelineTestResult,
  type QualityGate,
  type QualityGateCheck,
} from './pipeline-contracts.js';
import {
  createPipelineProviders,
  providerDescriptors,
  type PipelineProviderOptions,
} from './pipeline-providers.js';
import { PipelineStore } from './pipeline-store.js';
import {
  collectRunnerArtifacts,
  fileArtifact,
  publicationPayload,
  writeJsonFile,
  writePipelineReports,
} from './pipeline-artifacts.js';

export interface PipelineExecutionContext {
  project: PipelineProjectConfig;
  policy: PipelinePolicy;
  event: PipelineEvent;
  execution: PipelineExecution;
  execution_dir: string;
  compose_root: string;
  token: CancellationToken;
}

export interface CancellationToken {
  cancelled: boolean;
  reason?: string;
}

export interface PipelineHooks {
  onExecutionCreated?: (execution: PipelineExecution) => void;
  onExecutionUpdated?: (execution: PipelineExecution) => void;
}

export interface PipelineServiceOptions {
  root_dir: string;
  repo_root?: string;
  projects: PipelineProjectConfig[];
  providers?: Map<PipelineProviderId, PipelineProvider> | PipelineProviderOptions;
  store?: PipelineStore;
  /** Ejecutor inyectado para pruebas controladas; el default es el runner real. */
  test_executor?: TestExecutor | ((context: PipelineExecutionContext) => TestExecutor);
  compose?: (config: ComposeConfig) => Promise<E2EResult>;
  now?: () => string;
  hooks?: PipelineHooks;
}

interface ExecuteOptions {
  attempt: number;
  retry_of?: string;
  duplicate_of?: string;
}

interface ComposeCapture {
  result?: E2EResult;
  error?: Error;
}

const TERMINAL_EXECUTION_STATUSES = new Set(['BLOCKED', 'COMPLETED', 'FAILED', 'CANCELLED', 'ERROR', 'INTERRUPTED']);
const EMPTY_SUMMARY: PipelineSummary = {
  selected: 0,
  executed: 0,
  passed: 0,
  failed: 0,
  errors: 0,
  blocked: 0,
  inconclusive: 0,
  skipped: 0,
};

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function emptySummary(): PipelineSummary {
  return { ...EMPTY_SUMMARY };
}

function computeSummary(selected: number, tests: PipelineTestResult[]): PipelineSummary {
  const summary = emptySummary();
  summary.selected = selected;
  summary.executed = tests.length;
  for (const test of tests) {
    if (test.status === 'PASS') summary.passed += 1;
    else if (test.status === 'FAIL') summary.failed += 1;
    else if (test.status === 'ERROR') summary.errors += 1;
    else if (test.status === 'SKIPPED') summary.skipped += 1;
    else if (test.status === 'BLOCKED') {
      if (test.inconclusive) summary.inconclusive += 1;
      else summary.blocked += 1;
    }
  }
  return summary;
}

export function evaluateQualityGate(
  gate: QualityGate,
  summary: PipelineSummary,
  tests: PipelineTestResult[],
): { status: PipelineStatus; checks: QualityGateCheck[]; reason: string } {
  const checks: QualityGateCheck[] = [];
  const add = (name: string, passed: boolean, status: PipelineStatus, expected: string, observed: string, reason: string) => {
    checks.push({ gate_id: gate.gate_id, name, status: passed ? 'PASS' : status, expected, observed, passed, reason });
  };

  add('executed', summary.executed > 0 || gate.expected_tests === 0, 'BLOCKED',
    'Al menos una ejecucion real', `${summary.executed} ejecutadas`,
    summary.executed > 0 ? 'Hay ejecuciones' : 'No se ejecuto ningun Test Case');
  add('passed', summary.passed >= gate.min_passed, 'FAIL',
    `>= ${gate.min_passed} PASS`, `${summary.passed} PASS`,
    summary.passed >= gate.min_passed ? 'Cumple minimo de PASS' : 'No cumple minimo de PASS');
  add('failed', summary.failed <= gate.max_failed, 'FAIL',
    `<= ${gate.max_failed} FAIL`, `${summary.failed} FAIL`,
    summary.failed <= gate.max_failed ? 'Dentro del maximo de FAIL' : 'Supera el maximo de FAIL');
  add('errors', summary.errors <= gate.max_errors, 'ERROR',
    `<= ${gate.max_errors} ERROR`, `${summary.errors} ERROR`,
    summary.errors <= gate.max_errors ? 'Dentro del maximo de ERROR' : 'Supera el maximo de ERROR');
  add('blocked', summary.blocked <= gate.max_blocked, 'BLOCKED',
    `<= ${gate.max_blocked} BLOCKED`, `${summary.blocked} BLOCKED`,
    summary.blocked <= gate.max_blocked ? 'Dentro del maximo de BLOCKED' : 'Supera el maximo de BLOCKED');
  add('inconclusive', summary.inconclusive <= gate.max_inconclusive, 'INCONCLUSIVE',
    `<= ${gate.max_inconclusive} INCONCLUSIVE`, `${summary.inconclusive} INCONCLUSIVE`,
    summary.inconclusive <= gate.max_inconclusive ? 'Dentro del maximo de INCONCLUSIVE' : 'Supera el maximo de INCONCLUSIVE');

  const missingEvidence = tests.filter((t) => t.status !== 'SKIPPED' && t.evidence.length === 0);
  add('evidence', !gate.require_evidence || missingEvidence.length === 0, 'INCONCLUSIVE',
    gate.require_evidence ? 'Evidencia persistida por Test Case' : 'Evidencia no obligatoria',
    `${missingEvidence.length} sin evidencia`,
    missingEvidence.length === 0 ? 'Toda ejecucion relevante tiene evidencia' : `Sin evidencia: ${missingEvidence.map((t) => t.test_case_id).join(', ')}`);

  const missingArtifacts = tests.filter((t) => {
    if (t.status === 'SKIPPED') return false;
    if (!gate.require_runner_artifacts) return false;
    return !t.runner_artifacts?.report_json || !t.runner_artifacts?.execution_trace;
  });
  add('runner_artifacts', missingArtifacts.length === 0, 'INCONCLUSIVE',
    gate.require_runner_artifacts ? 'report.json + execution_trace del runner' : 'Artefactos del runner no obligatorios',
    `${missingArtifacts.length} sin artefactos completos`,
    missingArtifacts.length === 0 ? 'Artefactos del runner presentes' : `Faltan artefactos: ${missingArtifacts.map((t) => t.test_case_id).join(', ')}`);

  if (gate.expected_tests !== undefined) {
    add('expected_tests', summary.executed >= gate.expected_tests, 'INCONCLUSIVE',
      `>= ${gate.expected_tests} ejecutadas`, `${summary.executed} ejecutadas`,
      summary.executed >= gate.expected_tests ? 'Cantidad esperada alcanzada' : 'No se ejecutaron todos los casos esperados');
  }

  let status: PipelineStatus = 'PASS';
  let reason = 'Quality gate PASS: todas las condiciones obligatorias se cumplen';
  if (summary.errors > gate.max_errors) {
    status = 'ERROR';
    reason = `Quality gate ERROR: ${summary.errors} error(es) de infraestructura`;
  } else if (summary.failed > gate.max_failed) {
    status = 'FAIL';
    reason = `Quality gate FAIL: ${summary.failed} Test Case(s) FAIL`;
  } else if (summary.blocked > gate.max_blocked || (summary.executed === 0 && gate.expected_tests !== 0)) {
    status = 'BLOCKED';
    reason = summary.executed === 0
      ? 'Quality gate BLOCKED: no se ejecuto ningun Test Case'
      : `Quality gate BLOCKED: ${summary.blocked} bloqueado(s)`;
  } else if (
    summary.inconclusive > gate.max_inconclusive
    || (gate.require_evidence && missingEvidence.length > 0)
    || (gate.require_runner_artifacts && missingArtifacts.length > 0)
  ) {
    status = 'INCONCLUSIVE';
    reason = `Quality gate INCONCLUSIVE: ${summary.inconclusive} inconcluso(s) / ${missingEvidence.length} sin evidencia / ${missingArtifacts.length} sin artefactos de runner`;
  } else if (gate.expected_tests !== undefined && summary.executed < gate.expected_tests) {
    status = 'INCONCLUSIVE';
    reason = `Quality gate INCONCLUSIVE: ${summary.executed}/${gate.expected_tests} ejecutados`;
  } else if (summary.passed < gate.min_passed) {
    status = 'FAIL';
    reason = `Quality gate FAIL: ${summary.passed} PASS < ${gate.min_passed}`;
  }
  return { status, checks, reason };
}

class CancellableExecutor implements TestExecutor {
  constructor(
    private readonly base: TestExecutor,
    private readonly token: CancellationToken,
    private readonly onBefore?: () => void,
  ) {}

  async execute(testCaseId: string, context: Parameters<TestExecutor['execute']>[1]): Promise<TestExecutionOutcome> {
    this.onBefore?.();
    if (this.token.cancelled) {
      return {
        test_case_id: testCaseId,
        status: 'BLOCKED',
        duration_ms: 0,
        expected: 'Ejecucion controlada',
        observed: `Cancelado: ${this.token.reason ?? 'solicitud de cancelacion'}`,
        evidence: [],
        evidence_paths: [],
        error_message: 'CANCELLED',
        inconclusive: true,
      };
    }
    return this.base.execute(testCaseId, context);
  }
}

export class PipelineService {
  readonly root_dir: string;
  readonly repo_root: string;
  readonly store: PipelineStore;
  private readonly projects = new Map<string, PipelineProjectConfig>();
  private readonly providers: Map<PipelineProviderId, PipelineProvider>;
  private readonly now: () => string;
  private readonly hooks?: PipelineHooks;
  private readonly compose: (config: ComposeConfig) => Promise<E2EResult>;
  private readonly testExecutor?: TestExecutor | ((context: PipelineExecutionContext) => TestExecutor);
  private readonly tokens = new Map<string, CancellationToken>();

  constructor(options: PipelineServiceOptions) {
    this.root_dir = resolve(options.root_dir);
    this.repo_root = resolve(options.repo_root ?? process.cwd());
    this.store = options.store ?? new PipelineStore(this.root_dir);
    this.now = options.now ?? (() => new Date().toISOString());
    this.hooks = options.hooks;
    this.compose = options.compose ?? composeAndRun;
    this.testExecutor = options.test_executor;
    for (const project of options.projects) {
      this.projects.set(project.project_id, project);
    }
    this.providers = options.providers instanceof Map
      ? options.providers as Map<PipelineProviderId, PipelineProvider>
      : createPipelineProviders(options.providers);
  }

  providersStatus(): PipelineProviderDescriptor[] {
    return providerDescriptors(this.providers);
  }

  getProject(projectId: string): PipelineProjectConfig | undefined {
    return this.projects.get(projectId);
  }

  /**
   * M-42.3: registra (o reemplaza) un proyecto de pipeline en memoria.
   * Lo usa la API para proyectos dinamicos M-42.2 sin proyecto M-30 estatico;
   * no persiste configuracion por si solo.
   */
  registerProject(project: PipelineProjectConfig): PipelineProjectConfig {
    this.projects.set(project.project_id, project);
    return project;
  }

  getExecution(projectId: string, executionId: string): PipelineExecution | undefined {
    return this.store.getExecution(projectId, executionId);
  }

  history(projectId: string): PipelineExecutionHistory {
    return this.store.history(projectId);
  }

  listApprovals(projectId: string, executionId?: string): PipelineApproval[] {
    return this.store.listApprovals(projectId, executionId);
  }

  /**
   * Procesa un evento. La idempotencia se aplica antes de crear una ejecucion.
   * Un evento rechazado no ejecuta tests y queda auditado.
   */
  async processEvent(raw: PipelineRawEvent): Promise<PipelineResult> {
    const receivedAt = raw.received_at ?? this.now();
    const providerId = String(raw.provider) as PipelineProviderId;
    const provider = this.providers.get(providerId);
    if (!provider) {
      return this.rejectedResult({
        provider: 'local',
        eventType: 'FILES_CHANGED',
        projectId: raw.project_id ?? 'UNKNOWN',
        repository: 'unknown/repository',
        reason: `Proveedor no soportado: ${String(raw.provider)}`,
        kind: 'VALIDATION',
        receivedAt,
      });
    }

    const origin = provider.verifyOrigin(raw);
    if (!origin.verified) {
      let draft: ReturnType<PipelineProvider['normalize']> | undefined;
      try { draft = provider.normalize(raw); } catch { /* evento no interpretable */ }
      const projectId = draft?.project_id ?? raw.project_id ?? 'UNKNOWN';
      const repository = draft?.repository ?? 'unknown/repository';
      const eventType = draft?.event_type ?? 'FILES_CHANGED';
      const deliveryId = draft?.delivery_id ?? raw.delivery_id ?? `rejected-${Date.now()}`;
      if (projectId !== 'UNKNOWN') {
        this.store.recordRejectedEvent({
          project_id: projectId,
          provider: provider.provider_id,
          event_type: eventType,
          delivery_id: deliveryId,
          dedup_key: `${provider.provider_id}:${repository}:${deliveryId}:${eventType}`,
          repository,
          ref: draft?.ref ?? null,
          head_sha: draft?.head_sha ?? null,
          actor: draft?.actor ?? 'unknown',
          received_at: receivedAt,
          reason: origin.reason,
        });
      }
      return this.rejectedResult({
        provider: provider.provider_id,
        eventType,
        projectId,
        repository,
        reason: `Origen no verificado: ${origin.reason}`,
        kind: 'ORIGIN',
        receivedAt,
        deliveryId,
        slice: origin,
      });
    }

    let draft: ReturnType<PipelineProvider['normalize']>;
    try {
      draft = provider.normalize(raw);
    } catch (error) {
      return this.rejectedResult({
        provider: provider.provider_id,
        eventType: 'FILES_CHANGED',
        projectId: raw.project_id ?? 'UNKNOWN',
        repository: 'unknown/repository',
        reason: `Evento invalido: ${error instanceof Error ? error.message : String(error)}`,
        kind: 'VALIDATION',
        receivedAt,
      });
    }

    const project = this.resolveProject(draft.project_id, draft.repository);
    if (!project) {
      return this.rejectedResult({
        provider: provider.provider_id,
        eventType: draft.event_type,
        projectId: draft.project_id ?? 'UNKNOWN',
        repository: draft.repository,
        reason: `No hay proyecto configurado para ${draft.repository} (project_id=${draft.project_id ?? 'sin pista'})`,
        kind: 'VALIDATION',
        receivedAt,
        deliveryId: draft.delivery_id,
      });
    }

    const structural = this.validateEvent(provider, project, draft, receivedAt);
    if (structural) {
      this.store.recordRejectedEvent({
        project_id: project.project_id,
        provider: provider.provider_id,
        event_type: draft.event_type,
        delivery_id: draft.delivery_id ?? `rejected-${Date.now()}`,
        dedup_key: `${provider.provider_id}:${draft.repository}:${draft.delivery_id ?? 'missing'}:${draft.event_type}`,
        repository: draft.repository,
        ref: draft.ref,
        head_sha: draft.head_sha,
        actor: draft.actor,
        received_at: receivedAt,
        reason: structural,
      });
      return this.rejectedResult({
        provider: provider.provider_id,
        eventType: draft.event_type,
        projectId: project.project_id,
        repository: draft.repository,
        reason: structural,
        kind: 'VALIDATION',
        receivedAt,
        deliveryId: draft.delivery_id,
      });
    }

    const event = this.toEvent(provider, draft, project, origin, receivedAt);
    const recorded = this.store.recordEvent(event);
    if (recorded.duplicate) {
      const existingExecution = this.store.findExecutionByEvent(project.project_id, recorded.event.event_id);
      if (existingExecution) {
        const existingResult = this.store.getResult(project.project_id, existingExecution.execution_id);
        if (existingResult) {
          return {
            ...existingResult,
            duplicate: true,
            duplicate_of: existingResult.execution_id,
            recommendation: `Evento duplicado (${event.dedup_key}); se reutiliza el resultado ${existingResult.execution_id}. ${existingResult.recommendation}`,
          };
        }
        if (!TERMINAL_EXECUTION_STATUSES.has(existingExecution.status)) {
          return this.rejectedResult({
            provider: event.provider,
            eventType: event.event_type,
            projectId: project.project_id,
            repository: event.repository,
            reason: `Evento duplicado en curso: ${existingExecution.execution_id}`,
            kind: 'CONCURRENCY',
            receivedAt,
            deliveryId: event.delivery_id,
            executionId: existingExecution.execution_id,
          });
        }
        return this.rejectedResult({
          provider: event.provider,
          eventType: event.event_type,
          projectId: project.project_id,
          repository: event.repository,
          reason: `Evento duplicado con ejecucion ${existingExecution.status}: ${existingExecution.execution_id}; usar retry explicito`,
          kind: 'RECOVERY',
          receivedAt,
          deliveryId: event.delivery_id,
          executionId: existingExecution.execution_id,
        });
      }
      return this.rejectedResult({
        provider: event.provider,
        eventType: event.event_type,
        projectId: project.project_id,
        repository: event.repository,
        reason: recorded.event.rejected_reason ?? 'Evento duplicado sin ejecucion asociada',
        kind: 'VALIDATION',
        receivedAt,
        deliveryId: event.delivery_id,
      });
    }

    const policy = this.resolvePolicy(project, event);
    if ('error' in policy) {
      return this.rejectedResult({
        provider: event.provider,
        eventType: event.event_type,
        projectId: project.project_id,
        repository: event.repository,
        reason: policy.error,
        kind: 'POLICY',
        receivedAt,
        deliveryId: event.delivery_id,
      });
    }

    const policyCheck = this.validatePolicy(project, policy.policy, event);
    if (policyCheck) {
      return this.rejectedResult({
        provider: event.provider,
        eventType: event.event_type,
        projectId: project.project_id,
        repository: event.repository,
        reason: policyCheck,
        kind: 'POLICY',
        receivedAt,
        deliveryId: event.delivery_id,
        policyId: policy.policy.policy_id,
      });
    }

    return this.executeEvent(event, project, policy.policy, { attempt: 1 });
  }

  /** Reintento explicito: nueva ejecucion, mismo evento, sin duplicar evidencia. */
  async retry(projectId: string, executionId: string, actor: string): Promise<PipelineResult> {
    const execution = this.store.getExecution(projectId, executionId);
    if (!execution) throw new Error(`Ejecucion no encontrada: ${executionId}`);
    const project = this.projects.get(projectId);
    if (!project) throw new Error(`Proyecto no configurado: ${projectId}`);
    const result = this.store.getResult(projectId, executionId);
    if (!result) throw new Error(`Resultado no encontrado para ${executionId}`);
    const policy = project.policies.find((p) => p.policy_id === execution.policy_id);
    if (!policy) throw new Error(`Politica no encontrada: ${execution.policy_id}`);
    if (!policy.retry.retry_on.includes(result.status)) {
      return {
        ...result,
        duplicate: false,
        recommendation: `Reintento no permitido por la politica para estado ${result.status}. ${result.recommendation}`,
      };
    }
    if (execution.attempt >= policy.retry.max_attempts) {
      return {
        ...result,
        duplicate: false,
        recommendation: `Reintento no permitido: alcanzo max_attempts=${policy.retry.max_attempts}. ${result.recommendation}`,
      };
    }
    const stored = this.store.getEvent(projectId, execution.event_id);
    const event = stored?.snapshot;
    if (!event) throw new Error(`No hay snapshot normalizado para el evento ${execution.event_id}; no se puede reintentar sin inventar datos`);
    if (this.store.activeExecutionForLock(projectId, `pipeline:${projectId}`)) {
      return {
        ...result,
        duplicate: false,
        recommendation: `Reintento bloqueado: hay otra ejecucion activa para ${projectId}. ${result.recommendation}`,
      };
    }
    return this.executeEvent(event, project, policy, {
      attempt: execution.attempt + 1,
      retry_of: execution.execution_id,
    });
  }

  cancel(projectId: string, executionId: string, actor: string, reason: string): boolean {
    const token = this.tokens.get(executionId);
    const execution = this.store.getExecution(projectId, executionId);
    if (!execution || TERMINAL_EXECUTION_STATUSES.has(execution.status)) return false;
    if (!token) return false;
    token.cancelled = true;
    token.reason = `${reason} (por ${actor})`;
    execution.cancellation_requested_at = this.now();
    execution.cancellation_reason = token.reason;
    execution.updated_at = this.now();
    this.store.saveExecution(execution);
    return true;
  }

  recoverInterrupted(projectId: string, staleAfterMs = 0): PipelineExecution[] {
    const recovered = this.store.recoverInterrupted(projectId, staleAfterMs);
    for (const execution of recovered) {
      const result = this.syntheticResult(execution, 'INCONCLUSIVE', {
        kind: 'RECOVERY',
        message: execution.error ?? 'Ejecucion interrumpida sin heartbeat',
        classification: FailureClassification.TEST_INFRASTRUCTURE,
      });
      this.store.saveResult(result);
    }
    return recovered;
  }

  requestApproval(input: {
    projectId: string;
    executionId: string;
    action: PipelineApproval['action'];
    requestedBy: string;
    scope: string;
  }): PipelineApproval {
    const project = this.projects.get(input.projectId);
    if (!project) throw new Error(`Proyecto no configurado: ${input.projectId}`);
    const execution = this.store.getExecution(input.projectId, input.executionId);
    if (!execution) throw new Error(`Ejecucion no encontrada: ${input.executionId}`);
    const approval: PipelineApproval = {
      approval_id: `PAP-${this.now().replace(/[^0-9]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`,
      execution_id: input.executionId,
      project_id: input.projectId,
      action: input.action,
      scope: input.scope,
      status: 'PENDING',
      requested_by: input.requestedBy,
      approver: null,
      reason: 'Accion externa sensible pendiente de aprobacion explicita',
      created_at: this.now(),
    };
    this.store.saveApproval(approval);
    this.attachApproval(input.projectId, input.executionId, approval.approval_id);
    return approval;
  }

  resolveApproval(input: {
    projectId: string;
    approvalId: string;
    approved: boolean;
    approver: string;
    reason: string;
  }): PipelineApproval {
    const project = this.projects.get(input.projectId);
    if (!project) throw new Error(`Proyecto no configurado: ${input.projectId}`);
    const allowed = project.authorized_approvers ?? [];
    if (allowed.length === 0 || !allowed.includes(input.approver)) {
      throw new Error(`Aprobador no autorizado: ${input.approver}`);
    }
    const approval = this.store.getApproval(input.projectId, input.approvalId);
    if (!approval) throw new Error(`Aprobacion no encontrada: ${input.approvalId}`);
    if (approval.status !== 'PENDING') throw new Error(`Aprobacion ${input.approvalId} ya resuelta (${approval.status})`);
    approval.status = input.approved ? 'APPROVED' : 'REJECTED';
    approval.approver = input.approver;
    approval.resolved_at = this.now();
    approval.resolution_reason = input.reason;
    this.store.saveApproval(approval);
    const result = this.store.getResult(input.projectId, approval.execution_id);
    if (result) {
      if (result.publication) {
        result.publication.status = input.approved ? 'AUTHORIZED' : 'REJECTED';
        result.publication.published = false;
        result.publication.note = input.approved
          ? 'Aprobado para publicacion; no se envio porque no hay adaptador externo habilitado'
          : 'Publicacion rechazada por aprobador';
      }
      this.store.saveResult(result);
    }
    return approval;
  }

  private resolveProject(projectId: string | undefined, repository: string): PipelineProjectConfig | undefined {
    if (projectId) return this.projects.get(projectId);
    const matches = [...this.projects.values()].filter((p) => p.repositories.includes(repository));
    return matches.length === 1 ? matches[0] : undefined;
  }

  private validateEvent(
    provider: PipelineProvider,
    project: PipelineProjectConfig,
    draft: ReturnType<PipelineProvider['normalize']>,
    receivedAt: string,
  ): string | undefined {
    if (!project.allowed_providers.includes(provider.provider_id)) {
      return `Proveedor ${provider.provider_id} no permitido para ${project.project_id}`;
    }
    if (!project.allowed_events.includes(draft.event_type)) {
      return `Evento ${draft.event_type} no permitido para ${project.project_id}`;
    }
    if (!draft.delivery_id || draft.delivery_id.trim().length === 0) return 'delivery_id ausente';
    if (!draft.repository || draft.repository === 'unknown/repository') return 'repository ausente';
    if (!draft.actor || draft.actor === 'unknown') return 'actor ausente';
    if (project.max_event_age_ms && project.max_event_age_ms > 0) {
      const eventTime = new Date(receivedAt).getTime();
      const age = this.nowMs() - eventTime;
      if (!Number.isFinite(eventTime) || age > project.max_event_age_ms || age < -project.max_event_age_ms) {
        return `Evento fuera de la ventana de frescura (${age}ms; max ${project.max_event_age_ms}ms)`;
      }
    }
    return undefined;
  }

  private nowMs(): number {
    const parsed = new Date(this.now()).getTime();
    return Number.isFinite(parsed) ? parsed : Date.now();
  }

  private toEvent(
    provider: PipelineProvider,
    draft: ReturnType<PipelineProvider['normalize']>,
    project: PipelineProjectConfig,
    origin: ReturnType<PipelineProvider['verifyOrigin']>,
    receivedAt: string,
  ): PipelineEvent {
    const deliveryId = draft.delivery_id ?? `missing-${randomUUID()}`;
    return {
      event_id: draft.event_id ?? `${provider.provider_id.toUpperCase()}-${deliveryId}`,
      delivery_id: deliveryId,
      provider: provider.provider_id,
      event_type: draft.event_type,
      received_at: receivedAt,
      project_id: project.project_id,
      repository: draft.repository,
      ref: draft.ref,
      base_ref: draft.base_ref,
      head_sha: draft.head_sha,
      actor: draft.actor,
      origin_verified: origin.verified,
      origin_verification: origin,
      changed_files: draft.changed_files,
      requested_actions: draft.requested_actions,
      pull_request: draft.pull_request,
      metadata: draft.metadata,
      correlation_id: `COR-${deliveryId}`,
      dedup_key: `${provider.provider_id}:${draft.repository}:${deliveryId}:${draft.event_type}`,
      payload_hash: text(draft.metadata.raw_payload_hash) ?? deliveryId,
      warnings: draft.warnings,
    };
  }

  private resolvePolicy(
    project: PipelineProjectConfig,
    event: PipelineEvent,
  ): { policy: PipelinePolicy } | { error: string } {
    const requested = text(event.metadata.requested_policy) ?? text(event.metadata.policy_id) ?? project.default_policy_id;
    const policy = project.policies.find((p) => p.policy_id === requested);
    if (!policy) return { error: `Politica no encontrada: ${requested}` };
    if (!policy.enabled) return { error: `Politica deshabilitada: ${policy.policy_id}` };
    return { policy };
  }

  private validatePolicy(project: PipelineProjectConfig, policy: PipelinePolicy, event: PipelineEvent): string | undefined {
    if (!policy.trigger.event_types.includes(event.event_type)) {
      return `Evento ${event.event_type} no aplica a politica ${policy.policy_id}`;
    }
    if (policy.trigger.branches && policy.trigger.branches.length > 0) {
      const ref = event.ref ?? '';
      const matches = policy.trigger.branches.some((branch) => ref === branch || ref.endsWith(`/${branch}`));
      if (!matches) return `Rama ${ref || '(sin ref)'} no aplica a politica ${policy.policy_id}`;
    }
    if (policy.trigger.paths && policy.trigger.paths.length > 0 && event.changed_files.length > 0) {
      const paths = event.changed_files.map((f) => f.path);
      const matches = paths.some((path) => policy.trigger.paths!.some((prefix) => path.startsWith(prefix)));
      if (!matches) return `Ningun cambio coincide con paths de politica ${policy.policy_id}`;
    }
    if (policy.trigger.requested_actions && policy.trigger.requested_actions.length > 0) {
      const matches = event.requested_actions.some((a) => policy.trigger.requested_actions!.includes(a));
      if (!matches) return `Accion solicitada no aplica a politica ${policy.policy_id}`;
    }
    const manual = event.event_type === 'REGRESSION_REQUEST' || event.event_type === 'SMOKE_REQUEST' || event.requested_actions.length > 0;
    if (manual) {
      const allowed = project.authorized_actors ?? [];
      if (!allowed.includes(event.actor)) {
        return `Actor ${event.actor} no autorizado para solicitudes manuales en ${project.project_id}`;
      }
    }
    const universe = policy.test_cases ?? project.all_test_cases;
    if (universe.length === 0) return `Politica ${policy.policy_id} sin Test Cases`;
    if (policy.selection.mode === 'EXPLICIT') {
      const ids = policy.selection.test_cases ?? [];
      if (ids.length === 0) return `Politica ${policy.policy_id} EXPLICIT sin test_cases`;
      const missing = ids.filter((id) => !universe.includes(id));
      if (missing.length > 0) return `Test Cases inexistentes en politica ${policy.policy_id}: ${missing.join(', ')}`;
      if (policy.selection.max_cases !== undefined && ids.length > policy.selection.max_cases) {
        return `Politica ${policy.policy_id}: ${ids.length} casos superan max_cases=${policy.selection.max_cases}`;
      }
    }
    if ((policy.selection.mode === 'FULL' || policy.strategy === 'FULL_REGRESSION') && policy.selection.max_cases !== undefined && universe.length > policy.selection.max_cases) {
      return `Regresion completa bloqueada: ${universe.length} casos superan max_cases=${policy.selection.max_cases}`;
    }
    return undefined;
  }

  private async executeEvent(
    event: PipelineEvent,
    project: PipelineProjectConfig,
    policy: PipelinePolicy,
    options: ExecuteOptions,
  ): Promise<PipelineResult> {
    const startedAt = this.now();
    const executionId = `PEX-${startedAt.replace(/[^0-9]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`;
    const lockKey = `pipeline:${project.project_id}`;
    const executionDir = join(this.root_dir, 'executions', safeSegment(project.project_id), executionId);
    const composeRoot = project.compose_root
      ? (isAbsolute(project.compose_root) ? project.compose_root : resolve(this.repo_root, project.compose_root))
      : join(this.root_dir, 'projects', safeSegment(project.project_id), 'compose');
    mkdirSync(executionDir, { recursive: true });
    mkdirSync(composeRoot, { recursive: true });
    const universe = policy.test_cases ?? project.all_test_cases;
    const execution: PipelineExecution = {
      execution_id: executionId,
      project_id: project.project_id,
      event_id: event.event_id,
      delivery_id: event.delivery_id,
      provider: event.provider,
      event_type: event.event_type,
      policy_id: policy.policy_id,
      attempt: options.attempt,
      status: 'VALIDATING',
      started_at: startedAt,
      updated_at: startedAt,
      heartbeat_at: startedAt,
      concurrency_key: lockKey,
      retry_of: options.retry_of,
      duplicate_of: options.duplicate_of,
      trace_node_ids: [],
      selected_tests: [],
      artifacts: [],
      approval_ids: [],
    };
    this.store.saveExecution(execution);
    this.store.saveEventExecution(project.project_id, event.event_id, executionId);
    this.hooks?.onExecutionCreated?.({ ...execution });

    if (!this.store.acquireLock(project.project_id, lockKey, executionId)) {
      const active = this.store.activeExecutionForLock(project.project_id, lockKey);
      execution.status = 'BLOCKED';
      execution.ended_at = this.now();
      execution.updated_at = execution.ended_at;
      execution.error = `Ejecucion concurrente activa: ${active?.execution_id ?? 'desconocida'}`;
      execution.result_status = 'BLOCKED';
      execution.exit_code = pipelineStatusToExitCode('BLOCKED');
      this.store.saveExecution(execution);
      const result = this.syntheticResult(execution, 'BLOCKED', {
        kind: 'CONCURRENCY',
        message: execution.error,
        classification: FailureClassification.TEST_INFRASTRUCTURE,
      });
      this.store.saveResult(result);
      this.hooks?.onExecutionUpdated?.({ ...execution });
      return result;
    }

    const token: CancellationToken = { cancelled: false };
    this.tokens.set(executionId, token);
    const capture: ComposeCapture = {};
    const changes = this.resolveEventChanges(project, event);
    const override = this.selectionOverride(policy, universe);
    execution.status = 'PLANNING';
    execution.selected_tests = override.mode === 'EXPLICIT'
      ? [...(override.test_case_ids ?? [])]
      : override.mode === 'FULL'
        ? [...universe]
        : [];
    execution.updated_at = this.now();
    execution.heartbeat_at = execution.updated_at;
    this.store.saveExecution(execution);

    let mission: ReturnType<AutonomousMissionOrchestrator['createMission']> | undefined;
    let missionResult: MissionResult | undefined;
    let runError: Error | undefined;
    try {
      const baseExecutor = this.createBaseExecutor(project, policy, executionDir, event, execution, token, composeRoot);
      const executor = new CancellableExecutor(baseExecutor, token, () => {
        this.store.touchExecution(project.project_id, executionId, this.now());
      });
      const compose = async (config: ComposeConfig): Promise<E2EResult> => {
        try {
          const result = await this.compose({
            ...config,
            root_dir: composeRoot,
            all_test_cases: universe,
            selection_override: override,
            changed_files: changes.map((c) => c),
            executor,
            integration_configs: project.integration_configs,
            recent_changes: changes.map((c) => c.path),
          });
          capture.result = result;
          return result;
        } catch (error) {
          capture.error = error instanceof Error ? error : new Error(String(error));
          throw error;
        }
      };
      const taskExecutor = createEcosystemTaskExecutor({
        root_dir: executionDir,
        evidence_dir: join(executionDir, 'evidence'),
        all_test_cases: universe,
        changed_files: changes,
        test_executor: executor,
        compose,
      });
      const orchestrator = new AutonomousMissionOrchestrator({
        rootDir: join(executionDir, 'mission'),
        repoRoot: this.repo_root,
        executor: taskExecutor,
        now: this.now,
      });
      const missionInput: MissionInput = {
        project_id: project.project_id,
        objective: `Pipeline ${policy.policy_id}: ${event.event_type} en ${event.repository}@${event.ref ?? event.head_sha ?? 'n/a'}`,
        priority: event.event_type === 'PULL_REQUEST' || event.event_type === 'PUSH' ? 'HIGH' : 'MEDIUM',
        context: {
          pipeline_execution_id: executionId,
          pipeline_event_id: event.event_id,
          pipeline_policy_id: policy.policy_id,
          all_test_cases: universe,
          changed_files: changes,
          pull_request: event.pull_request ?? null,
          request_external_publication: false,
        },
        budget: {
          ...DEFAULT_BUDGET,
          max_tasks: 5,
          max_agents: 5,
          max_retries_per_task: 0,
          max_duration_ms: policy.timeouts.mission_ms,
          max_resource_units: 300,
        },
        tasks: [
          {
            task_id: 'm30-context',
            objective: 'Validar evento, politica, alcance y datos de entrada',
            work_type: 'COORDINATION',
            depends_on: [],
            inputs: { event_type: event.event_type, policy_id: policy.policy_id, changed_files: changes.length },
          },
          {
            task_id: 'm30-execution',
            objective: 'Ejecutar la suite seleccionada mediante Runner M-03/M-27',
            work_type: 'EXECUTION',
            depends_on: ['m30-context'],
            inputs: { selection: override, test_cases: universe },
            required_evidence: ['EXECUTION_TRACE', 'RUNNER_REPORT', 'EVIDENCE_FILES'],
          },
          {
            task_id: 'm30-diagnosis',
            objective: 'Clasificar fallos sin confirmar APP_BUG automaticamente',
            work_type: 'DIAGNOSIS',
            depends_on: ['m30-execution'],
          },
          {
            task_id: 'm30-review',
            objective: 'Revision independiente de resultados y evidencia',
            work_type: 'REVIEW',
            depends_on: ['m30-diagnosis'],
          },
          {
            task_id: 'm30-consolidation',
            objective: 'Consolidar resultado y decision de quality gate',
            work_type: 'COORDINATION',
            depends_on: ['m30-review'],
          },
        ],
      };
      mission = orchestrator.createMission(missionInput);
      execution.mission_id = mission.mission_id;
      execution.status = 'RUNNING';
      execution.updated_at = this.now();
      execution.heartbeat_at = execution.updated_at;
      this.store.saveExecution(execution);
      this.hooks?.onExecutionUpdated?.({ ...execution });

      missionResult = await orchestrator.runMission(mission);
    } catch (error) {
      runError = error instanceof Error ? error : new Error(String(error));
    } finally {
      this.tokens.delete(executionId);
    }

    execution.status = 'EVALUATING';
    execution.updated_at = this.now();
    execution.heartbeat_at = execution.updated_at;
    this.store.saveExecution(execution);

    const tests = this.toTests(capture.result, token);
    const summary = computeSummary(
      capture.result?.selected_tests.length ?? execution.selected_tests.length,
      tests,
    );
    let quality: { status: PipelineStatus; checks: QualityGateCheck[]; reason: string };
    if (token.cancelled) {
      quality = {
        status: 'CANCELLED',
        checks: [{
          gate_id: policy.quality_gate.gate_id,
          name: 'cancelled',
          status: 'CANCELLED',
          expected: 'Ejecucion completa',
          observed: token.reason ?? 'Cancelada',
          passed: false,
          reason: token.reason ?? 'Cancelada por el usuario',
        }],
        reason: `Pipeline cancelado: ${token.reason ?? 'solicitud del usuario'}`,
      };
    } else if (capture.error && !capture.result) {
      quality = {
        status: 'ERROR',
        checks: [{
          gate_id: policy.quality_gate.gate_id,
          name: 'compose',
          status: 'ERROR',
          expected: 'Composicion M-27 completada',
          observed: capture.error.message,
          passed: false,
          reason: 'Error de infraestructura durante la composicion',
        }],
        reason: `ERROR de infraestructura: ${capture.error.message}`,
      };
    } else if (capture.result) {
      quality = evaluateQualityGate(policy.quality_gate, summary, tests);
      if (missionResult?.status === 'BLOCKED' || missionResult?.status === 'FAILED') {
        if (quality.status === 'PASS') {
          quality.status = 'BLOCKED';
          quality.reason = `Mision M-26 ${missionResult.status}: ${missionResult.conclusion}`;
          quality.checks.push({
            gate_id: policy.quality_gate.gate_id,
            name: 'mission',
            status: 'BLOCKED',
            expected: 'Mision M-26 COMPLETED',
            observed: missionResult.status,
            passed: false,
            reason: missionResult.conclusion,
          });
        }
      }
    } else {
      quality = {
        status: 'BLOCKED',
        checks: [{
          gate_id: policy.quality_gate.gate_id,
          name: 'execution',
          status: 'BLOCKED',
          expected: 'Ejecucion M-26 con evidencia',
          observed: runError?.message ?? missionResult?.conclusion ?? 'Sin resultado de composicion',
          passed: false,
          reason: 'No se obtuvo un resultado verificable de la mision',
        }],
        reason: `Pipeline BLOCKED: ${runError?.message ?? missionResult?.conclusion ?? 'sin ejecucion verificable'}`,
      };
    }

    const result = this.buildResult({
      execution,
      event,
      policy,
      tests,
      summary,
      quality,
      capture,
      missionResult,
      changes,
      override,
      origin: event.origin_verification,
    });
    this.attachPublication(project, policy, execution, result, executionDir);
    execution.summary = result.summary;
    execution.result_status = result.status;
    execution.exit_code = result.exit_code;
    execution.ended_at = this.now();
    execution.updated_at = execution.ended_at;
    execution.heartbeat_at = execution.ended_at;
    execution.trace_id = result.trace_id;
    execution.trace_node_ids = result.trace_node_ids;
    execution.approval_ids = result.approval_ids;
    execution.status = this.executionStatusFor(result.status);
    if (result.status !== 'PASS') execution.error = result.error?.message ?? result.quality_gate.reason;
    this.persistArtifacts({ project, policy, execution, result, executionDir, capture });
    execution.summary = result.summary;
    execution.result_status = result.status;
    execution.exit_code = result.exit_code;
    execution.trace_id = result.trace_id;
    execution.trace_node_ids = result.trace_node_ids;
    execution.artifacts = result.artifacts;
    execution.approval_ids = result.approval_ids;
    execution.updated_at = this.now();
    execution.heartbeat_at = execution.updated_at;
    this.store.saveResult(result);
    this.store.saveExecution(execution);
    this.store.releaseLock(project.project_id, lockKey, executionId);
    this.hooks?.onExecutionUpdated?.({ ...execution });
    return result;
  }

  private createBaseExecutor(
    project: PipelineProjectConfig,
    policy: PipelinePolicy,
    executionDir: string,
    event: PipelineEvent,
    execution: PipelineExecution,
    token: CancellationToken,
    composeRoot: string,
  ): TestExecutor {
    if (this.testExecutor) {
      return typeof this.testExecutor === 'function'
        ? this.testExecutor({
          project,
          policy,
          event,
          execution,
          execution_dir: executionDir,
          compose_root: composeRoot,
          token,
        })
        : this.testExecutor;
    }
    const manifest = resolve(this.repo_root, policy.suite_manifest ?? project.suite_manifest);
    if (!existsSync(manifest)) {
      throw new Error(`Manifest no encontrado: ${manifest}`);
    }
    const extraArgs = [
      ...(project.runner?.extra_args ?? []),
      ...(policy.runner_extra_args ?? []),
    ];
    if (policy.selection.browsers && policy.selection.browsers.length > 0) {
      extraArgs.push('--browsers', policy.selection.browsers.join(','));
    }
    if (!extraArgs.includes('--junit')) extraArgs.push('--junit');
    return createRunnerCliExecutor({
      cwd: project.runner?.cwd ? resolve(this.repo_root, project.runner.cwd) : this.repo_root,
      manifest,
      outDir: join(executionDir, 'runner'),
      extraArgs,
      python: project.runner?.python,
      timeoutMs: project.runner?.timeout_ms,
    });
  }

  private selectionOverride(policy: PipelinePolicy, universe: string[]): TestSelectionOverride {
    if (policy.selection.mode === 'EXPLICIT') {
      return {
        mode: 'EXPLICIT',
        test_case_ids: policy.selection.test_cases ?? [],
        reason: `Politica ${policy.policy_id}: ${policy.selection.reason}`,
      };
    }
    if (policy.selection.mode === 'FULL' || policy.strategy === 'FULL_REGRESSION' || policy.strategy === 'BROWSER_MATRIX' || policy.strategy === 'SCHEDULED') {
      return {
        mode: 'FULL',
        reason: `Politica ${policy.policy_id}: ${policy.selection.reason}`,
      };
    }
    return {
      mode: 'AUTO',
      reason: `Politica ${policy.policy_id}: ${policy.selection.reason} (${universe.length} casos disponibles)`,
    };
  }

  private resolveEventChanges(project: PipelineProjectConfig, event: PipelineEvent): ChangedFile[] {
    if (event.changed_files.length > 0) return event.changed_files;
    if (project.use_git_diff) {
      const base = event.base_ref ?? (event.head_sha ? `${event.head_sha}^` : undefined);
      const head = event.head_sha ?? undefined;
      const changes = readGitChanges({
        cwd: this.repo_root,
        ...(base ? { base } : {}),
        ...(head ? { head } : {}),
      });
      if (changes.source === 'git') return changes.changed_files;
    }
    return [];
  }

  private toTests(captured: E2EResult | undefined, token: CancellationToken): PipelineTestResult[] {
    if (!captured) {
      if (!token.cancelled) return [];
      return [];
    }
    const diagnosis = new Map(captured.diagnoses.map((d) => [d.test_case_id, d]));
    return captured.executions.map((out) => {
      const evidencePaths = uniqueStrings([
        ...(out.evidence_paths ?? []),
        ...(out.runner_artifacts?.evidence_paths ?? []),
      ]);
      const inconclusive = out.inconclusive === true || (out.status !== 'SKIPPED' && evidencePaths.length === 0);
      const status: PipelineTestResult['status'] = inconclusive && out.status === 'PASS' ? 'BLOCKED' : out.status;
      const d = diagnosis.get(out.test_case_id);
      const fallbackClassification = status === 'ERROR'
        ? FailureClassification.TEST_INFRASTRUCTURE
        : status === 'BLOCKED'
          ? FailureClassification.BLOCKED
          : status === 'FAIL'
            ? FailureClassification.INSUFFICIENT_EVIDENCE
            : undefined;
      return {
        test_case_id: out.test_case_id,
        status,
        duration_ms: out.duration_ms,
        expected: out.expected,
        observed: out.observed,
        evidence: evidencePaths,
        evidence_count: evidencePaths.length,
        ...(out.error_message ? { error_message: out.error_message } : {}),
        inconclusive,
        ...(d ? { failure_classification: d.classification } : fallbackClassification ? { failure_classification: fallbackClassification } : {}),
        automation_id: out.automation_id ?? null,
        ...(out.runner_artifacts ? {
          runner_artifacts: {
            out_dir: out.runner_artifacts.out_dir,
            run_id: out.runner_artifacts.run_id,
            report_json: out.runner_artifacts.report_json,
            report_html: out.runner_artifacts.report_html,
            execution_trace: out.runner_artifacts.execution_trace,
            summary_json: out.runner_artifacts.summary_json,
            preflight_record: out.runner_artifacts.preflight_record,
            results_raw: out.runner_artifacts.results_raw,
            junit: out.runner_artifacts.junit,
            evidence_paths: evidencePaths,
          },
        } : {}),
      };
    });
  }

  private buildResult(input: {
    execution: PipelineExecution;
    event: PipelineEvent;
    policy: PipelinePolicy;
    tests: PipelineTestResult[];
    summary: PipelineSummary;
    quality: { status: PipelineStatus; checks: QualityGateCheck[]; reason: string };
    capture: ComposeCapture;
    missionResult?: MissionResult;
    changes: ChangedFile[];
    override: TestSelectionOverride;
    origin: ReturnType<PipelineProvider['verifyOrigin']>;
  }): PipelineResult {
    const { execution, event, policy, tests, summary, quality, capture, missionResult } = input;
    const analysis = this.changeAnalysis(input.capture.result, input.changes, input.override);
    const traceNodeIds = uniqueStrings([
      ...(capture.result?.trace_node_ids ?? []),
      ...(missionResult?.trace_node_ids ?? []),
    ]);
    const evidencePaths = uniqueStrings(tests.flatMap((t) => t.evidence));
    const error = quality.status === 'PASS' || quality.status === 'REQUIRES_APPROVAL'
      ? undefined
      : {
        kind: quality.status === 'ERROR'
          ? 'INFRASTRUCTURE' as const
          : quality.status === 'CANCELLED'
            ? 'CANCELLED' as const
            : quality.status === 'BLOCKED'
              ? 'POLICY' as const
              : 'INFRASTRUCTURE' as const,
        message: capture.error?.message ?? quality.reason,
        classification: quality.status === 'ERROR' || quality.status === 'CANCELLED'
          ? FailureClassification.TEST_INFRASTRUCTURE
          : quality.status === 'BLOCKED'
            ? FailureClassification.BLOCKED
            : FailureClassification.INSUFFICIENT_EVIDENCE,
      };
    return {
      result_id: `PRES-${execution.execution_id}`,
      execution_id: execution.execution_id,
      event_id: event.event_id,
      project_id: event.project_id,
      provider: event.provider,
      event_type: event.event_type,
      policy_id: policy.policy_id,
      status: quality.status,
      exit_code: pipelineStatusToExitCode(quality.status),
      summary,
      tests,
      quality_gate: { status: quality.status, checks: quality.checks, reason: quality.reason },
      artifacts: [],
      evidence_paths: evidencePaths,
      change_analysis: analysis,
      mission_id: missionResult?.mission_id ?? execution.mission_id,
      trace_id: capture.result?.trace_id,
      trace_node_ids: traceNodeIds,
      pull_request: event.pull_request,
      publication: {
        status: 'NOT_REQUESTED',
        published: false,
        note: 'Sin solicitud de publicacion',
        approval_ids: [],
      },
      duplicate: false,
      attempt: execution.attempt,
      requires_approval: false,
      approval_ids: [],
      ...(error ? { error } : {}),
      recommendation: this.recommendation(quality.status, input.origin),
      created_at: this.now(),
    };
  }

  private changeAnalysis(
    captured: E2EResult | undefined,
    changes: ChangedFile[],
    override: TestSelectionOverride,
  ): PipelineChangeAnalysis {
    if (!captured) {
      return {
        changed_files: changes,
        source: changes.length > 0 ? 'manual' : 'unavailable',
        warnings: changes.length === 0 ? ['Sin informacion de cambios; seleccion no verificada'] : [],
        affected_components: [],
        selected_tests: override.mode === 'EXPLICIT' ? [...(override.test_case_ids ?? [])] : [],
        excluded_tests: [],
        full_regression_recommended: override.mode === 'FULL',
        justification: override.reason,
      };
    }
    const analyzeStep = captured.steps.find((s) => s.step === 'ANALYZE_CHANGES');
    const selectStep = captured.steps.find((s) => s.step === 'SELECT_TESTS');
    const analyze = record(analyzeStep?.data);
    const selection = record(selectStep?.data);
    const excluded = Array.isArray(selection.excluded)
      ? (selection.excluded as Array<Record<string, unknown>>).map((e) => ({
        test_case_id: String(e.test_case_id ?? ''),
        reason: String(e.reason ?? ''),
      })).filter((e) => e.test_case_id.length > 0)
      : [];
    return {
      changed_files: captured.changed_files,
      source: captured.change_source,
      warnings: captured.change_warnings,
      scope: typeof analyze.scope === 'string' ? analyze.scope as PipelineChangeAnalysis['scope'] : undefined,
      confidence: typeof analyze.confidence === 'number' ? analyze.confidence : undefined,
      affected_components: Array.isArray(analyze.affected_components) ? analyze.affected_components.map(String) : [],
      selected_tests: captured.selected_tests,
      excluded_tests: excluded,
      full_regression_recommended: captured.full_regression_recommended,
      justification: typeof selection.justification === 'string' ? selection.justification : override.reason,
    };
  }

  private recommendation(status: PipelineStatus, origin: ReturnType<PipelineProvider['verifyOrigin']>): string {
    const prefix = origin.verified
      ? `Origen verificado (${origin.method}); `
      : 'Origen NO verificado; ';
    if (status === 'PASS') return `${prefix}quality gate PASS con evidencia persistida. FAIL != APP_BUG; no se confirma ningun defecto automaticamente.`;
    if (status === 'FAIL') return `${prefix}quality gate FAIL. Revisar evidencia y diagnostico; FAIL no se confirma como APP_BUG sin evidencia suficiente.`;
    if (status === 'BLOCKED') return `${prefix}ejecucion BLOCKED. Completar la precondicion indicada; no se presenta como PASS.`;
    if (status === 'ERROR') return `${prefix}ERROR de infraestructura. Revisar runner/entorno; no se presenta como fallo de la aplicacion.`;
    if (status === 'INCONCLUSIVE') return `${prefix}resultado INCONCLUSIVE. Falta evidencia o cobertura; no se confirma PASS/FAIL.`;
    if (status === 'CANCELLED') return `${prefix}ejecucion cancelada; los tests no ejecutados no se consideran PASS.`;
    return `${prefix}resultado ${status}.`;
  }

  private attachPublication(
    project: PipelineProjectConfig,
    policy: PipelinePolicy,
    execution: PipelineExecution,
    result: PipelineResult,
    executionDir: string,
  ): void {
    const actions: Array<{ action: PipelineApproval['action']; enabled: boolean }> = [
      { action: 'PUBLISH_PR_COMMENT', enabled: policy.publication.pr_comment },
      { action: 'PUBLISH_COMMIT_STATUS', enabled: policy.publication.commit_status },
      { action: 'PUBLISH_ARTIFACT', enabled: policy.publication.artifact_upload },
    ];
    const enabled = actions.filter((a) => a.enabled);
    if (enabled.length === 0) {
      result.publication = { status: 'NOT_REQUESTED', published: false, note: 'La politica no solicita publicacion externa', approval_ids: [] };
      return;
    }
    const payload = publicationPayload({ result, artifactRoot: executionDir });
    const payloadPath = join(executionDir, 'publication_request.md');
    mkdirSync(executionDir, { recursive: true });
    // Se escribe como evidencia de intencion; nunca se envia sin aprobacion explicita.
    writeJsonFile(payloadPath.replace(/\.md$/, '.json'), { markdown: payload, published: false });
    const approvalIds: string[] = [];
    if (policy.publication.require_approval) {
      for (const action of enabled) {
        const approval = this.requestApproval({
          projectId: project.project_id,
          executionId: execution.execution_id,
          action: action.action,
          requestedBy: 'pipeline-service',
          scope: `${execution.execution_id}:${action.action}`,
        });
        approvalIds.push(approval.approval_id);
      }
    }
    result.publication = {
      status: policy.publication.require_approval ? 'PENDING_APPROVAL' : 'NOT_PUBLISHED',
      payload_path: payloadPath.replace(/\.md$/, '.json'),
      published: false,
      note: policy.publication.require_approval
        ? 'Publicacion externa pendiente de aprobacion explicita; no se envio nada'
        : 'Publicacion no ejecutada: no hay adaptador externo habilitado/verificado',
      approval_ids: approvalIds,
    };
    result.requires_approval = approvalIds.length > 0;
    result.approval_ids = approvalIds;
  }

  private attachApproval(projectId: string, executionId: string, approvalId: string): void {
    const execution = this.store.getExecution(projectId, executionId);
    if (execution) {
      execution.approval_ids = uniqueStrings([...execution.approval_ids, approvalId]);
      this.store.saveExecution(execution);
    }
    const result = this.store.getResult(projectId, executionId);
    if (result) {
      result.approval_ids = uniqueStrings([...result.approval_ids, approvalId]);
      result.requires_approval = true;
      if (result.publication) result.publication.approval_ids = uniqueStrings([...result.publication.approval_ids, approvalId]);
      this.store.saveResult(result);
    }
  }

  private persistArtifacts(input: {
    project: PipelineProjectConfig;
    policy: PipelinePolicy;
    execution: PipelineExecution;
    result: PipelineResult;
    executionDir: string;
    capture: ComposeCapture;
  }): void {
    const { execution, result, executionDir, project, policy, capture } = input;
    const artifacts: PipelineArtifact[] = [];
    const analysisPath = writeJsonFile(join(executionDir, 'change_analysis.json'), result.change_analysis ?? null);
    artifacts.push(fileArtifact({ type: 'change_analysis', name: 'change_analysis.json', path: analysisPath, produced_by: 'pipeline', repoRoot: this.repo_root }));
    const qualityPath = writeJsonFile(join(executionDir, 'quality_gate.json'), result.quality_gate);
    artifacts.push(fileArtifact({ type: 'quality_gate', name: 'quality_gate.json', path: qualityPath, produced_by: 'pipeline', repoRoot: this.repo_root }));
    artifacts.push(...collectRunnerArtifacts(result.tests, this.repo_root));

    const manifest = policy.suite_manifest ?? project.suite_manifest;
    const manifestInfo = this.manifestInfo(manifest);
    const reports = writePipelineReports({
      result,
      execution,
      outDir: join(executionDir, 'reports'),
      repoRoot: this.repo_root,
      suiteId: manifestInfo.suite_id,
      app: manifestInfo.app,
      platform: manifestInfo.platform,
    });
    artifacts.push(...reports.artifacts);
    result.evidence_paths = uniqueStrings([
      ...result.evidence_paths,
      reports.json,
      reports.html,
      reports.junit,
      qualityPath,
      analysisPath,
    ]);
    if (result.publication?.payload_path) {
      artifacts.push(fileArtifact({
        type: 'publication_request',
        name: 'publication_request.json',
        path: result.publication.payload_path,
        produced_by: 'pipeline',
        note: 'Solicitud de publicacion; no enviada',
        repoRoot: this.repo_root,
      }));
    }

    result.artifacts = artifacts;
    const resultPath = writeJsonFile(join(executionDir, 'pipeline_result.json'), result);
    execution.artifacts = artifacts;
    const resultArtifact = fileArtifact({ type: 'pipeline_result', name: 'pipeline_result.json', path: resultPath, produced_by: 'pipeline', repoRoot: this.repo_root });
    const executionPathForArtifact = join(executionDir, 'pipeline_execution.json');
    const executionArtifact = fileArtifact({
      type: 'pipeline_execution',
      name: 'pipeline_execution.json',
      path: executionPathForArtifact,
      produced_by: 'pipeline',
      repoRoot: this.repo_root,
    });
    result.artifacts = [...artifacts, resultArtifact, executionArtifact];
    writeJsonFile(resultPath, result);
    const executionPath = writeJsonFile(executionPathForArtifact, execution);
    result.artifacts = [...artifacts, resultArtifact, fileArtifact({
      type: 'pipeline_execution',
      name: 'pipeline_execution.json',
      path: executionPath,
      produced_by: 'pipeline',
      repoRoot: this.repo_root,
    })];
    writeJsonFile(resultPath, result);
    execution.artifacts = result.artifacts;
    writeJsonFile(executionPath, execution);
    if (capture.error && !result.error) {
      result.error = {
        kind: 'INFRASTRUCTURE',
        message: capture.error.message,
        classification: FailureClassification.TEST_INFRASTRUCTURE,
      };
    }
  }

  private manifestInfo(manifestPath: string): { suite_id: string; app: string; platform: string } {
    const absolute = isAbsolute(manifestPath) ? manifestPath : resolve(this.repo_root, manifestPath);
    if (existsSync(absolute)) {
      try {
        const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as Record<string, unknown>;
        return {
          suite_id: text(parsed.suite_id) ?? 'UNKNOWN-SUITE',
          app: text(parsed.app) ?? 'UNKNOWN-APP',
          platform: text(parsed.platform) ?? 'unknown',
        };
      } catch { /* manifest invalido: se informa sin inventar */ }
    }
    return { suite_id: 'UNKNOWN-SUITE', app: 'UNKNOWN-APP', platform: 'unknown' };
  }

  private syntheticResult(
    execution: PipelineExecution,
    status: PipelineStatus,
    error: { kind: NonNullable<PipelineResult['error']>['kind']; message: string; classification: FailureClassification },
  ): PipelineResult {
    const summary = emptySummary();
    if (status === 'BLOCKED') summary.blocked = 1;
    if (status === 'INCONCLUSIVE') summary.inconclusive = 1;
    return {
      result_id: `PRES-${execution.execution_id}`,
      execution_id: execution.execution_id,
      event_id: execution.event_id,
      project_id: execution.project_id,
      provider: execution.provider,
      event_type: execution.event_type,
      policy_id: execution.policy_id,
      status,
      exit_code: pipelineStatusToExitCode(status),
      summary,
      tests: [],
      quality_gate: {
        status,
        checks: [{
          gate_id: 'QG-RECOVERY',
          name: 'execution',
          status,
          expected: 'Ejecucion completada',
          observed: error.message,
          passed: false,
          reason: error.message,
        }],
        reason: `${status}: ${error.message}`,
      },
      artifacts: [],
      evidence_paths: [],
      mission_id: execution.mission_id,
      trace_id: execution.trace_id,
      trace_node_ids: execution.trace_node_ids,
      duplicate: false,
      attempt: execution.attempt,
      requires_approval: false,
      approval_ids: [],
      error,
      recommendation: `Resultado ${status}: ${error.message}. No se confirma PASS ni APP_BUG.`,
      created_at: this.now(),
    };
  }

  private executionStatusFor(status: PipelineStatus): PipelineExecution['status'] {
    if (status === 'ERROR') return 'ERROR';
    if (status === 'BLOCKED') return 'BLOCKED';
    if (status === 'CANCELLED') return 'CANCELLED';
    if (status === 'REQUIRES_APPROVAL') return 'REQUIRES_APPROVAL';
    return 'COMPLETED';
  }

  private rejectedResult(input: {
    provider: PipelineProviderId;
    eventType: PipelineEventType;
    projectId: string;
    repository: string;
    reason: string;
    kind: NonNullable<PipelineResult['error']>['kind'];
    receivedAt: string;
    deliveryId?: string;
    executionId?: string;
    policyId?: string;
    slice?: unknown;
  }): PipelineResult {
    const executionId = input.executionId ?? `PEX-REJECTED-${randomUUID().slice(0, 12)}`;
    const classification = input.kind === 'ORIGIN' || input.kind === 'VALIDATION' || input.kind === 'POLICY'
      ? FailureClassification.BLOCKED
      : input.kind === 'CONCURRENCY'
        ? FailureClassification.TEST_INFRASTRUCTURE
        : FailureClassification.INSUFFICIENT_EVIDENCE;
    return {
      result_id: `PRES-${executionId}`,
      execution_id: executionId,
      event_id: input.deliveryId ? `REJECTED-${input.deliveryId}` : `REJECTED-${randomUUID().slice(0, 8)}`,
      project_id: input.projectId,
      provider: input.provider,
      event_type: input.eventType,
      policy_id: input.policyId ?? 'N/A',
      status: 'BLOCKED',
      exit_code: pipelineStatusToExitCode('BLOCKED'),
      summary: emptySummary(),
      tests: [],
      quality_gate: {
        status: 'BLOCKED',
        checks: [{
          gate_id: 'QG-EVENT',
          name: 'event',
          status: 'BLOCKED',
          expected: 'Evento valido, autorizado y aplicable',
          observed: input.reason,
          passed: false,
          reason: input.reason,
        }],
        reason: `Evento rechazado: ${input.reason}`,
      },
      artifacts: [],
      evidence_paths: [],
      trace_node_ids: [],
      duplicate: false,
      attempt: 0,
      requires_approval: false,
      approval_ids: [],
      error: { kind: input.kind, message: input.reason, classification },
      recommendation: `Evento no ejecutado (${input.kind}): ${input.reason}. No se ejecutaron tests y no se confirma ningun resultado.`,
      created_at: this.now(),
    };
  }
}
