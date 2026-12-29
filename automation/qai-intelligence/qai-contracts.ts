/**
 * M-49 — Contratos de Inteligencia QA (QANTERA / AGENTE-QAA).
 *
 * Contratos unificados para el motor de inteligencia QA. Reutiliza M-12 (memoria),
 * M-18 (evals), M-19 (conocimiento), M-22 (selección), M-24 (diagnóstico),
 * M-26 (orquestación), M-28 (automatización), M-29 (observabilidad) y M-36
 * (evals calidad). No crea motores paralelos ni duplica lógica existente.
 *
 * Principios rectores:
 *  - NO EVIDENCE = NO CONFIRMED RESULT.
 *  - FAIL != APP_BUG.
 *  - Toda conclusión separa expected / observed / evidence / conclusion / confidence.
 *  - Las decisiones probabilísticas (heurísticas) nunca se presentan como hechos comprobados.
 *  - El conocimiento se rige por M-19 (CONFIRMED / INFERRED / PENDING_VALIDATION).
 *  - Aislamiento por tenant/proyecto (M-47).
 */

import type { AgentCapability } from '../orchestration/agent-selector.js';
import type { AgentRegistry } from '../orchestration/agent-selector.js';
import type {
  AgentEvals,
  ExecutionHistoryEntry,
  FailureClassification,
  MemoryContext,
  TestPriority,
} from '../memory/memory-base.js';
import type { KnowledgeEntry } from '../memory/knowledge.js';
import type { SelectionResult } from '../selection/selection-base.js';
import type { ChangeImpactAnalyzer } from '../selection/impact-analyzer.js';
import type { DiagnosisResult, DiagnosisCategory } from '../diagnosis/diagnosis-base.js';
import type { FailureDiagnoser } from '../diagnosis/failure-diagnoser.js';
import type { AlertRecord } from '../observability/observability-contracts.js';
import type { TrendAnalysis } from '../observability/observability-contracts.js';
import type { QualityMetricsSnapshot } from '../observability/observability-contracts.js';
import type { RecommendationEngine } from '../observability/recommendation-engine.js';
import type { AutomationArtifactGenerator } from '../automation/m28-generator.js';

/** Versión del contrato de inteligencia QA. */
export const QAI_CONTRACT_VERSION = '1.0.0';

/** Etapas del flujo de inteligencia QA (M-49 §4). */
export type QAIStage =
  | 'requirements_ingestion'
  | 'acceptance_criteria_interpretation'
  | 'impact_analysis'
  | 'risk_identification'
  | 'coverage_planning'
  | 'test_case_design'
  | 'agent_and_skill_selection'
  | 'test_data_preparation'
  | 'test_selection'
  | 'execution'
  | 'result_analysis'
  | 'diagnosis'
  | 'recommendations'
  | 'validated_learning';

/** Estado de una misión de inteligencia QA. */
export type QAIStageStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'BLOCKED'
  | 'REQUIRES_HUMAN_REVIEW'
  | 'FAILED';

/** Nivel de confianza de una conclusión de inteligencia. */
export type QAIConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

/** Resultado de una etapa de inteligencia QA. */
export interface QAIStageResult {
  stage: QAIStage;
  status: QAIStageStatus;
  confidence: QAIConfidence;
  evidence_refs: string[];
  conclusion: string;
  rationale: string;
  next_stage?: QAIStage;
  requires_human_review: boolean;
  artifacts: Array<{ kind: string; ref: string; summary: string }>;
}

/** Misión de inteligencia QA (único camino de ejecución, no duplica M-26). */
export interface QAIMission {
  mission_id: string;
  project_id: string;
  organization_id?: string;
  team_id?: string;
  objective: string;
  profile: 'exploratory' | 'regression' | 'smoke' | 'risk_based' | 'full';
  stages: QAIStageResult[];
  current_stage: QAIStage | null;
  overall_status: QAIStageStatus;
  overall_confidence: QAIConfidence;
  created_at: string;
  updated_at: string;
  artifacts: Array<{ kind: string; ref: string; summary: string }>;
  tenant_scope: 'GLOBAL' | 'ORGANIZATION' | 'TEAM' | 'PROJECT';
}

/** Requisito de entrada para la ingeniería de pruebas. */
export interface QAIRequirement {
  requirement_id: string;
  project_id: string;
  title: string;
  description: string;
  acceptance_criteria: string[];
  source: 'user_story' | 'requirement_document' | 'acceptance_criterion' | 'defect' | 'manual';
  is_ambiguous: boolean;
  is_verifiable: boolean;
  contradictions: string[];
  missing_information: string[];
  functional_risks: string[];
  discovered_at: string;
  evidence_refs: string[];
}

