/**
 * M-18 — Sistema EVALS para Evaluación de Calidad de Agentes.
 *
 * Evalúa objetivamente la calidad y comportamiento de los agentes QA
 * basándose en evidencia verificable (historial de ejecuciones), sin
 * inventar datos ni confundir FAIL con APP_BUG.
 *
 * Métricas: precisión, consistencia, cumplimiento, uso de herramientas
 * (cuando los datos están disponibles), detección de información faltante.
 */
import {
  AgentEvals,
  ExecutionHistoryEntry,
  FailureClassification,
  MemoryContext,
  TestPriority,
} from './memory-base.js';
import { ProjectExecutionHistory } from './history.js';

/** Resultado de una evaluación reproducible de un agente. */
export interface AgentEvaluationReport {
  agent_id: string;
  evaluated_at: string;
  scenario_id: string;
  metrics: {
    precision: number; // 0.0 - 1.0 (resultados correctos / total)
    instruction_compliance: number; // 0.0 - 1.0
    evidence_sufficiency: number; // 0.0 - 1.0
    consistency: number; // 0.0 - 1.0
    observations: number;
  };
  findings: Array<{
    type: 'STRENGTH' | 'WEAKNESS' | 'MISSING_INFO';
    detail: string;
  }>;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

/** Escenario de evaluación (normal, límite o adversarial). */
export interface EvalScenario {
  scenario_id: string;
  kind: 'NORMAL' | 'BOUNDARY' | 'ADVERSARIAL';
  expected: Record<string, unknown>;
  observations: ExecutionHistoryEntry[];
}

/**
 * Sistema de evaluación de agentes.
 * Todas las métricas derivan de datos reales (observaciones), nunca de azar.
 */
export class AgentEvaluationSystem {
  private readonly history: ProjectExecutionHistory;
  private readonly agentMetrics: Map<string, AgentEvals> = new Map();
  private readonly reports: AgentEvaluationReport[] = [];

  constructor(history: ProjectExecutionHistory = new ProjectExecutionHistory()) {
    this.history = history;
  }

  /**
   * Evalúa un agente tras una ejecución, actualizando sus métricas acumuladas.
   */
  evaluateAgentAfterExecution(
    agentId: string,
    testCaseId: string,
    success: boolean,
    failureClassification?: FailureClassification,
    _context?: MemoryContext
  ): AgentEvals {
    let metrics = this.agentMetrics.get(agentId);
    if (!metrics) {
      metrics = {
        agent_id: agentId,
        reliability_score: success ? 1.0 : 0.5,
        flakiness_rate: 0.0,
        last_evaluation: new Date().toISOString(),
        evaluation_count: 0,
        recurrent_failures: [],
        risk_zones: [],
        recommendations: [],
      };
      this.agentMetrics.set(agentId, metrics);
    }

    metrics.evaluation_count += 1;
    metrics.last_evaluation = new Date().toISOString();

    if (!success && failureClassification) {
      const existing = metrics.recurrent_failures.find(
        (f) => f.test_case_id === testCaseId
      );
      if (existing) {
        existing.times_observed += 1;
        existing.last_observed = metrics.last_evaluation;
      } else {
        metrics.recurrent_failures.push({
          test_case_id: testCaseId,
          classification: failureClassification,
          times_observed: 1,
          last_observed: metrics.last_evaluation,
        });
      }
      metrics.reliability_score = Math.max(0, metrics.reliability_score - 0.1);
    } else if (success) {
      metrics.reliability_score = Math.min(1, metrics.reliability_score + 0.05);
    }

    // Flakiness derivada de datos reales del historial
    const total = metrics.evaluation_count;
    const failures = metrics.recurrent_failures.reduce((sum, f) => sum + f.times_observed, 0);
    metrics.flakiness_rate = total > 0 ? Number((failures / total).toFixed(3)) : 0;

    metrics.risk_zones = this.identifyRiskZones();
    metrics.recommendations = this.generateRecommendations(metrics);

    this.history.recordExecution({
      test_case_id: testCaseId,
      executed_at: metrics.last_evaluation,
      success,
      duration_ms: 0,
      evidence_ids: [],
      failure_classification: failureClassification,
      context_snapshot: { agent_id: agentId },
    });

    return metrics;
  }

  /** Evaluación reproducible de un escenario con observaciones dadas. */
  evaluateScenario(agentId: string, scenario: EvalScenario): AgentEvaluationReport {
    const total = scenario.observations.length;
    const correct = scenario.observations.filter((o) => o.success).length;
    const withEvidence = scenario.observations.filter((o) => (o.evidence_ids?.length ?? 0) > 0).length;
    const classified = scenario.observations.filter((o) =>
      o.success || o.failure_classification !== undefined
    ).length;

    const precision = total > 0 ? correct / total : 0;
    const evidenceSufficiency = total > 0 ? withEvidence / total : 0;
    const compliance = total > 0 ? classified / total : 0;

    // Consistencia: 1 - varianza de resultados (0 si no hay datos)
    const consistency = total > 1 ? 1 - Math.abs(precision - 0.5) * 2 : 0;

    const findings: AgentEvaluationReport['findings'] = [];
    if (precision >= 0.8) findings.push({ type: 'STRENGTH', detail: 'Alta precisión en el escenario' });
    if (evidenceSufficiency < 0.5) {
      findings.push({
        type: 'MISSING_INFO',
        detail: 'Evidencia insuficiente en parte de las observaciones (NO EVIDENCE = NO CONFIRMED RESULT)',
      });
    }
    if (compliance < 1) {
      findings.push({ type: 'WEAKNESS', detail: 'Faltan clasificaciones de fallo en algunas observaciones' });
    }

    const confidence: AgentEvaluationReport['confidence'] =
      total >= 10 ? 'HIGH' : total >= 5 ? 'MEDIUM' : 'LOW';

    const report: AgentEvaluationReport = {
      agent_id: agentId,
      evaluated_at: new Date().toISOString(),
      scenario_id: scenario.scenario_id,
      metrics: {
        precision: Number(precision.toFixed(3)),
        instruction_compliance: Number(compliance.toFixed(3)),
        evidence_sufficiency: Number(evidenceSufficiency.toFixed(3)),
        consistency: Number(Math.max(0, consistency).toFixed(3)),
        observations: total,
      },
      findings,
      confidence,
    };
    this.reports.push(report);
    return report;
  }

