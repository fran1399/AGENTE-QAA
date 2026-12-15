/**
 * M-30 - Integracion inteligente CI/CD.
 *
 * Contratos de la capa de pipeline. Esta capa NO es un segundo runner ni un
 * segundo orquestador: recibe eventos, valida origen/estructura, aplica una
 * politica, reutiliza M-22/M-26/M-27, evalua quality gates y persiste
 * resultados/artefactos con trazabilidad.
 *
 * Garantias:
 * - NO EVIDENCE = NO CONFIRMED RESULT.
 * - FAIL != APP_BUG.
 * - Los proveedores remotos no se marcan como verificados sin evidencia.
 * - Las acciones externas sensibles requieren aprobacion explicita.
 */

import type { ChangedFile, SelectionScope } from '../selection/selection-base.js';
import type { FailureClassification } from '../memory/memory-base.js';

export const PIPELINE_PROVIDER_IDS = ['github', 'gitlab', 'local'] as const;
export type PipelineProviderId = (typeof PIPELINE_PROVIDER_IDS)[number];

export const PIPELINE_READINESS = [
  'READY_LOCAL',
  'CONFIGURED',
  'PREPARED',
  'BLOCKED',
  'VERIFIED_REMOTE',
] as const;
export type PipelineReadiness = (typeof PIPELINE_READINESS)[number];

export const PIPELINE_EVENT_TYPES = [
  'PUSH',
  'PULL_REQUEST',
  'BRANCH_UPDATE',
  'FILES_CHANGED',
  'PIPELINE_STARTED',
  'PIPELINE_COMPLETED',
  'REGRESSION_REQUEST',
  'SMOKE_REQUEST',
  'SCHEDULE',
] as const;
export type PipelineEventType = (typeof PIPELINE_EVENT_TYPES)[number];

export const PIPELINE_REQUESTED_ACTIONS = [
  'RUN_SMOKE',
  'RUN_REGRESSION',
  'RUN_FULL',
  'RUN_MATRIX',
  'RUN_API',
  'RUN_ACCESSIBILITY',
  'RUN_VISUAL',
] as const;
export type PipelineRequestedAction = (typeof PIPELINE_REQUESTED_ACTIONS)[number];

export const PIPELINE_STATUSES = [
  'PASS',
  'FAIL',
  'BLOCKED',
  'ERROR',
  'INCONCLUSIVE',
  'REQUIRES_APPROVAL',
  'CANCELLED',
] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

export const PIPELINE_EXECUTION_STATUSES = [
  'RECEIVED',
  'VALIDATING',
  'BLOCKED',
  'PLANNING',
  'RUNNING',
  'EVALUATING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'ERROR',
  'INTERRUPTED',
  'REQUIRES_APPROVAL',
] as const;
export type PipelineExecutionStatus = (typeof PIPELINE_EXECUTION_STATUSES)[number];

export const PIPELINE_STRATEGIES = [
  'SMOKE',
  'SELECTIVE',
  'FULL_REGRESSION',
  'BROWSER_MATRIX',
  'API',
  'ACCESSIBILITY',
  'VISUAL',
  'SCHEDULED',
  'CUSTOM',
] as const;
export type PipelineStrategy = (typeof PIPELINE_STRATEGIES)[number];

export type PipelineFileChange = ChangedFile;

export interface PipelineOriginVerification {
  verified: boolean;
  method: 'HMAC_SHA256' | 'TOKEN' | 'LOCAL' | 'NONE';
  reason: string;
  checked_at: string;
}

export interface PipelineRawEvent {
  provider: PipelineProviderId | string;
  /** Cuerpo crudo (necesario para verificar HMAC). */
  body?: string;
  payload?: unknown;
  headers?: Record<string, string | undefined>;
  event_type?: string;
  delivery_id?: string;
  received_at?: string;
  /** Pista de proyecto cuando el payload no puede interpretarse aun. */
  project_id?: string;
}

