// M-28 — Intelligent QA Automation Generation contracts.
//
// Extends M-20 (automation registry/generator) without replacing it.
// Reuses: M-20 AutomationRegistry/Automation, M-21 TraceStore, M-12/M-19 memory,
// M-22 selection, M-23 metrics, M-24 diagnosis, M-26 orchestrator, M-27 compose/runner.
//
// Guarantees: NO EVIDENCE = NO CONFIRMED RESULT. FAIL != APP_BUG.
// A generated automation is not production-ready until validated and approved.

export const AUTOMATION_ARTIFACT_STATES = [
  'DRAFT',
  'GENERATED',
  'VALIDATING',
  'VALIDATED',
  'REJECTED',
  'READY',
  'DEPRECATED',
  'BLOCKED',
] as const;
export type AutomationArtifactState = (typeof AUTOMATION_ARTIFACT_STATES)[number];

export type AutomationSourceKind =
  | 'REQUIREMENT'
  | 'USER_STORY'
  | 'ACCEPTANCE_CRITERION'
  | 'MANUAL_TEST_CASE'
  | 'EXISTING_SUITE'
  | 'PREVIOUS_EXECUTION'
  | 'CONFIRMED_DEFECT'
  | 'CODE_CHANGE'
  | 'REPETITIVE_PATTERN'
  | 'EXISTING_AUTOMATION';

export type AutomationOpportunityKind =
  | 'AUTOMATABLE'
  | 'ALREADY_AUTOMATED'
  | 'REQUIRES_ADDITIONAL_DATA'
  | 'REQUIRES_HUMAN_INTERVENTION'
  | 'NOT_AUTOMATABLE_WITH_CURRENT_CAPABILITIES';

export interface AutomationOpportunityInput {
  requirement_id?: string;
  story_id?: string;
  acceptance_criterion_id?: string;
  test_case_id?: string;
  suite_id?: string;
  execution_id?: string;
  defect_id?: string;
  change_ref?: string;
  pattern_ref?: string;
  existing_automation_id?: string;
  title: string;
  description: string;
  expected_behavior?: string;
  source_kind: AutomationSourceKind;
  platform?: 'web' | 'pwa' | 'api' | 'hybrid' | 'native' | 'static';
  tags?: string[];
}

export interface AutomationOpportunity {
  opportunity_id: string;
  project_id: string;
  kind: AutomationOpportunityKind;
  title: string;
  description: string;
  source_kind: AutomationSourceKind;
  source_refs: Record<string, string>;
  related_test_case_ids: string[];
  related_requirement_ids: string[];
  related_automation_ids: string[];
  automatable: boolean;
  requires_additional_data: boolean;
  requires_human_intervention: boolean;
  blockers: string[];
  rationale: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  discovered_at: string;
}

export interface AutomationDesignStep {
  step_id: string;
  order: number;
  action: string;
  target?: string;
  value?: string;
  assertion?: string;
  notes?: string;
}

export interface AutomationDesign {
  design_id: string;
  project_id: string;
  opportunity_id: string;
  automation_id: string;
  version: number;
  objective: string;
  requirement_ids: string[];
  test_case_ids: string[];
  preconditions: string[];
  required_data: string[];
  steps: AutomationDesignStep[];
  actions: string[];
  expected_results: string[];
  verifications: string[];
  required_evidence: string[];
  risks: string[];
  dependencies: string[];
  acceptance_criteria: string[];
  cleanup_strategy: string[];
  execution_conditions: string[];
  platform: 'web' | 'pwa' | 'api';
  adapter: 'playwright' | 'api' | 'contract';
  status: 'DRAFT' | 'APPROVED' | 'REJECTED';
  created_at: string;
  updated_at: string;
}

export interface AutomationArtifactFile {
  kind: 'PLAYWRIGHT_SPEC' | 'RUNNER_MANIFEST' | 'METADATA_JSON' | 'OTHER';
  relative_path: string;
  content: string;
  checksum_sha256: string;
}

export interface AutomationArtifact {
  automation_id: string;
  project_id: string;
  version: number;
  state: AutomationArtifactState;
  objective: string;
  origin: {
    opportunity_id: string;
    design_id: string;
    source_kind: AutomationSourceKind;
    source_refs: Record<string, string>;
  };
  requirement_ids: string[];
  test_case_ids: string[];
  parameters: Record<string, unknown>;
  required_data: string[];
  dependencies: string[];
  steps: AutomationDesignStep[];
  validations: string[];
  expected_evidence: string[];
  compatibility: {
    platform: 'web' | 'pwa' | 'api';
    adapter: 'playwright' | 'api' | 'contract';
    runner: 'm03-playwright-cli';
    requires_browser?: string[];
  };
  files: AutomationArtifactFile[];
  history: AutomationVersion[];
  created_at: string;
  updated_at: string;
  approved_by?: string;
  approved_at?: string;
  blocked_reason?: string;
  rejection_reason?: string;
}

export interface AutomationVersion {
  version: number;
  state: AutomationArtifactState;
  created_at: string;
  summary: string;
  artifact_snapshot_ref?: string;
}

export interface AutomationValidationIssue {
  code: string;
  severity: 'ERROR' | 'WARNING';
  field?: string;
  message: string;
}

export interface AutomationValidation {
  validation_id: string;
  automation_id: string;
  version: number;
  project_id: string;
  state: 'VALIDATING' | 'VALIDATED' | 'REJECTED';
  checks: {
    structure: boolean;
    syntax: boolean;
    typing: boolean;
    contracts: boolean;
    references: boolean;
    dependencies: boolean;
    parameters: boolean;
    data: boolean;
    preconditions: boolean;
    expected_results: boolean;
    evidence: boolean;
    runner_compatibility: boolean;
  };
  issues: AutomationValidationIssue[];
  validated_at: string;
  validator: string;
}

export interface AutomationExecutionRecord {
  execution_id: string;
  automation_id: string;
  version: number;
  project_id: string;
  test_case_id: string;
  status: 'PASS' | 'FAIL' | 'ERROR' | 'BLOCKED' | 'SKIPPED';
  executed_at: string;
  duration_ms: number;
  evidence_paths: string[];
  runner_artifacts?: Record<string, string | string[] | undefined>;
  diagnosis_category?: string;
  notes?: string;
}

export interface AutomationMaintenanceIssue {
  issue_id: string;
  automation_id: string;
  version: number;
  kind:
    | 'OBSOLETE'
    | 'UNSTABLE_SELECTOR'
    | 'BROKEN_DEPENDENCY'
    | 'INCOMPATIBLE_CHANGE'
    | 'DUPLICATE'
    | 'MISSING_COVERAGE'
    | 'RECURRING_FAILURE';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  description: string;
  recommendation: string;
  detected_at: string;
}

export interface AutomationMaintenance {
  maintenance_id: string;
  project_id: string;
  automation_id: string;
  version: number;
  issues: AutomationMaintenanceIssue[];
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DEFERRED';
  updated_at: string;
}

export interface AutomationRecommendation {
  recommendation_id: string;
  project_id: string;
  kind: 'REUSE' | 'GENERATE' | 'UPDATE' | 'DEPRECATE' | 'BLOCK' | 'HUMAN_REVIEW';
  automation_id?: string;
  opportunity_id?: string;
  reason: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  created_at: string;
}

export interface M28ProjectState {
  opportunities: AutomationOpportunity[];
  designs: AutomationDesign[];
  artifacts: AutomationArtifact[];
  validations: AutomationValidation[];
  executions: AutomationExecutionRecord[];
  maintenance: AutomationMaintenance[];
  recommendations: AutomationRecommendation[];
}
