/**
 * M-23 — Historial, Métricas y Flakiness.
 *
 * Motor de agregación construido sobre los módulos existentes de M-12/M-21:
 * - `ProjectExecutionHistory` es la única fuente de ejecuciones.
 * - `analyzeFlakiness` aporta el análisis base de estabilidad.
 * - `PersistentMemoryStore` (opcional) persiste los reportes como RESULT,
 *   con aislamiento por proyecto (M-10).
 *
 * Garantías aplicadas:
 * - FAIL ≠ APP_BUG: un patrón intermitente NUNCA se reporta como defecto de
 *   la aplicación; el dictamen describe infraestructura, datos de prueba,
 *   fallo reproducible o conclusión insuficiente.
 * - NO EVIDENCE = NO CONFIRMED RESULT: los dictámenes exposición los IDs de
 *   evidencia disponibles y bajan la confianza cuando no hay observaciones.
 * - La lógica es pura TS: no depende de Playwright ni de ningún adaptador.
 */

import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { analyzeFlakiness } from '../memory/flakiness.js';
import type { FlakinessAnalysis } from '../memory/flakiness.js';
import { PersistentMemoryStore } from '../memory/store.js';
import type { MemoryRecord } from '../memory/store.js';
import type { ExecutionMetrics, FlakinessReport, TrendPoint } from './metrics-base.js';

const MS_PER_DAY = 86_400_000;
const MINIMUM_OBSERVATIONS = 5;

/** Redondeo controlado para salidas deterministas (3 decimales). */
function round3(value: number): number {
  return Number(value.toFixed(3));
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, round3(value)));
}

export class MetricsEngine {
  private readonly history: ProjectExecutionHistory;
  private readonly store?: PersistentMemoryStore;
  private lastNotes: string[] = [];

  constructor(history: ProjectExecutionHistory, store?: PersistentMemoryStore) {
    this.history = history;
    this.store = store;
  }

  /**
   * Notas de la última agregación (p. ej. TEST_DATA contado como `failed`).
   * No alteran los conteos: dejan trazabilidad de por qué se clasificó así.
   */
  getFailureNotes(): string[] {
    return [...this.lastNotes];
  }

  /**
   * Agrega el historial global o el de un proyecto.
   *
   * Mapeo de fallos (un `success: false` siempre cuenta como fallo de algún tipo):
   * - TEST_INFRASTRUCTURE → `error`
   * - BLOCKED → `blocked`
   * - TEST_DATA → `failed` + nota (datos inválidos no prueban un defecto)
   * - APP_BUG / INSUFFICIENT_EVIDENCE / sin clasificación → `failed`
   */
  computeMetrics(projectId?: string): ExecutionMetrics {
    const entries: ExecutionHistoryEntry[] =
      projectId === undefined
        ? this.history.getGlobalHistory()
        : this.history.getHistoryByProject(projectId);

    const metrics: ExecutionMetrics = {
      project_id: projectId ?? 'GLOBAL',
      total: 0,
      passed: 0,
      failed: 0,
      error: 0,
      blocked: 0,
      avg_duration_ms: 0,
      pass_rate: 0,
    };

    let totalDuration = 0;
    const notes: string[] = [];

    for (const entry of entries) {
      metrics.total += 1;
      totalDuration += entry.duration_ms;

      if (entry.success) {
        metrics.passed += 1;
        continue;
      }

      switch (entry.failure_classification) {
        case FailureClassification.TEST_INFRASTRUCTURE:
          metrics.error += 1;
          break;
        case FailureClassification.BLOCKED:
          metrics.blocked += 1;
          break;
        case FailureClassification.TEST_DATA:
          metrics.failed += 1;
          notes.push(
            `${entry.test_case_id}: TEST_DATA contado como failed con nota; ` +
              'no confirma defecto de la aplicación.'
          );
          break;
        case FailureClassification.APP_BUG:
        case FailureClassification.INSUFFICIENT_EVIDENCE:
        case undefined:
        default:
          metrics.failed += 1;
          break;
      }
    }

    metrics.avg_duration_ms =
      metrics.total > 0 ? round3(totalDuration / metrics.total) : 0;
    metrics.pass_rate = metrics.total > 0 ? round3(metrics.passed / metrics.total) : 0;
    this.lastNotes = notes;

    return metrics;
  }

