import type { MetricEvidenceRef, TrendAnalysis, TrendPoint } from './observability-contracts.js';
import { EventStore } from './event-store.js';
import { MetricsAggregator } from './metrics-aggregator.js';

function isoDay(d: Date): string { return d.toISOString().slice(0, 10); }

export class TrendAnalyzer {
  constructor(private readonly events: EventStore, private readonly metrics: MetricsAggregator) {}

  analyze(projectId: string, opts: { since: string; until: string; granularity?: 'day' | 'week' }): TrendAnalysis {
    const granularity = opts.granularity ?? 'day';
    const points: TrendPoint[] = [];
    const since = new Date(opts.since);
    const until = new Date(opts.until);
    for (let d = new Date(since); d <= until; d.setUTCDate(d.getUTCDate() + (granularity === 'week' ? 7 : 1))) {
      const start = new Date(d).toISOString();
      const endDate = new Date(d);
      endDate.setUTCDate(endDate.getUTCDate() + (granularity === 'week' ? 7 : 1));
      const end = endDate.toISOString();
      const m = this.metrics.quality(projectId, { since: start, until: end });
      points.push({
        period: granularity === 'day' ? isoDay(d) : `${isoDay(d)}/${isoDay(endDate)}`,
        metrics: {
          executions: m.executions, pass: m.pass, fail: m.fail, error: m.error, blocked: m.blocked,
          success_rate: m.success_rate, failure_rate: m.failure_rate, blocked_rate: m.blocked_rate,
          avg_duration_ms: m.duration_ms_avg, unconfirmed_results: m.unconfirmed_results,
        },
      });
    }
    const findings = this.findings(projectId, points);
    return { project_id: projectId, period: { since: opts.since, until: opts.until, granularity }, points, findings, calculated_at: new Date().toISOString() };
  }

  private findings(projectId: string, points: TrendPoint[]): TrendAnalysis['findings'] {
    const out: TrendAnalysis['findings'] = [];
    if (points.length < 2) return out;
    const first = points[0].metrics;
    const last = points[points.length - 1].metrics;
    const ev: MetricEvidenceRef[] = [{ kind: 'event', ref: `trend:${projectId}:${points[0].period}:${points[points.length-1].period}` }];
    if (last.failure_rate > first.failure_rate + 0.2) out.push({ kind: 'NEGATIVE_TREND', summary: 'Aumento observado en tasa de fallas entre el primer y último período.', evidence: ev, confidence: 'MEDIUM', observed: true });
    if (last.success_rate > first.success_rate + 0.2) out.push({ kind: 'IMPROVEMENT', summary: 'Mejora observada en tasa de éxito entre períodos.', evidence: ev, confidence: 'MEDIUM', observed: true });
    if (last.error > first.error + 2) out.push({ kind: 'RISK_INCREASING', summary: 'Incremento observado de errores; puede indicar riesgo creciente (inferencia, no causalidad demostrada).', evidence: ev, confidence: 'LOW', observed: false });
    const repeatedFail = points.filter(p => p.metrics.fail > 0).length;
    if (repeatedFail >= Math.max(2, Math.floor(points.length * 0.6))) out.push({ kind: 'RECURRENT_PROBLEM', summary: 'Fallas presentes en la mayoría de los períodos analizados.', evidence: ev, confidence: 'MEDIUM', observed: true });
    if (last.avg_duration_ms > first.avg_duration_ms * 1.5 && last.executions >= 3) out.push({ kind: 'REGRESSION', summary: 'Posible regresión de rendimiento observada por aumento de duración promedio (verificar causa).', evidence: ev, confidence: 'LOW', observed: false });
    return out;
  }
}
