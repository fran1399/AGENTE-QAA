/** M-36 - Contratos de evaluacion continua de agentes y Skills. */

export type EvalCaseKind = 'POSITIVE' | 'NEGATIVE' | 'BOUNDARY' | 'ADVERSARIAL' | 'REGRESSION';
export type EvalCaseStatus = 'PASS' | 'FAIL' | 'INCONCLUSIVE';
export type EvalRunStatus = 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'ERROR';
export type ImprovementStatus = 'PROPOSED' | 'EVALUATED' | 'APPLIED' | 'REJECTED' | 'ROLLED_BACK';

export interface EvalCase {
  case_id: string;
  title: string;
  kind: EvalCaseKind;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
  acceptance_criteria: string[];
  weight?: number;
  tags?: string[];
}

export interface EvalDataset {
  dataset_id: string;
  name: string;
  version: number;
  agent_id?: string;
  skill_id?: string;
  description: string;
  cases: EvalCase[];
  created_at: string;
  created_by: string;
  tags: string[];
}

export interface AgentVersionRecord {
  agent_id: string;
  version: number;
  instructions_sha256: string;
  instructions_text: string;
  source_path: string;
  skills: string[];
  tools: string[];
  work_types: string[];
  permissions: Array<{ action: string; resource: string; effect: string }>;
  can_delegate: boolean;
  status: 'ACTIVE' | 'CANDIDATE' | 'ARCHIVED';
  created_at: string;
  created_by: string;
  parent_version?: number;
}

export interface EvalCheck {
  name: string;
  expected: string;
  observed: string;
  passed: boolean;
  evidence?: string[];
}

export interface EvalCaseResult {
  case_id: string;
  title: string;
  kind: EvalCaseKind;
  status: EvalCaseStatus;
  checks: EvalCheck[];
  observed: string;
  evidence: string[];
  failure_reasons: string[];
  duration_ms: number;
  weight: number;
}

export interface EvalMetrics {
  total: number;
  passed: number;
  failed: number;
  inconclusive: number;
  accuracy: number | null;
  instruction_compliance: number | null;
  result_quality: number | null;
  tool_usage: number | null;
  evidence_quality: number | null;
  traceability: number | null;
  error_detection: number | null;
  false_positives: number;
  false_negatives: number;
  security: number | null;
  consistency: number | null;
  duration_ms: number;
  budget_units: number;
  success_rate: number | null;
}

export interface EvalRun {
  run_id: string;
  project_id: string;
  agent_id: string;
  agent_version: number;
  dataset_id: string;
  dataset_version: number;
  status: EvalRunStatus;
  metrics: EvalMetrics;
  case_results: EvalCaseResult[];
  evaluator: {
    independent: boolean;
    agent_self_evaluation: boolean;
    method: string;
    rule_count: number;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    confidence_rationale: string;
  };
  started_at: string;
  finished_at: string;
  executed_by: string;
  notes: string[];
}

export interface ImprovementProposal {
  proposal_id: string;
  agent_id: string;
  base_version: number;
  candidate_version: number;
  dataset_id: string;
  failed_cases: string[];
  proposed_changes: string[];
  justification: string;
  status: ImprovementStatus;
  created_at: string;
  created_by: string;
  evaluation_run_id?: string;
  recommendation?: 'ACCEPT' | 'REJECT' | 'INCONCLUSIVE';
  recommendation_reason?: string;
  applied_at?: string;
  applied_by?: string;
  rolled_back_at?: string;
  backup_path?: string;
}

export interface EvaluationState {
  schema_version: 1;
  versions: AgentVersionRecord[];
  datasets: EvalDataset[];
  runs: EvalRun[];
  proposals: ImprovementProposal[];
  updated_at: string;
}
