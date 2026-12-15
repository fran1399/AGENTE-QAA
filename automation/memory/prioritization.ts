/**
 * M-12 / M-21 — Priorización Inteligente de Pruebas.
 *
 * Calcula prioridades basándose en evidencia del historial de ejecuciones:
 * tasa de fallos, clasificación de fallos, zonas de riesgo y flakiness.
 * Toda priorización debe poder justificarse.
 */
import { FailureClassification, TestPriority } from './memory-base.js';
import { ProjectExecutionHistory } from './history.js';
import { identifyRiskZones, RiskZone } from './risk.js';

/** Configuración de priorización. */
export interface PrioritizationConfig {
  minimum_observations: number;
  weight_flakiness: number;
  weight_risk: number;
  weight_recency: number;
  weight_failure_type: number;
}

/** Resultado de priorización con justificación. */
export interface TestPriorityScore extends TestPriority {
  recommended_action: 'EXECUTE_FIRST' | 'EXECUTE_NORMAL' | 'DEFER' | 'SKIP';
  justification: string;
}

export const defaultPrioritizationConfig: PrioritizationConfig = {
  minimum_observations: 3,
  weight_flakiness: 0.3,
  weight_risk: 0.25,
  weight_recency: 0.25,
  weight_failure_type: 0.2,
};

/**
 * Prioriza test cases basándose en historial real y zonas de riesgo.
 */
export function prioritizeTests(
  history: ProjectExecutionHistory,
  config: PrioritizationConfig = defaultPrioritizationConfig
): TestPriorityScore[] {
  const allTests = new Set<string>(
    history.getGlobalHistory().map((e) => e.test_case_id)
  );
  const riskZones: RiskZone[] = identifyRiskZones(history);

  const scores: TestPriorityScore[] = [];
  for (const testCaseId of allTests) {
    const successes = history.getSuccessfulExecutions(testCaseId).length;
    const failures = history.getFailedExecutions(testCaseId).length;
    const total = successes + failures;

    const bugFailures = history.getFailedExecutions(testCaseId).filter(
      (f) => f.failure_classification === FailureClassification.APP_BUG
    ).length;
    const infraFailures = history.getFailedExecutions(testCaseId).filter(
      (f) => f.failure_classification === FailureClassification.TEST_INFRASTRUCTURE
    ).length;

    // Prioridad base según evidencia
    let basePriority = 5;
    if (total >= config.minimum_observations) {
      const failureRate = failures / total;
      if (bugFailures > failures / 2) basePriority = 10;
      else if (failureRate === 0) basePriority = 8;
      else if (failureRate < 0.1) basePriority = 7;
      else if (failureRate < 0.3) basePriority = 5;
      else basePriority = 3;
    }

    // Zona de riesgo
    const zone = riskZones.find((z) => testCaseId.startsWith(z.area) || z.area === 'general');
    const riskMultiplier = zone
      ? zone.risk_level === 'HIGH' ? 1.8 : zone.risk_level === 'MEDIUM' ? 1.3 : 1.0
      : 1.0;

    // Penalización por inestabilidad
    const flakinessPenalty = failures >= 3 ? 1.4 : failures >= 1 ? 1.15 : 1.0;

    // Tipo de fallo
    let failureTypeBonus = 1.0;
    if (bugFailures > 0) failureTypeBonus = 1.5;
    else if (infraFailures > 0) failureTypeBonus = 0.8;

    // Recencia
    const last = history.getGlobalHistory()
      .filter((e) => e.test_case_id === testCaseId)
      .sort((a, b) => b.executed_at.localeCompare(a.executed_at))[0];
    let recencyBonus = 0.95;
    if (last) {
      const days = (Date.now() - new Date(last.executed_at).getTime()) / 86_400_000;
      recencyBonus = days < 7 ? 1.2 : days < 30 ? 1.05 : 0.95;
    }

    const finalScore = Number((
      basePriority * riskMultiplier * flakinessPenalty * failureTypeBonus * recencyBonus
    ).toFixed(2));

    const recommendedAction: TestPriorityScore['recommended_action'] =
      finalScore >= 9 ? 'EXECUTE_FIRST'
        : finalScore >= 7 ? 'EXECUTE_NORMAL'
          : finalScore >= 4 ? 'DEFER' : 'SKIP';

    const justification = [
      `base=${basePriority} (${failones(failures, total)})`,
      `riesgo=${riskMultiplier}${zone ? ` [${zone.area}:${zone.risk_level}]` : ''}`,
      `inestabilidad=${flakinessPenalty}`,
      `tipo=${failureTypeBonus}${bugFailures ? ' (APP_BUG)' : ''}`,
    ].join(' · ');

    scores.push({
      test_case_id: testCaseId,
      base_priority: basePriority,
      risk_multiplier: riskMultiplier,
      flakiness_penalty: flakinessPenalty,
      final_score: finalScore,
      last_updated: new Date().toISOString(),
      recommended_action: recommendedAction,
      justification,
    });
  }

  return scores.sort((a, b) => b.final_score - a.final_score);
}

function failones(failures: number, total: number): string {
  return total > 0 ? `${failures}/${total} fallos` : 'sin datos';
}

/** Crea configuración por defecto. */
export function createDefaultPrioritizationConfig(): PrioritizationConfig {
  return { ...defaultPrioritizationConfig };
}
