/**
 * M-12 / M-21 — Detección de Pruebas Inestables (Flakiness).
 *
 * Analiza el historial de ejecuciones para identificar test cases que
 * presentan comportamiento inconsistente (aprobar a veces, fallar otras).
 * Clasifica el tipo de inestabilidad y provee métricas para toma de decisiones.
 *
 * Principio: un fallo intermitente NO se clasifica automáticamente como
 * defecto de la aplicación (FAIL ≠ APP_BUG).
 */
import {
  ExecutionHistoryEntry,
  FailureClassification,
} from './memory-base.js';
import { ProjectExecutionHistory } from './history.js';

/** Resultado de un análisis de flakiness para un test case. */
export interface FlakinessAnalysis {
  test_case_id: string;
  flakiness_rate: number; // 0.0 - 1.0
  stability_class: 'STABLE' | 'MOSTLY_STABLE' | 'UNSTABLE' | 'HIGHLY_UNSTABLE';
  observation_count: number;
  success_runs: number;
  failure_runs: number;
  last_success: string | null;
  last_failure: string | null;
  classification: FailureClassification | null;
  recommended_action: 'CONTINUE' | 'MONITOR' | 'ISOLATE' | 'REFACTOR';
}

/** Parámetros para el análisis de flakiness. */
export interface FlakinessAnalysisParams {
  minimum_observations: number;
  high_flakiness_threshold: number;
  moderate_flakiness_threshold: number;
}

const DEFAULT_PARAMS: FlakinessAnalysisParams = {
  minimum_observations: 5,
  high_flakiness_threshold: 0.6,
  moderate_flakiness_threshold: 0.3,
};

/**
 * Analiza la flakiness de un test case basándose en su historial.
 */
export function analyzeFlakiness(
  history: ProjectExecutionHistory,
  testCaseId: string,
  params: FlakinessAnalysisParams = DEFAULT_PARAMS
): FlakinessAnalysis {
  const allExecutions: ExecutionHistoryEntry[] = history.getGlobalHistory().filter(
    (e) => e.test_case_id === testCaseId
  );

  const observationCount = allExecutions.length;
  const successRuns = history.getSuccessfulExecutions(testCaseId).length;
  const failureRuns = history.getFailedExecutions(testCaseId).length;

  // Sin suficientes datos: no se puede afirmar inestabilidad
  if (observationCount < params.minimum_observations) {
    return {
      test_case_id: testCaseId,
      flakiness_rate: 0.0,
      stability_class: 'STABLE',
      observation_count: observationCount,
      success_runs: successRuns,
      failure_runs: failureRuns,
      last_success: history.getSuccessfulExecutions(testCaseId)
        .map((e) => e.executed_at)
        .sort()
        .pop() ?? null,
      last_failure: history.getFailedExecutions(testCaseId)
        .map((e) => e.executed_at)
        .sort()
        .pop() ?? null,
      classification: null,
      recommended_action: 'CONTINUE',
    };
  }

  const failureRate = failureRuns / observationCount;

  // Clasificación de estabilidad
  let stabilityClass: FlakinessAnalysis['stability_class'];
  if (failureRate === 0) {
    stabilityClass = 'STABLE';
  } else if (failureRate <= params.moderate_flakiness_threshold) {
    stabilityClass = 'MOSTLY_STABLE';
  } else if (failureRate <= params.high_flakiness_threshold) {
    stabilityClass = 'UNSTABLE';
  } else {
    stabilityClass = 'HIGHLY_UNSTABLE';
  }

  // Clasificación de fallo más frecuente (evidencia, no suposición)
  const counts: Partial<Record<FailureClassification, number>> = {};
  for (const failure of history.getFailedExecutions(testCaseId)) {
    if (failure.failure_classification) {
      counts[failure.failure_classification] = (counts[failure.failure_classification] ?? 0) + 1;
    }
  }
  const entries = Object.entries(counts) as Array<[FailureClassification, number]>;
  const classification = entries.length > 0
    ? entries.reduce((a, b) => (b[1] > a[1] ? b : a))[0]
    : null;

  // Recomendación basada en evidencia
  let recommendedAction: FlakinessAnalysis['recommended_action'];
  if (stabilityClass === 'HIGHLY_UNSTABLE') {
    recommendedAction = 'ISOLATE';
  } else if (stabilityClass === 'UNSTABLE') {
    recommendedAction = 'MONITOR';
  } else if (stabilityClass === 'MOSTLY_STABLE') {
    recommendedAction = 'CONTINUE';
  } else {
    recommendedAction = 'CONTINUE';
  }

  return {
    test_case_id: testCaseId,
    flakiness_rate: Number(failureRate.toFixed(3)),
    stability_class: stabilityClass,
    observation_count: observationCount,
    success_runs: successRuns,
    failure_runs: failureRuns,
    last_success: history.getSuccessfulExecutions(testCaseId)
      .map((e) => e.executed_at)
      .sort()
      .pop() ?? null,
    last_failure: history.getFailedExecutions(testCaseId)
      .map((e) => e.executed_at)
      .sort()
      .pop() ?? null,
    classification,
    recommended_action: recommendedAction,
  };
}

/** Obtiene análisis de flakiness para múltiples test cases. */
export function batchAnalyzeFlakiness(
  history: ProjectExecutionHistory,
  testCaseIds: string[],
  params: FlakinessAnalysisParams = DEFAULT_PARAMS
): FlakinessAnalysis[] {
  return testCaseIds.map((testCaseId) => analyzeFlakiness(history, testCaseId, params));
}
