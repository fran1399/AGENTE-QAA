/**
 * M-26 — Contratos del Orquestador Autónomo.
 *
 * Esta capa NO reemplaza `qa-orchestrator.ts` (M-22..M-25) ni `QAComposition`
 * (M-27). Coordina misiones, tareas, agentes, skills, aprobaciones y memoria
 * usando esos motores como servicios inyectados.
 *
 * Reglas: NO EVIDENCE = NO CONFIRMED RESULT. FAIL != APP_BUG.
 */

export const MISSION_STATUSES = [
  'PENDING',
  'PLANNING',
  'READY',
  'RUNNING',
  'REVIEWING',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
  'REQUIRES_APPROVAL',
] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];

export const TASK_STATUSES = [
  'PENDING',
  'READY',
  'RUNNING',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
  'REQUIRES_APPROVAL',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type MissionPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type WorkType =
  | 'COORDINATION'
  | 'RISK'
  | 'DESIGN'
  | 'EXPLORATION'
  | 'TEST_DATA'
  | 'EXECUTION'
  | 'DIAGNOSIS'
  | 'REVIEW'
  | 'CONTRACT_VALIDATION'
  | 'INTEGRATION';

export interface ExecutionBudget {
  max_tasks: number;
  max_agents: number;
  max_retries_per_task: number;
  max_delegation_depth: number;
  max_duration_ms: number;
  /** Unidades genéricas de consumo observadas por el runtime (0 = no medido/no limitado). */
  max_resource_units: number;
}

export interface MissionDependency {
  from_task_id: string;
  to_task_id: string;
  kind: 'BLOCKS' | 'INFORMS';
  reason: string;
}

export interface SkillAssignment {
  skill_id: string;
  reason: string;
  source: 'OPENCODE' | 'RUNTIME';
}

export interface AgentAssignment {
  agent_id: string;
  work_type: WorkType;
  reason: string;
  skills: SkillAssignment[];
  allowed_tools: string[];
  delegated_by: string | null;
  delegation_depth: number;
  capabilities: string[];
  /** false = no se encontró evidencia de permisos/capacidades suficientes. */
  capability_verified: boolean;
}

export interface MissionTask {
  task_id: string;
  mission_id: string;
  objective: string;
  work_type: WorkType;
  status: TaskStatus;
  assigned_agent: AgentAssignment | null;
  inputs: Record<string, unknown>;
  expected_results: string[];
  acceptance_criteria: string[];
  required_evidence: string[];
  resource_locks: string[];
  execution_limit_ms: number;
  max_attempts: number;
  attempts: number;
  delegation_depth: number;
  depends_on: string[];
  result: TaskExecutionResult | null;
  decided_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskEvidence {
  evidence_id: string;
  type: 'LOG' | 'SCREENSHOT' | 'TRACE' | 'CONTEXT' | 'REPORT';
  path_or_reference: string;
  summary: string;
  exists_on_disk: boolean;
  produced_by_execution: boolean;
}

export interface TaskExecutionResult {
  status: 'SUCCESS' | 'FAIL' | 'BLOCKED' | 'INSUFFICIENT_EVIDENCE';
  observed: string;
  evidence: TaskEvidence[];
  failure_classification?: 'APP_BUG' | 'TEST_DATA' | 'TEST_INFRASTRUCTURE' | 'BLOCKED' | 'INSUFFICIENT_EVIDENCE';
  resource_units: number;
  duration_ms: number;
  tool_invoked?: string;
  tool_succeeded?: boolean;
  result_obtained?: boolean;
  result_validated?: boolean;
  trace_node_ids?: string[];
}

export interface DecisionRecord {
  decision_id: string;
  mission_id: string;
  task_id?: string;
  kind: 'PLAN' | 'ASSIGN' | 'RETRY' | 'REPLAN' | 'DELEGATE' | 'BLOCK' | 'APPROVAL' | 'CONSOLIDATE' | 'SUPERVISE';
  reason: string;
  context: Record<string, unknown>;
  decided_by: string;
  created_at: string;
}

export type ApprovalAction =
  | 'EXTERNAL_INCIDENT_WRITE'
  | 'JIRA_XRAY_WRITE'
  | 'PUBLISH_RESULTS'
  | 'DELETE_INFORMATION'
  | 'SENSITIVE_CONFIG'
  | 'CREDENTIAL_ACCESS'
  | 'IRREVERSIBLE_EXTERNAL_ACTION'
  | 'COMMIT_PUSH_TAG_RELEASE';

export interface ApprovalRequest {
  approval_id: string;
  mission_id: string;
  task_id?: string;
  action: ApprovalAction;
  reason: string;
  requested_by: string;
  project_id: string;
  scope: string;
  risk: MissionPriority;
  approver: string | null;
  approved: boolean;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  created_at: string;
  resolved_at?: string;
  resolution_reason?: string;
}

export interface MissionEvidence {
  evidence_id: string;
  type: TaskEvidence['type'];
  path_or_reference: string;
  summary: string;
  linked_task_ids: string[];
  linked_trace_node_ids: string[];
  confirmed: boolean;
}

export interface MissionStateTransition {
  from: MissionStatus;
  to: MissionStatus;
  reason: string;
  at: string;
  actor: string;
}

export interface Mission {
  mission_id: string;
  project_id: string;
  objective: string;
  context: Record<string, unknown>;
  status: MissionStatus;
  priority: MissionPriority;
  budget: ExecutionBudget;
  plan: {
    tasks: MissionTask[];
    dependencies: MissionDependency[];
    created_at: string;
  };
  assigned_agents: AgentAssignment[];
  skills: SkillAssignment[];
  decisions: DecisionRecord[];
  approvals: ApprovalRequest[];
  results: Record<string, TaskExecutionResult>;
  evidence: MissionEvidence[];
  state_history: MissionStateTransition[];
  trace_node_ids: string[];
  resource_units_used: number;
  created_at: string;
  updated_at: string;
  started_at?: string;
  finished_at?: string;
}

export interface MissionResult {
  mission_id: string;
  project_id: string;
  objective: string;
  status: MissionStatus;
  conclusion: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  completed_tasks: string[];
  failed_tasks: string[];
  blocked_tasks: string[];
  requires_approval: string[];
  evidence: MissionEvidence[];
  decisions: DecisionRecord[];
  trace_node_ids: string[];
  eval_summary: {
    evaluated_agents: number;
    observations: number;
    reports: Array<{ agent_id: string; scenario_id: string; confidence: string; reliability_score?: number }>;
  };
  started_at: string;
  finished_at: string;
}

export interface MissionInput {
  project_id: string;
  objective: string;
  context?: Record<string, unknown>;
  priority?: MissionPriority;
  budget?: Partial<ExecutionBudget>;
  /** Tareas explícitas opcionales; si se omiten, el planificador genera un plan estándar. */
  tasks?: Array<{
    task_id?: string;
    objective: string;
    work_type: WorkType;
    inputs?: Record<string, unknown>;
    expected_results?: string[];
    acceptance_criteria?: string[];
    required_evidence?: string[];
    resource_locks?: string[];
    depends_on?: string[];
    execution_limit_ms?: number;
    sensitive_action?: ApprovalAction;
  }>;
}

export const DEFAULT_BUDGET: ExecutionBudget = {
  max_tasks: 12,
  max_agents: 8,
  max_retries_per_task: 1,
  max_delegation_depth: 2,
  max_duration_ms: 120_000,
  max_resource_units: 200,
};

export function isTerminalMissionStatus(status: MissionStatus): boolean {
  return status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELLED' || status === 'BLOCKED';
}
