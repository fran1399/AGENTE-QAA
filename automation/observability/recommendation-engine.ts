import { randomUUID } from 'node:crypto';
import type { RecommendationRecord, TrendAnalysis, HealthCheckResult, AlertRecord, QualityMetricsSnapshot, AgentMetricsSnapshot, AutomationMetricsSnapshot } from './observability-contracts.js';

export class RecommendationEngine {
  generate(input: {
    projectId: string;
    quality?: QualityMetricsSnapshot;
    agents?: AgentMetricsSnapshot[];
    automations?: AutomationMetricsSnapshot[];
    health?: HealthCheckResult[];
    alerts?: AlertRecord[];
    trend?: TrendAnalysis;
  }): RecommendationRecord[] {
    const now = new Date().toISOString();
    const recs: RecommendationRecord[] = [];
    const push = (r: Omit<RecommendationRecord, 'recommendation_id' | 'project_id' | 'created_at' | 'status'>) => {
      recs.push({ recommendation_id: `REC-${randomUUID()}`, project_id: input.projectId, created_at: now, status: 'OPEN', ...r });
    };

    if (input.quality && input.quality.unconfirmed_results > 0) {
      push({ type: 'EVIDENCE_GAP', priority: 'HIGH', confidence: 'HIGH', scope: 'project', reason: 'Hay resultados sin evidencia/validación confirmada; completar evidencia antes de confirmar.', evidence: input.quality.evidence, source: 'quality-metrics' });
    }
    if (input.quality && input.quality.failure_rate >= 0.3 && input.quality.cases >= 5) {
      push({ type: 'INVESTIGATE_FAILURES', priority: 'HIGH', confidence: input.quality.confidence, scope: 'project', reason: 'Tasa de fallas elevada observada; clasificar FAIL antes de confirmar APP_BUG.', evidence: input.quality.evidence, source: 'quality-metrics' });
    }
    for (const a of input.agents ?? []) {
      if (a.tasks_blocked > 0 && a.complexity_context.external_blockers > 0) {
        push({ type: 'AGENT_EXTERNAL_BLOCKER', priority: 'MEDIUM', confidence: a.confidence, scope: `agent:${a.agent_id}`, reason: 'Bloqueos externos detectados; revisar dependencias/herramientas, no penalizar calidad del agente sin evidencia.', evidence: a.evidence, source: 'agent-metrics' });
      }
      if (a.rejected_results > 0) {
        push({ type: 'AGENT_REVIEW', priority: 'MEDIUM', confidence: a.confidence, scope: `agent:${a.agent_id}`, reason: 'Se observaron resultados rechazados en revisión; auditar criterios y evidencia.', evidence: a.evidence, source: 'agent-metrics' });
      }
    }
    for (const au of input.automations ?? []) {
      if (au.maintenance_required) {
        push({ type: 'AUTOMATION_MAINTENANCE', priority: 'MEDIUM', confidence: au.confidence, scope: `automation:${au.automation_id ?? 'unknown'}`, reason: `Automatización requiere mantenimiento por estabilidad=${au.flakiness}.`, evidence: au.evidence, source: 'automation-metrics' });
      }
    }
    for (const h of input.health ?? []) {
      if (h.status !== 'HEALTHY') {
        push({ type: 'HEALTH_ACTION', priority: h.status === 'UNAVAILABLE' ? 'HIGH' : 'MEDIUM', confidence: 'HIGH', scope: `component:${h.component}`, reason: h.observation, evidence: h.evidence, source: 'health-monitor' });
      }
    }
    for (const f of input.trend?.findings ?? []) {
      push({ type: `TREND_${f.kind}`, priority: f.kind === 'RISK_INCREASING' || f.kind === 'REGRESSION' ? 'HIGH' : 'MEDIUM', confidence: f.confidence, scope: 'project', reason: f.summary, evidence: f.evidence, source: 'trend-analyzer' });
    }
    // dedupe by type+scope+reason
    const seen = new Set<string>();
    return recs.filter(r => { const k = `${r.type}|${r.scope}|${r.reason}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }
}