  /**
   * Dictamen de flakiness para un test case, usando `analyzeFlakiness` y las
   * clasificaciones de fallo presentes en el historial.
   *
   * Orden de decisión (el primero que aplica gana):
   * 1. < 5 observaciones → INCONCLUSIVE.
   * 2. TEST_INFRASTRUCTURE dominante → INFRASTRUCTURE.
   * 3. TEST_DATA dominante → TEST_DATA.
   * 4. BLOCKED / INSUFFICIENT_EVIDENCE dominante → INCONCLUSIVE.
   * 5. success_rate = 0 con fallo reproducible → REPRODUCIBLE_FAILURE.
   * 6. success_rate ∈ [0.2, 0.8] sin clasificación dominante cambiante →
   *    INTERMITTENT. Nunca APP_BUG.
   * 7. Otros casos → INCONCLUSIVE.
   */
  classifyFlakiness(testCaseId: string): FlakinessReport {
    const analysis: FlakinessAnalysis = analyzeFlakiness(this.history, testCaseId);
    const observations = analysis.observation_count;
    const failures = this.history.getFailedExecutions(testCaseId);
    const successRate = observations > 0 ? analysis.success_runs / observations : 0;

    const executions = this.history
      .getGlobalHistory()
      .filter((entry) => entry.test_case_id === testCaseId);
    const evidence = [...new Set(executions.flatMap((entry) => entry.evidence_ids ?? []))];

    // Clasificación dominante: la de analyzeFlakiness, contrastada con el
    // recuento real de failure_classification en los fallos observados.
    const counts = new Map<FailureClassification, number>();
    for (const failure of failures) {
      const classification = failure.failure_classification;
      if (classification !== undefined) {
        counts.set(classification, (counts.get(classification) ?? 0) + 1);
      }
    }
    let dominant: FailureClassification | null = analysis.classification;
    let dominantCount = dominant === null ? 0 : (counts.get(dominant) ?? 0);
    for (const [classification, count] of counts) {
      if (count > dominantCount) {
        dominant = classification;
        dominantCount = count;
      }
    }
    const dominanceShare = failures.length > 0 ? dominantCount / failures.length : 0;
    const hasDominant = dominant !== null && dominanceShare > 0.5;

    const patternBase =
      `${analysis.success_runs}/${observations} aprobadas, ` +
      `${analysis.failure_runs}/${observations} fallidas`;

    const build = (
      classification: FlakinessReport['classification'],
      confidence: number,
      observed_pattern: string
    ): FlakinessReport => ({
      test_case_id: testCaseId,
      classification,
      evidence,
      confidence: clamp01(confidence),
      observed_pattern,
    });

    // Sin suficientes datos no se afirma inestabilidad (ni se inventa evidencia).
    if (observations < MINIMUM_OBSERVATIONS) {
      return build(
        'INCONCLUSIVE',
        0.2,
        `${patternBase}; solo ${observations} observación(es), se requieren ` +
          `${MINIMUM_OBSERVATIONS} para clasificar.`
      );
    }

    if (hasDominant && dominant === FailureClassification.TEST_INFRASTRUCTURE) {
      return build(
        'INFRASTRUCTURE',
        0.5 + 0.45 * dominanceShare,
        `${patternBase}; clasificación dominante TEST_INFRASTRUCTURE ` +
          `(${dominantCount}/${failures.length} fallos). Problema de infraestructura, ` +
          'no defecto de la aplicación.'
      );
    }

    if (hasDominant && dominant === FailureClassification.TEST_DATA) {
      return build(
        'TEST_DATA',
        0.5 + 0.45 * dominanceShare,
        `${patternBase}; clasificación dominante TEST_DATA ` +
          `(${dominantCount}/${failures.length} fallos). Datos de prueba inadecuados, ` +
          'no defecto de la aplicación.'
      );
    }

    if (
      hasDominant &&
      (dominant === FailureClassification.BLOCKED ||
        dominant === FailureClassification.INSUFFICIENT_EVIDENCE)
    ) {
      return build(
        'INCONCLUSIVE',
        0.3,
        `${patternBase}; clasificación dominante ${String(dominant)}: ` +
          'no hay observación suficiente para confirmar un patrón.'
      );
    }

    // 0% de éxitos con fallos repetidos: patrón reproducible. Nunca se
    // etiqueta como APP_BUG; se reporta como fallo reproducible a investigar.
    if (successRate === 0 && failures.length >= MINIMUM_OBSERVATIONS) {
      return build(
        'REPRODUCIBLE_FAILURE',
        0.9,
        `${patternBase}; 0% de éxitos con fallo reproducible ` +
          `(clasificación: ${String(dominant ?? 'sin clasificación')}).`
      );
    }

    // Comportamiento mixto: intermitente, jamás APP_BUG automático.
    if (
      successRate >= 0.2 &&
      successRate <= 0.8 &&
      analysis.success_runs > 0 &&
      failures.length > 0
    ) {
      return build(
        'INTERMITTENT',
        0.85,
        `${patternBase}; success_rate ${round3(successRate)} dentro de [0.2, 0.8] ` +
          `sin cambio de clasificación dominante (${String(dominant ?? 'mixta')}). ` +
          'Fallo intermitente: NO se clasifica como APP_BUG.'
      );
    }

    return build(
      'INCONCLUSIVE',
      0.3,
      `${patternBase}; success_rate ${round3(successRate)} sin patrón concluyente.`
    );
  }