export interface PipelineEventNormalization {
  event_id?: string;
  delivery_id?: string;
  event_type: PipelineEventType;
  project_id?: string;
  repository: string;
  ref: string | null;
  base_ref: string | null;
  head_sha: string | null;
  actor: string;
  requested_actions: PipelineRequestedAction[];
  changed_files: ChangedFile[];
  pull_request?: PipelinePullRequest;
  metadata: Record<string, unknown>;
  warnings: string[];
}

export interface PipelinePullRequest {
  number: number;
  title: string;
  url: string;
  author: string;
  head_ref: string;
  base_ref: string;
  head_sha: string;
}

export interface PipelineEvent {
  event_id: string;
  delivery_id: string;
  provider: PipelineProviderId;
  event_type: PipelineEventType;
  received_at: string;
  project_id: string;
  repository: string;
  ref: string | null;
  base_ref: string | null;
  head_sha: string | null;
  actor: string;
  origin_verified: boolean;
  origin_verification: PipelineOriginVerification;
  changed_files: ChangedFile[];
  requested_actions: PipelineRequestedAction[];
  pull_request?: PipelinePullRequest;
  metadata: Record<string, unknown>;
  correlation_id: string;
  dedup_key: string;
  payload_hash: string;
  warnings: string[];
}

export interface PipelineProviderDescriptor {
  provider_id: PipelineProviderId;
  display_name: string;
  readiness: PipelineReadiness;
  verified_remote: boolean;
  supported_events: PipelineEventType[];
  capabilities: string[];
  credential_env_vars: string[];
  required_config: string[];
  notes: string;
}

/**
 * Adaptador de proveedor. La verificacion de origen es local (HMAC/token);
 * `normalize` nunca realiza llamadas de red y no debe devolver credenciales.
 */
export interface PipelineProvider {
  readonly provider_id: PipelineProviderId;
  descriptor(): PipelineProviderDescriptor;
  verifyOrigin(raw: PipelineRawEvent): PipelineOriginVerification;
  normalize(raw: PipelineRawEvent): PipelineEventNormalization;
}

export interface PipelineTrigger {
  event_types: PipelineEventType[];
  branches?: string[];
  paths?: string[];
  requested_actions?: PipelineRequestedAction[];
}

export interface PipelineSelection {
  mode: 'AUTO' | 'FULL' | 'EXPLICIT';
  test_cases?: string[];
  browsers?: string[];
  max_cases?: number;
  reason: string;
}

export interface QualityGate {
  gate_id: string;
  name: string;
  required: boolean;
  max_failed: number;
  max_errors: number;
  max_blocked: number;
  max_inconclusive: number;
  min_passed: number;
  require_evidence: boolean;
  require_runner_artifacts: boolean;
  fail_on_inconclusive: boolean;
  fail_on_blocked: boolean;
  expected_tests?: number;
}

export const DEFAULT_QUALITY_GATE: QualityGate = {
  gate_id: 'QG-DEFAULT',
  name: 'Quality gate por defecto',
  required: true,
  max_failed: 0,
  max_errors: 0,
  max_blocked: 0,
  max_inconclusive: 0,
  min_passed: 1,
  require_evidence: true,
  require_runner_artifacts: false,
  fail_on_inconclusive: true,
  fail_on_blocked: true,
};

export interface PipelineRetryPolicy {
  max_attempts: number;
  retry_on: PipelineStatus[];
  delay_ms: number;
}

export interface PipelinePublicationPolicy {
  pr_comment: boolean;
  commit_status: boolean;
  artifact_upload: boolean;
  require_approval: boolean;
}