/** Caso de prueba generado (estado GENERATED, no confirmado automáticamente). */
export interface QAIGeneratedTestCase {
  test_case_id: string;
  project_id: string;
  requirement_id: string;
  title: string;
  objective: string;
  steps: string[];
  expected_result: string;
  preconditions: string[];
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  risk_score: number; // 0.0 - 1.0, heurístico, no probabilidad estadística
  risk_factors: string[];
  status: 'GENERATED' | 'REVIEWED' | 'APPROVED' | 'REJECTED' | 'OBSOLETE';
  coverage_of: string[]; // IDs de requisitos/criterios de aceptación cubiertos
  evidence_refs: string[];
  generated_at: string;
  reviewed_by?: string;
  reviewed_at?: string;
  review_decision?: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  review_note?: string;
}

/** Resultado de análisis de impacto y riesgo. */
export interface QAIRiskImpactAnalysis {
  analysis_id: string;
  project_id: string;
  changed_files: string[];
  affected_components: string[];
  affected_test_cases: string[];
  risk_factors: Array<{
    factor: string;
    weight: number; // 0.0 - 1.0
    justification: string;
    evidence_refs: string[];
  }>;
  prioritized_test_cases: Array<{
    test_case_id: string;
    priority_score: number; // 0.0 - 1.0
    justification: string;
    execution_order: number;
  }>;
  coverage_gaps: Array<{
    area: string;
    missing_coverage: string[];
    recommendation: string;
  }>;
  regression_recommended: boolean;
  regression_scope: 'FULL' | 'SELECTED' | 'SMOKE';
  confidence: QAIConfidence;
  created_at: string;
}

/** Resultado de diagnóstico de fallo. */
export interface QAIDiagnosisResult {
  diagnosis_id: string;
  project_id: string;
  execution_id: string;
  test_case_id: string;
  symptom: string;
  probable_cause: string;
  evidence: string[];
  hypothesis: string;
  confidence: QAIConfidence;
  classification: FailureClassification; // reutiliza M-24
  is_app_bug: boolean; // nunca true sin evidencia suficiente
  next_experiment: string;
  requires_human_review: boolean;
  created_at: string;
}

/** Resultado de evaluación (Eval) reproducible. */
export interface QAIEvaluationResult {
  evaluation_id: string;
  project_id: string;
  scenario_id: string;
  model_or_agent: string;
  dataset_id: string;
  metrics: Record<string, number>;
  findings: Array<{ type: string; detail: string; confidence: QAIConfidence }>;
  reproducibility_score: number; // 0.0 - 1.0
  statistical_significance: boolean; // false si no hay validación estadística
  notes: string[];
  created_at: string;
}

/** Recomendación de inteligencia QA. */
export interface QAIRecommendation {
  recommendation_id: string;
  project_id: string;
  type: 'TEST_SELECTION' | 'AGENT_ASSIGNMENT' | 'RISK_MITIGATION' | 'COVERAGE_GAP' | 'DIAGNOSIS' | 'LEARNING';
  title: string;
  description: string;
  rationale: string;
  confidence: QAIConfidence;
  evidence_refs: string[];
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'CORRECTED' | 'SUPERSEDED';
  decided_by?: string;
  decided_at?: string;
  correction_note?: string;
  created_at: string;
}

/** Resultado de aprendizaje validado (conocimiento confirmado). */
export interface QAILearningResult {
  learning_id: string;
  project_id: string;
  organization_id?: string;
  team_id?: string;
  source_execution_id: string;
  source_test_case_id: string;
  knowledge_entry_id: string; // referencia a M-19 KnowledgeEntry
  status: 'CONFIRMED' | 'INFERRED' | 'PENDING_VALIDATION' | 'INVALIDATED';
  what_was_learned: string;
  evidence: string[];
  counter_evidence: string[];
  invalidation_reason?: string;
  created_at: string;
  invalidated_at?: string;
}

/** Resultado de validación de contrato de inteligencia. */
export interface QAIContractValidation {
  component_id: string;
  contract_version: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** Error de inteligencia QA. */
export class QAIError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'BLOCKED' | 'INSUFFICIENT_EVIDENCE' | 'PROVIDER_UNAVAILABLE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'QAIError';
  }
}

/** Contexto de ejecución de inteligencia (hereda de M-26 SelectionContext conceptos). */
export interface QAIExecutionContext {
  mission_id: string;
  project_id: string;
  user_id: string;
  organization_id?: string;
  team_id?: string;
  budget: {
    max_tasks: number;
    max_duration_ms: number;
    max_cost_units: number;
  };
  permissions: string[];
  requires_human_approval_for: string[]; // acciones que requieren aprobación M-34
}

