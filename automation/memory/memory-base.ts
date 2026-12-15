/**
 * M-12 — Base para Memoria Operativa QA.
 *
 * Proporciona la estructura común para:
 * - Historial de ejecuciones por proyecto
 * - Registro de decisiones QA
 * - Detección de fallos recurrentes
 * - Métricas de flakiness
 * - Zonas de riesgo
 * - Priorización de pruebas
 * - Evaluación de agentes (EVALS)
 * - Recuperación de contexto entre sesiones
 */
export interface MemoryContext {
  project_id: string | null;
  session_id: string | null;
  user_id: string;
  timestamp: string;
  global_context: Record<string, unknown>;
}

/**
 * Resultado de una operación de memoria.
 */
export interface MemoryResult {
  success: boolean;
  capability_id: string;
  data?: unknown;
  evidence: string[];
  warnings: string[];
  errors: string[];
  human_approval_required: boolean;
  timestamp: string;
}

/**
 * Clasificación de fallos (alineada con AGENTS.md Failure Classification).
 */
export enum FailureClassification {
  APP_BUG = 'APP_BUG',
  TEST_DATA = 'TEST_DATA',
  TEST_INFRASTRUCTURE = 'TEST_INFRASTRUCTURE',
  BLOCKED = 'BLOCKED',
  INSUFFICIENT_EVIDENCE = 'INSUFFICIENT_EVIDENCE',
}

/** Interfaz para almacenamiento de evidencia persistente */
export interface EvidenceStore {
  /** Almacena una evidencia vinculada a un test case */
  storeEvidence(
    test_case_id: string,
    evidence: { id: string; type: string; content: unknown; timestamp: string }
  ): Promise<void>;

  /** Obtiene evidencias para un test case */
  getEvidence(test_case_id: string): Promise<Array<{ id: string; type: string; content: unknown; timestamp: string }>>;

  /** Elimina evidencias expiradas */
  cleanupExpired(timestamp: Date): Promise<void>;
}

/** Interfaz para historial de ejecuciones */
export interface ExecutionHistoryEntry {
  test_case_id: string;
  executed_at: string;
  success: boolean;
  duration_ms: number;
  failure_classification?: FailureClassification;
  evidence_ids: string[];
  context_snapshot: Record<string, unknown>;
}

/** Interfaz para métricas de agente EVALS */
export interface AgentEvals {
  agent_id: string;
  reliability_score: number; // 0.0 - 1.0
  flakiness_rate: number; // 0.0 - 1.0
  last_evaluation: string;
  evaluation_count: number;
  recurrent_failures: Array<{
    test_case_id: string;
    classification: FailureClassification;
    times_observed: number;
    last_observed: string;
  }>;
  risk_zones: Array<{
    area: string;
    risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
    indicators: string[];
    last_assessed: string;
  }>;
  recommendations: Array<{
    type: 'PRIORITIZE' | 'AVOID' | 'MONITOR' | 'REFACTORY';
    reason: string;
    confidence: number; // 0.0 - 1.0
  }>;
}

/** Interfaz para priorización de pruebas */
export interface TestPriority {
  test_case_id: string;
  base_priority: number; // 1-10
  risk_multiplier: number; // 1.0 - 2.0 (basado en historia)
  flakiness_penalty: number; // 1.0 - 1.5
  final_score: number; // score más alto = prioridad mayor
  last_updated: string;
}

/** Contexto para recuperación de sesión */
export interface SessionRecoveryContext {
  project_id: string | null;
  last_active: string;
  last_executed_tests: string[];
  saved_state: Record<string, unknown>;
  user_preferences: Record<string, unknown>;
}