  /**
   * Serie diaria de aprobación. La ventana de `days` se aplica sobre la fecha
   * más reciente presente en los datos (no sobre el reloj), para que el
   * análisis sea reproducible con observaciones controladas y locales.
   */
  getTrends(projectId: string, days = 30): TrendPoint[] {
    if (days <= 0) return [];

    const byDay = new Map<string, { passed: number; total: number }>();
    for (const entry of this.history.getHistoryByProject(projectId)) {
      const date = entry.executed_at.slice(0, 10);
      const bucket = byDay.get(date) ?? { passed: 0, total: 0 };
      bucket.total += 1;
      if (entry.success) bucket.passed += 1;
      byDay.set(date, bucket);
    }

    const dates = [...byDay.keys()].sort();
    if (dates.length === 0) return [];

    const anchorMs = Date.parse(`${dates[dates.length - 1]}T00:00:00Z`);
    const cutoffMs = anchorMs - (Math.floor(days) - 1) * MS_PER_DAY;

    return dates
      .filter((date) => Date.parse(`${date}T00:00:00Z`) >= cutoffMs)
      .map((date) => {
        const bucket = byDay.get(date) as { passed: number; total: number };
        return {
          date,
          pass_rate: round3(bucket.passed / bucket.total),
          executions: bucket.total,
        };
      });
  }

  /** Reporte consolidado: métricas + flakiness + tendencias del proyecto. */
  generateReport(
    projectId: string
  ): { metrics: ExecutionMetrics; flaky: FlakinessReport[]; trends: TrendPoint[] } {
    const metrics = this.computeMetrics(projectId);
    const projectEntries = this.history.getHistoryByProject(projectId);
    const testCaseIds = [...new Set(projectEntries.map((entry) => entry.test_case_id))].sort();
    const flaky = testCaseIds.map((testCaseId) => this.classifyFlakiness(testCaseId));
    const trends = this.getTrends(projectId);

    const report = { metrics, flaky, trends };

    if (this.store) {
      const evidence = [...new Set(projectEntries.flatMap((entry) => entry.evidence_ids ?? []))];
      this.store.record({
        project_id: projectId,
        session_id: `metrics-${Date.now()}`,
        type: 'RESULT',
        content: {
          kind: 'M23_METRICS_REPORT',
          metrics,
          flaky,
          trends,
          notes: [...this.lastNotes],
          generated_at: new Date().toISOString(),
        },
        evidence_ids: evidence,
        source: 'MetricsEngine.generateReport',
        tags: ['m23', 'metrics', 'flakiness', 'trends'],
      });
    }

    return report;
  }

  /** Reportes RESULT previamente persistidos para el proyecto (si hay store). */
  getPersistedReports(projectId: string): MemoryRecord[] {
    return this.store ? this.store.recall(projectId, { type: 'RESULT' }) : [];
  }
}
