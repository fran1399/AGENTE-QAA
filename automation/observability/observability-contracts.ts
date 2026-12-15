/**
 * M-29 — Observabilidad, métricas y monitoreo continuo del ecosistema QA.
 * Contratos base. Reutiliza M-12/M-18/M-19/M-21/M-23/M-26; no duplica stores.
 * Garantías: NO EVIDENCE = NO CONFIRMED RESULT. FAIL != APP_BUG. Sin secretos.
 */

export type ObservabilitySeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type HealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'BLOCKED' | 'UNKNOWN';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISMISSED' | 'SUPPRESSED';
export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export const M29_EVENT_TYPES = [
  'MISSION_CREATED','MISSION_PLANNED','MISSION_STARTED','MISSION_BLOCKED','MISSION_COMPLETED','MISSION_FAILED',
  'TASK_ASSIGNED','AGENT_STARTED','AGENT_FINISHED','SKILL_USED',
  'AUTOMATION_GENERATED','AUTOMATION_VALIDATED','EXECUTION_STARTED','EXECUTION_FINISHED',
  'CASE_PASS','CASE_FAIL','INFRA_ERROR','EVIDENCE_GENERATED',
  'APPROVAL_REQUESTED','APPROVAL_GRANTED','APPROVAL_REJECTED',
  'INTEGRATION_VERIFIED','INTEGRATION_BLOCKED','RETRY','REPLAN'
] as const;
export type M29EventType = typeof M29_EVENT_TYPES[number];

export interface ObservabilityEvent {
  event_id: string;
  event_type: M29EventType | string;
  timestamp: string;
  project_id: string;
  mission_id?: string;
  task_id?: string;
  execution_id?: string;
  agent_id?: string;
  automation_id?: string;
  source: string;
  severity: ObservabilitySeverity;
  status?: string;
  metadata?: Record<string, unknown>;
  correlation_id?: string;
  trace_id?: string;
}

