/**
 * M-12 / M-21 — Identificación de Zonas de Riesgo.
 *
 * Analiza el historial de ejecuciones y las clasificaciones de fallo
 * para identificar áreas con riesgo, basándose en evidencia, no en suposiciones.
 */
import { FailureClassification } from './memory-base.js';
import { ProjectExecutionHistory } from './history.js';

/** Zona de riesgo identificada. */
export interface RiskZone {
  area: string;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
  indicators: string[];
  times_identified: number;
  last_assessed: string;
  recommended_actions: string[];
}

/** Parámetros para identificación de zonas de riesgo. */
export interface RiskIdentificationParams {
  minimum_observations: number;
  high_risk_threshold: number;
  medium_risk_threshold: number;
}

/**
 * Identifica zonas de riesgo basándose en el historial de ejecuciones.
 * Un fallo intermitente no se interpreta automáticamente como APP_BUG.
 */
export function identifyRiskZones(
  history: ProjectExecutionHistory,
  params: RiskIdentificationParams = {
    minimum_observations: 3,
    high_risk_threshold: 0.7,
    medium_risk_threshold: 0.4,
  }
): RiskZone[] {
  const failureByArea: Map<string, { count: number; classifications: FailureClassification[]; last: string }> = new Map();

  for (const entry of history.getGlobalHistory()) {
    if (entry.success === false && entry.failure_classification) {
      const area = entry.test_case_id.split('/')[0] || 'general';
      const current = failureByArea.get(area) ?? { count: 0, classifications: [], last: '' };
      current.count += 1;
      current.classifications.push(entry.failure_classification);
      if (entry.executed_at > current.last) current.last = entry.executed_at;
      failureByArea.set(area, current);
    }
  }

  const zones: RiskZone[] = [];
  for (const [area, data] of failureByArea) {
    if (data.count < params.minimum_observations) continue;

    const riskLevel: RiskZone['risk_level'] =
      data.count >= 5 ? 'HIGH' : data.count >= 3 ? 'MEDIUM' : 'LOW';

    const indicators: string[] = [`${data.count} fallos observados en ${area}`];
    for (const classification of new Set(data.classifications)) {
      indicators.push(`Clasificación recurrente: ${classification}`);
    }

    zones.push({
      area,
      risk_level: riskLevel,
      indicators,
      times_identified: data.count,
      last_assessed: data.last || new Date().toISOString(),
      recommended_actions: [
        ...(riskLevel === 'HIGH' ? ['Revisión prioritaria requerida'] : []),
        'Analizar evidencias disponibles antes de clasificar como APP_BUG',
      ],
    });
  }

  return zones.sort((a, b) =>
    a.risk_level === b.risk_level
      ? b.times_identified - a.times_identified
      : a.risk_level === 'HIGH' ? -1 : 1
  );
}

/** Alias de conveniencia. */
export function getUpdatedRiskZones(history: ProjectExecutionHistory): RiskZone[] {
  return identifyRiskZones(history);
}