  /** Obtiene el historial de informes de evaluación. */
  getReports(): AgentEvaluationReport[] {
    return this.reports;
  }

  /** Obtiene métricas de un agente. */
  getAgentMetrics(agentId: string): AgentEvals | undefined {
    return this.agentMetrics.get(agentId);
  }

  /** Obtiene todas las métricas. */
  getAllAgentMetrics(): Map<string, AgentEvals> {
    return this.agentMetrics;
  }

  /**
   * Identifica zonas de riesgo basándose en evidencia del historial.
   */
  identifyRiskZones(): AgentEvals['risk_zones'] {
    const areas = new Map<string, { count: number; types: Set<FailureClassification> }>();
    for (const entry of this.history.getGlobalHistory()) {
      if (!entry.success && entry.failure_classification) {
        const area = entry.test_case_id.split('/')[0] || 'general';
        const current = areas.get(area) ?? { count: 0, types: new Set() };
        current.count += 1;
        current.types.add(entry.failure_classification);
        areas.set(area, current);
      }
    }
    return Array.from(areas.entries()).map(([area, data]) => ({
      area,
      risk_level: data.count >= 5 ? 'HIGH' : data.count >= 3 ? 'MEDIUM' : 'LOW',
      indicators: Array.from(data.types).map((t) => `Fallo recurrente: ${t}`),
      last_assessed: new Date().toISOString(),
    }));
  }

  /** Genera recomendaciones objetivas a partir de métricas. */
  private generateRecommendations(metrics: AgentEvals): AgentEvals['recommendations'] {
    const recommendations: AgentEvals['recommendations'] = [];
    if (metrics.reliability_score < 0.6) {
      recommendations.push({
        type: 'AVOID',
        reason: `Baja confiabilidad (${metrics.reliability_score.toFixed(2)}): evitar en pruebas críticas.`,
        confidence: 0.85,
      });
    }
    if (metrics.flakiness_rate > 0.4) {
      recommendations.push({
        type: 'MONITOR',
        reason: `Alta tasa de fallos intermitentes (${metrics.flakiness_rate.toFixed(2)}). No implica APP_BUG.`,
        confidence: 0.72,
      });
    }
    if (metrics.recurrent_failures.length > 0) {
      const top = metrics.recurrent_failures[0];
      recommendations.push({
        type: 'REFACTORY',
        reason: `Fallo recurrente ${top.test_case_id} (${top.classification}): ${top.times_observed} observaciones.`,
        confidence: 0.91,
      });
    }
    return recommendations;
  }

  /** Priorización derivada del historial real. */
  generateTestPrioritization(): TestPriority[] {
    const scored = new Map<string, { passes: number; failures: number }>();
    for (const entry of this.history.getGlobalHistory()) {
      const s = scored.get(entry.test_case_id) ?? { passes: 0, failures: 0 };
      if (entry.success) s.passes += 1;
      else s.failures += 1;
      scored.set(entry.test_case_id, s);
    }
    return Array.from(scored.entries()).map(([testCaseId, s]) => {
      const basePriority = s.failures > 0 ? 10 : 5;
      const riskMultiplier = s.failures >= 3 ? 1.8 : s.failures > 0 ? 1.3 : 1.0;
      return {
        test_case_id: testCaseId,
        base_priority: basePriority,
        risk_multiplier: riskMultiplier,
        flakiness_penalty: 1.0,
        final_score: Number((basePriority * riskMultiplier).toFixed(2)),
        last_updated: new Date().toISOString(),
      };
    }).sort((a, b) => b.final_score - a.final_score);
  }
}

/** Compara dos informes para detectar regresiones entre versiones. */
export function compareEvaluations(
  baseline: AgentEvaluationReport,
  candidate: AgentEvaluationReport
): { improved: boolean; regressions: string[] } {
  const regressions: string[] = [];
  if (candidate.metrics.precision < baseline.metrics.precision) {
    regressions.push(`Precisión: ${baseline.metrics.precision} → ${candidate.metrics.precision}`);
  }
  if (candidate.metrics.evidence_sufficiency < baseline.metrics.evidence_sufficiency) {
    regressions.push(`Evidencia: ${baseline.metrics.evidence_sufficiency} → ${candidate.metrics.evidence_sufficiency}`);
  }
  if (candidate.metrics.consistency < baseline.metrics.consistency) {
    regressions.push(`Consistencia: ${baseline.metrics.consistency} → ${candidate.metrics.consistency}`);
  }
  return { improved: regressions.length === 0, regressions };
}