export interface EventQuery {
  project_id: string;
  event_type?: string | string[];
  mission_id?: string;
  agent_id?: string;
  automation_id?: string;
  execution_id?: string;
  correlation_id?: string;
  trace_id?: string;
  severity?: ObservabilitySeverity | ObservabilitySeverity[];
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface MetricEvidenceRef {
  kind: 'event' | 'trace' | 'memory' | 'execution' | 'report' | 'health';
  ref: string;
}

export interface QualityMetricsSnapshot {
  project_id: string;
  scope: 'project' | 'mission' | 'suite' | 'automation' | 'agent';
  scope_id?: string;
  period?: { since?: string; until?: string };
  executions: number;
  cases: number;
  pass: number;
  fail: number;
  error: number;
  blocked: number;
  skipped: number;
  duration_ms_total: number;
  duration_ms_avg: number;
  duration_ms_p50?: number;
  duration_ms_p95?: number;
  success_rate: number;
  failure_rate: number;
  blocked_rate: number;
  automation_rate?: number;
  requirement_coverage?: number;
  case_coverage?: number;
  evidence_coverage?: number;
  unconfirmed_results: number;
  breakdown: {
    functional_failures: number;
    infrastructure_failures: number;
    insufficient_data: number;
    inconclusive: number;
    not_validated: number;
  };
  evidence: MetricEvidenceRef[];
  calculated_at: string;
  confidence: ConfidenceLevel;
  notes: string[];
}

export interface AgentMetricsSnapshot {
  project_id: string;
  agent_id: string;
  period?: { since?: string; until?: string };
  tasks_assigned: number;
  tasks_completed: number;
  tasks_failed: number;
  tasks_blocked: number;
  avg_duration_ms: number;
  retries: number;
  delegations: number;
  corrections: number;
  reviewed_results: number;
  rejected_results: number;
  valid_evidence_results: number;
  compliance_rate: number;
  skills_used: Record<string, number>;
  complexity_context: { avg_task_complexity?: number; external_blockers: number; tool_unavailable: number };
  evidence: MetricEvidenceRef[];
  calculated_at: string;
  confidence: ConfidenceLevel;
  notes: string[];
}

export interface AutomationMetricsSnapshot {
  project_id: string;
  automation_id?: string;
  period?: { since?: string; until?: string };
  available: number;
  active: number;
  obsolete: number;
  executions: number;
  success_rate: number;
  failure_rate: number;
  avg_duration_ms: number;
  stability_score?: number;
  flakiness: 'CONFIRMED_FLAKY' | 'SUSPECTED_INSTABILITY' | 'INFRA_ERROR' | 'FUNCTIONAL_FAIL' | 'INSUFFICIENT_DATA' | 'STABLE' | 'INCONCLUSIVE';
  recent_changes: number;
  reuse_count: number;
  coverage?: number;
  maintenance_required: boolean;
  evidence: MetricEvidenceRef[];
  calculated_at: string;
  confidence: ConfidenceLevel;
  notes: string[];
}

export interface FlakinessAnalysisResult {
  project_id: string;
  test_case_id: string;
  classification: AutomationMetricsSnapshot['flakiness'];
  observations: number;
  min_observations: number;
  success_rate: number;
  infra_rate: number;
  variability_ms?: number;
  browser_variance?: Record<string, number>;
  evidence: MetricEvidenceRef[];
  confidence: ConfidenceLevel;
  reason: string;
  calculated_at: string;
}

export interface HealthCheckResult {
  check_id: string;
  project_id: string;
  component: string;
  status: HealthStatus;
  severity: ObservabilitySeverity;
  observation: string;
  evidence: MetricEvidenceRef[];
  timestamp: string;
  recommendation: string;
  details?: Record<string, unknown>;
}

export interface AlertRecord {
  alert_id: string;
  dedup_key: string;
  type: string;
  severity: ObservabilitySeverity;
  project_id: string;
  source: string;
  description: string;
  evidence: MetricEvidenceRef[];
  created_at: string;
  updated_at: string;
  status: AlertStatus;
  recommendation: string;
  history: Array<{ at: string; status: AlertStatus; note: string; actor?: string }>;
  occurrence_count: number;
  /** M-35: agrupacion y correlacion sin crear otro store. */
  group_key?: string;
  owner?: string | null;
  last_seen_at?: string;
  rule_id?: string;
  correlation?: {
    mission_id?: string;
    execution_id?: string;
    trace_id?: string;
    event_ids?: string[];
  };
  actions?: string[];
}

export interface AlertRule {
  rule_id: string;
  type: string;
  enabled: boolean;
  severity: ObservabilitySeverity;
  description: string;
  threshold?: number;
  window_minutes?: number;
  dedup_window_minutes?: number;
  /** M-35: alcance y configuracion persistente por proyecto. */
  project_id?: string;
  cooldown_minutes?: number;
  channels?: string[];
  recipients?: string[];
  actions?: string[];
  condition?: Record<string, unknown>;
}

export interface TrendPoint {
  period: string;
  metrics: Record<string, number>;
}

export interface TrendAnalysis {
  project_id: string;
  period: { since: string; until: string; granularity: 'day' | 'week' };
  points: TrendPoint[];
  findings: Array<{
    kind: 'RECURRENT_PROBLEM' | 'REGRESSION' | 'NEGATIVE_TREND' | 'IMPROVEMENT' | 'MAINTENANCE' | 'AGENT_REVIEW' | 'LOW_STABILITY' | 'RISK_INCREASING';
    summary: string;
    evidence: MetricEvidenceRef[];
    confidence: ConfidenceLevel;
    observed: boolean; // true=fact observed, false=inference
  }>;
  calculated_at: string;
}

export interface RecommendationRecord {
  recommendation_id: string;
  project_id: string;
  type: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  confidence: ConfidenceLevel;
  scope: string;
  reason: string;
  evidence: MetricEvidenceRef[];
  source: string;
  created_at: string;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'DONE';
}

export interface ObservabilityRetentionPolicy {
  max_events_per_project: number;
  max_alerts_per_project: number;
  max_days?: number;
}

export const DEFAULT_RETENTION: ObservabilityRetentionPolicy = {
  max_events_per_project: 5000,
  max_alerts_per_project: 1000,
  max_days: 90,
};