/** Resultado de ejecución de una etapa de inteligencia. */
export interface QAIStageExecutionResult {
  stage: QAIStage;
  success: boolean;
  result: QAIStageResult | null;
  error?: string;
  duration_ms: number;
  evidence_refs: string[];
}

/** Flujo completo de inteligencia QA (resultado consolidado). */
export interface QAIFlowResult {
  mission_id: string;
  project_id: string;
  stages_executed: QAIStageExecutionResult[];
  overall_success: boolean;
  overall_confidence: QAIConfidence;
  generated_test_cases: QAIGeneratedTestCase[];
  risk_impact_analysis: QAIRiskImpactAnalysis | null;
  diagnosis: QAIDiagnosisResult | null;
  recommendations: QAIRecommendation[];
  learning: QAILearningResult | null;
  artifacts: Array<{ kind: string; ref: string; summary: string }>;
  created_at: string;
  completed_at?: string;
}

/** Opciones para construir el motor de inteligencia QA. */
export interface QAIIntelligenceEngineOptions {
  project_id: string;
  organization_id?: string;
  team_id?: string;
  user_id: string;
  /** Referencias opcionales a los servicios existentes (no crea nuevos). */
  knowledge_base?: {
    learn: (input: { category: string; key: string; value: Record<string, unknown>; status: 'CONFIRMED' | 'INFERRED' | 'PENDING_VALIDATION'; source: string; evidence_ids?: string[]; related_test_cases?: string[] }) => KnowledgeEntry;
    getConfirmed: (projectId: string) => KnowledgeEntry[];
    getPendingValidation: (projectId: string) => KnowledgeEntry[];
    detectConflicts: (projectId: string) => Array<{ key: string; statuses: ('CONFIRMED' | 'INFERRED' | 'PENDING_VALIDATION')[] }>;
  };
  evaluator?: {
    evaluateScenario: (agentId: string, scenario: { scenario_id: string; kind: 'NORMAL' | 'BOUNDARY' | 'ADVERSARIAL'; expected: Record<string, unknown>; observations: ExecutionHistoryEntry[] }) => {
      agent_id: string;
      evaluated_at: string;
      scenario_id: string;
      metrics: Record<string, number>;
      findings: Array<{ type: string; detail: string; confidence: QAIConfidence }>;
      reproducibility_score: number;
      statistical_significance: boolean;
      notes: string[];
    };
  };
  observer?: (event: {
    project_id: string;
    event_type: string;
    severity: 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    status: string;
    metadata: Record<string, unknown>;
  }) => void;
  /** M-22: analizador de impacto y selección de pruebas. */
  impact_analyzer?: ChangeImpactAnalyzer;
  /** M-24: diagnóstico de fallos. */
  failure_diagnoser?: FailureDiagnoser;
  /** M-26: registro de agentes y selección por capacidades. */
  agent_registry?: AgentRegistry;
  /** M-28: generador de artefactos de automatización. */
  automation_generator?: AutomationArtifactGenerator;
  /** M-29: motor de recomendaciones de observabilidad. */
  recommendation_engine?: RecommendationEngine;
}

/** Resultado de pre-flight para inteligencia QA. */
export interface QAIPreFlightResult {
  ready: boolean;
  causes: string[];
  missing_capabilities: string[];
  evidence: string[];
}

/** Resultado de validación de autonomía gobernada. */
export interface QAIAutonomyValidation {
  plan_id: string;
  autonomous_actions_allowed: string[];
  actions_requiring_approval: string[];
  destructive_actions_blocked: string[];
  reasons: string[];
}

/** Resultado de selección inteligente de pruebas (reutiliza M-22). */
export interface QAISelectionResult {
  selected: Array<{ test_case_id: string; reason: string; risk_level: string }>;
  excluded: Array<{ test_case_id: string; reason: string }>;
  full_regression_recommended: boolean;
  justification: string;
}

/** Resultado de análisis de cobertura. */
export interface QAICoverageAnalysis {
  project_id: string;
  covered_requirements: string[];
  uncovered_requirements: string[];
  covered_scenarios: string[];
  uncovered_scenarios: string[];
  coverage_gaps: Array<{ area: string; missing: string[]; recommendation: string }>;
  confidence: QAIConfidence;
}

/** Resultado de diagnóstico integrado (M-24 + M-49). */
export interface QAIIntegratedDiagnosis {
  diagnosis_id: string;
  project_id: string;
  execution_id: string;
  test_case_id: string;
  symptom: string;
  probable_cause: string;
  evidence: string[];
  hypothesis: string;
  confidence: QAIConfidence;
  classification: FailureClassification;
  is_app_bug: boolean;
  next_experiment: string;
  requires_human_review: boolean;
  created_at: string;
}