export interface PipelinePolicy {
  policy_id: string;
  name: string;
  enabled: boolean;
  strategy: PipelineStrategy;
  trigger: PipelineTrigger;
  selection: PipelineSelection;
  quality_gate: QualityGate;
  timeouts: {
    pipeline_ms: number;
    mission_ms: number;
  };
  retry: PipelineRetryPolicy;
  publication: PipelinePublicationPolicy;
  /** Suite/manifest propio de la politica; si falta se usa el del proyecto. */
  suite_manifest?: string;
  /** Universo de Test Cases de la politica; si falta se usa el del proyecto. */
  test_cases?: string[];
  /** Argumentos adicionales para el runner CLI (p. ej. --a11y). */
  runner_extra_args?: string[];
  risk_factors?: string[];
}

export interface PipelineProjectConfig {
  project_id: string;
  name?: string;
  repositories: string[];
  allowed_providers: PipelineProviderId[];
  allowed_events: PipelineEventType[];
  default_policy_id: string;
  policies: PipelinePolicy[];
  suite_manifest: string;
  all_test_cases: string[];
  runner?: {
    cwd?: string;
    python?: string;
    extra_args?: string[];
    timeout_ms?: number;
  };
  integration_configs?: Record<string, Record<string, unknown>>;
  /** Raiz estable para M-22/M-27 (memoria, historial, trazas). */
  compose_root?: string;
  authorized_actors?: string[];
  authorized_approvers?: string[];
  max_event_age_ms?: number;
  /** Si el evento no trae archivos, permite leerlos con git diff read-only. */
  use_git_diff?: boolean;
}

export interface PipelineTestResult {
  test_case_id: string;
  status: 'PASS' | 'FAIL' | 'ERROR' | 'BLOCKED' | 'SKIPPED';
  duration_ms: number;
  expected: string;
  observed: string;
  evidence: string[];
  evidence_count: number;
  error_message?: string;
  inconclusive: boolean;
  failure_classification?: FailureClassification;
  automation_id?: string | null;
  runner_artifacts?: {
    out_dir: string;
    run_id?: string;
    report_json?: string;
    report_html?: string;
    execution_trace?: string;
    summary_json?: string;
    preflight_record?: string;
    results_raw?: string;
    junit?: string;
    evidence_paths: string[];
  };
}

export interface PipelineArtifact {
  artifact_id: string;
  type:
    | 'pipeline_result'
    | 'pipeline_execution'
    | 'pipeline_report_json'
    | 'pipeline_report_html'
    | 'junit'
    | 'change_analysis'
    | 'quality_gate'
    | 'publication_request'
    | 'runner_report_json'
    | 'runner_report_html'
    | 'execution_trace'
    | 'summary'
    | 'preflight'
    | 'results_raw'
    | 'evidence';
  name: string;
  path: string;
  exists: boolean;
  size_bytes?: number;
  sha256?: string;
  produced_by: 'pipeline' | 'mission' | 'runner';
  note?: string;
}

export interface QualityGateCheck {
  gate_id: string;
  name: string;
  status: PipelineStatus;
  expected: string;
  observed: string;
  passed: boolean;
  reason: string;
}

export interface PipelineApproval {
  approval_id: string;
  execution_id: string;
  project_id: string;
  action: 'PUBLISH_PR_COMMENT' | 'PUBLISH_COMMIT_STATUS' | 'PUBLISH_ARTIFACT' | 'EXTERNAL_WRITE';
  scope: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  requested_by: string;
  approver: string | null;
  reason: string;
  created_at: string;
  resolved_at?: string;
  resolution_reason?: string;
}

export interface PipelineSummary {
  selected: number;
  executed: number;
  passed: number;
  failed: number;
  errors: number;
  blocked: number;
  inconclusive: number;
  skipped: number;
}

export interface PipelineChangeAnalysis {
  changed_files: ChangedFile[];
  source: 'git' | 'manual' | 'unavailable';
  warnings: string[];
  scope?: SelectionScope;
  confidence?: number;
  affected_components: string[];
  selected_tests: string[];
  excluded_tests: Array<{ test_case_id: string; reason: string }>;
  full_regression_recommended: boolean;
  justification: string;
}

