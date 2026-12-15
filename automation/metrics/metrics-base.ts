/**
 * M-23 — Modelos de Historial, Métricas y Flakiness.
 *
 * Contratos de datos independientes del adaptador de ejecución (Playwright).
 * Se construyen a partir de `ProjectExecutionHistory` (M-12), sin redefinir
 * su estructura: `ExecutionHistoryEntry` y `FailureClassification` siguen
 * siendo la fuente de verdad en `automation/memory/memory-base.js`.
 *
 * Reglas heredadas de AGENTS.md:
 * - NO EVIDENCE = NO CONFIRMED RESULT (todo dictamen lleva `evidence`).
 * - FAIL ≠ APP_BUG: un fallo intermitente nunca se confirma como defecto.
 */

/** Métricas agregadas de ejecución para un proyecto (o para el global). */
export interface ExecutionMetrics {
  project_id: string;
  total: number;
  passed: number;
  failed: number;
  error: number;
  blocked: number;
  avg_duration_ms: number;
  pass_rate: number;
}

/**
 * Dictamen de inestabilidad de un test case. La clasificación es deliberadamente
 * distinta de `FailureClassification`: describe el *patrón observado*, no un
 * defecto de la aplicación. `APP_BUG` no aparece como valor posible.
 */
export interface FlakinessReport {
  test_case_id: string;
  classification:
    | 'REPRODUCIBLE_FAILURE'
    | 'INTERMITTENT'
    | 'INFRASTRUCTURE'
    | 'TEST_DATA'
    | 'INCONCLUSIVE';
  evidence: string[];
  confidence: number; // 0.0 - 1.0
  observed_pattern: string;
}

/** Punto de una serie temporal diaria de tasas de aprobación. */
export interface TrendPoint {
  date: string; // YYYY-MM-DD (UTC)
  pass_rate: number; // 0.0 - 1.0
  executions: number;
}