export interface PipelineResult {
  result_id: string;
  execution_id: string;
  event_id: string;
  project_id: string;
  provider: PipelineProviderId;
  event_type: PipelineEventType;
  policy_id: string;
  status: PipelineStatus;
  exit_code: number;
  summary: PipelineSummary;
  tests: PipelineTestResult[];
  quality_gate: {
    status: PipelineStatus;
    checks: QualityGateCheck[];
    reason: string;
  };
  artifacts: PipelineArtifact[];
  evidence_paths: string[];
  change_analysis?: PipelineChangeAnalysis;
  mission_id?: string;
  trace_id?: string;
  trace_node_ids: string[];
  pull_request?: PipelinePullRequest;
  publication?: {
    status: 'NOT_REQUESTED' | 'PENDING_APPROVAL' | 'AUTHORIZED' | 'REJECTED' | 'NOT_PUBLISHED';
    payload_path?: string;
    published: boolean;
    note: string;
    approval_ids: string[];
  };
  duplicate: boolean;
  duplicate_of?: string;
  attempt: number;
  requires_approval: boolean;
  approval_ids: string[];
  error?: {
    kind: 'VALIDATION' | 'ORIGIN' | 'POLICY' | 'CONCURRENCY' | 'INFRASTRUCTURE' | 'TIMEOUT' | 'CANCELLED' | 'RECOVERY';
    message: string;
    classification: FailureClassification;
  };
  recommendation: string;
  created_at: string;
}

export interface PipelineExecution {
  execution_id: string;
  project_id: string;
  event_id: string;
  delivery_id: string;
  provider: PipelineProviderId;
  event_type: PipelineEventType;
  policy_id: string;
  attempt: number;
  status: PipelineExecutionStatus;
  started_at: string;
  ended_at?: string;
  updated_at: string;
  heartbeat_at: string;
  mission_id?: string;
  concurrency_key: string;
  retry_of?: string;
  duplicate_of?: string;
  cancellation_requested_at?: string;
  cancellation_reason?: string;
  trace_id?: string;
  trace_node_ids: string[];
  selected_tests: string[];
  summary?: PipelineSummary;
  result_status?: PipelineStatus;
  exit_code?: number;
  error?: string;
  artifacts: PipelineArtifact[];
  approval_ids: string[];
}

export interface PipelineExecutionHistoryEntry {
  execution_id: string;
  event_id: string;
  project_id: string;
  policy_id: string;
  attempt: number;
  status: PipelineExecutionStatus;
  result_status?: PipelineStatus;
  exit_code?: number;
  started_at: string;
  ended_at?: string;
  mission_id?: string;
  retry_of?: string;
  duplicate_of?: string;
  summary?: PipelineSummary;
}

export interface PipelineExecutionHistory {
  history_id: string;
  project_id: string;
  generated_at: string;
  total: number;
  entries: PipelineExecutionHistoryEntry[];
}

export interface PipelineStoredEvent {
  event_id: string;
  delivery_id: string;
  project_id: string;
  provider: PipelineProviderId;
  event_type: PipelineEventType;
  received_at: string;
  dedup_key: string;
  origin_verified: boolean;
  repository: string;
  ref: string | null;
  head_sha: string | null;
  actor: string;
  execution_id?: string;
  rejected_reason?: string;
  /** Evento normalizado persistido para reintentos auditables (sin payload crudo). */
  snapshot?: PipelineEvent;
}

export const PIPELINE_EXIT_CODES: Record<PipelineStatus, number> = {
  PASS: 0,
  FAIL: 1,
  ERROR: 2,
  BLOCKED: 3,
  INCONCLUSIVE: 4,
  REQUIRES_APPROVAL: 5,
  CANCELLED: 130,
};

export function pipelineStatusToExitCode(status: PipelineStatus): number {
  return PIPELINE_EXIT_CODES[status];
}

export function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((v): v is string => typeof v === 'string' && v.length > 0)));
}
