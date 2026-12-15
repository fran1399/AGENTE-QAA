import type { AgentMetricsSnapshot, AutomationMetricsSnapshot, ConfidenceLevel, FlakinessAnalysisResult, MetricEvidenceRef, QualityMetricsSnapshot } from './observability-contracts.js';
import { EventStore } from './event-store.js';

function now(): string { return new Date().toISOString(); }
function round(n: number): number { return Math.round(n * 1000) / 1000; }
function percentile(values: number[], p: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a,b)=>a-b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p/100) * sorted.length) - 1));
  return sorted[idx];
}
function conf(obs: number): ConfidenceLevel { return obs >= 20 ? 'HIGH' : obs >= 5 ? 'MEDIUM' : 'LOW'; }

export class MetricsAggregator {
  constructor(private readonly events: EventStore) {}

  quality(projectId: string, opts: { since?: string; until?: string; mission_id?: string; automation_id?: string; agent_id?: string } = {}): QualityMetricsSnapshot {
    const evs = this.filtered(projectId, opts);
    const casesPass = evs.filter(e=>e.event_type==='CASE_PASS').length;
    const casesFail = evs.filter(e=>e.event_type==='CASE_FAIL').length;
    const infra = evs.filter(e=>e.event_type==='INFRA_ERROR').length;
    const finished = evs.filter(e=>e.event_type==='EXECUTION_FINISHED');
    const durations = finished.map(e => Number(e.metadata?.duration_ms ?? 0)).filter(n=>Number.isFinite(n) && n>=0);
    const blocked = evs.filter(e=>e.status==='BLOCKED' || e.event_type==='MISSION_BLOCKED').length;
    const skipped = evs.filter(e=>e.status==='SKIPPED').length;
    const executions = new Set(evs.map(e=>e.execution_id).filter(Boolean)).size || finished.length;
    const cases = casesPass + casesFail + evs.filter(e=>e.status==='ERROR').length + blocked + skipped;
    const errors = evs.filter(e=>e.status==='ERROR' || e.event_type==='INFRA_ERROR').length;
    const totalOutcomes = casesPass + casesFail + errors + blocked + skipped;
    const inconclusive = evs.filter(e=>e.status==='INCONCLUSIVE').length;
    const notValidated = evs.filter(e=>e.status==='NOT_VALIDATED' || (e.metadata?.result_validated===false && e.status!=='INCONCLUSIVE')).length;
    const unconfirmed = evs.filter(e=>e.status==='NOT_VALIDATED' || e.status==='INCONCLUSIVE' || e.metadata?.result_validated===false).length;
    const evidenceEvents = evs.filter(e=>e.event_type==='EVIDENCE_GENERATED').length;
    const breakdown = {
      functional_failures: evs.filter(e=>e.event_type==='CASE_FAIL' && e.metadata?.failure_kind !== 'INFRASTRUCTURE' && e.metadata?.failure_kind !== 'TEST_DATA' && e.status!=='INCONCLUSIVE' && e.status!=='NOT_VALIDATED').length,
      infrastructure_failures: infra + evs.filter(e=>e.metadata?.failure_kind==='INFRASTRUCTURE' && e.event_type!=='INFRA_ERROR').length,
      insufficient_data: evs.filter(e=>e.status==='INSUFFICIENT_DATA' || e.metadata?.failure_kind==='INSUFFICIENT_DATA').length,
      inconclusive,
      not_validated: notValidated,
    };
    const evidence: MetricEvidenceRef[] = evs.slice(-50).map(e=>({kind:'event', ref:e.event_id}));
    return {
      project_id: projectId,
      scope: opts.mission_id ? 'mission' : opts.automation_id ? 'automation' : opts.agent_id ? 'agent' : 'project',
      scope_id: opts.mission_id ?? opts.automation_id ?? opts.agent_id,
      period: { since: opts.since, until: opts.until },
      executions,
      cases: totalOutcomes || cases,
      pass: casesPass,
      fail: casesFail,
      error: errors,
      blocked,
      skipped,
      duration_ms_total: durations.reduce((a,b)=>a+b,0),
      duration_ms_avg: durations.length ? round(durations.reduce((a,b)=>a+b,0)/durations.length) : 0,
      duration_ms_p50: percentile(durations,50),
      duration_ms_p95: percentile(durations,95),
      success_rate: totalOutcomes ? round(casesPass/totalOutcomes) : 0,
      failure_rate: totalOutcomes ? round(casesFail/totalOutcomes) : 0,
      blocked_rate: totalOutcomes ? round(blocked/totalOutcomes) : 0,
      automation_rate: evs.some(e=>e.automation_id) ? round(evs.filter(e=>e.automation_id && e.event_type==='EXECUTION_FINISHED').length / Math.max(1, finished.length)) : undefined,
      evidence_coverage: totalOutcomes ? round(Math.min(1, evidenceEvents / Math.max(1,totalOutcomes))) : 0,
      unconfirmed_results: unconfirmed,
      breakdown,
      evidence,
      calculated_at: now(),
      confidence: conf(totalOutcomes),
      notes: totalOutcomes < 5 ? ['Datos insuficientes para alta confianza.'] : [],
    };
  }

  agent(projectId: string, agentId: string, opts: { since?: string; until?: string } = {}): AgentMetricsSnapshot {
    const evs = this.filtered(projectId, { ...opts, agent_id: agentId });
    const assigned = evs.filter(e=>e.event_type==='TASK_ASSIGNED').length;
    const finished = evs.filter(e=>e.event_type==='AGENT_FINISHED');
    const completed = evs.filter(e=>e.event_type==='AGENT_FINISHED' && e.status==='COMPLETED').length;
    const failed = evs.filter(e=>e.event_type==='AGENT_FINISHED' && (e.status==='FAILED' || e.status==='ERROR')).length;
    const blocked = evs.filter(e=>e.event_type==='AGENT_FINISHED' && e.status==='BLOCKED').length;
    const durations = finished.map(e=>Number(e.metadata?.duration_ms ?? 0)).filter(n=>Number.isFinite(n)&&n>=0);
    const retries = evs.filter(e=>e.event_type==='RETRY').length;
    const delegations = evs.filter(e=>e.event_type==='TASK_ASSIGNED' && e.metadata?.delegated===true).length;
    const skillsUsed: Record<string, number> = {};
    for (const e of evs.filter(e=>e.event_type==='SKILL_USED')) {
      const s = String(e.metadata?.skill_id ?? 'unknown');
      skillsUsed[s] = (skillsUsed[s] ?? 0) + 1;
    }
    const reviewed = evs.filter(e=>e.metadata?.reviewed===true).length;
    const rejected = evs.filter(e=>e.metadata?.review_rejected===true).length;
    const validEvidence = evs.filter(e=>e.metadata?.result_validated===true).length;
    const externalBlockers = evs.filter(e=>e.status==='BLOCKED' && e.metadata?.external_blocker===true).length;
    const toolUnavailable = evs.filter(e=>e.metadata?.tool_unavailable===true).length;
    const total = completed + failed + blocked;
    return {
      project_id: projectId, agent_id: agentId, period: { since: opts.since, until: opts.until },
      tasks_assigned: assigned, tasks_completed: completed, tasks_failed: failed, tasks_blocked: blocked,
      avg_duration_ms: durations.length ? round(durations.reduce((a,b)=>a+b,0)/durations.length) : 0,
      retries, delegations, corrections: evs.filter(e=>e.metadata?.correction===true).length,
      reviewed_results: reviewed, rejected_results: rejected, valid_evidence_results: validEvidence,
      compliance_rate: total ? round(validEvidence / Math.max(1,total)) : 0,
      skills_used: skillsUsed,
      complexity_context: { avg_task_complexity: undefined, external_blockers: externalBlockers, tool_unavailable: toolUnavailable },
      evidence: evs.slice(-50).map(e=>({kind:'event', ref:e.event_id})),
      calculated_at: now(),
      confidence: conf(total),
      notes: externalBlockers > 0 ? ['Se detectaron bloqueos externos; no se deben usar como penalización de calidad del agente.'] : [],
    };
  }

  automation(projectId: string, automationId?: string, opts: { since?: string; until?: string } = {}): AutomationMetricsSnapshot {
    const evs = this.filtered(projectId, { ...opts, automation_id: automationId });
    const execs = evs.filter(e=>e.event_type==='EXECUTION_FINISHED');
    const pass = evs.filter(e=>e.event_type==='CASE_PASS').length;
    const fail = evs.filter(e=>e.event_type==='CASE_FAIL').length;
    const infra = evs.filter(e=>e.event_type==='INFRA_ERROR').length;
    const total = pass + fail + infra;
    const durations = execs.map(e=>Number(e.metadata?.duration_ms ?? 0)).filter(n=>Number.isFinite(n)&&n>=0);
    const flaky = this.flakiness(projectId, automationId ?? 'unknown', opts);
    const active = new Set(evs.map(e=>e.automation_id).filter(Boolean)).size;
    return {
      project_id: projectId, automation_id: automationId, period: { since: opts.since, until: opts.until },
      available: active || (automationId ? 1 : 0), active, obsolete: evs.filter(e=>e.status==='DEPRECATED' || e.status==='OBSOLETE').length,
      executions: execs.length, success_rate: total ? round(pass/total) : 0, failure_rate: total ? round(fail/total) : 0,
      avg_duration_ms: durations.length ? round(durations.reduce((a,b)=>a+b,0)/durations.length) : 0,
      stability_score: total ? round(pass/total) : undefined,
      flakiness: automationId ? flaky.classification : (total < 5 ? 'INCONCLUSIVE' : 'STABLE'),
      recent_changes: evs.filter(e=>e.event_type==='AUTOMATION_GENERATED').length,
      reuse_count: evs.filter(e=>e.metadata?.reused===true).length,
      maintenance_required: flaky.classification === 'CONFIRMED_FLAKY' || flaky.classification === 'SUSPECTED_INSTABILITY',
      evidence: evs.slice(-50).map(e=>({kind:'event', ref:e.event_id})),
      calculated_at: now(),
      confidence: conf(total),
      notes: total < 5 ? ['Datos insuficientes para clasificar estabilidad con alta confianza.'] : [],
    };
  }

  flakiness(projectId: string, testCaseId: string, opts: { since?: string; until?: string; min_observations?: number } = {}): FlakinessAnalysisResult {
    const minObs = opts.min_observations ?? 5;
    const evs = this.filtered(projectId, opts).filter(e => (e.metadata?.test_case_id === testCaseId || e.execution_id === testCaseId || e.automation_id === testCaseId));
    // also include generic case pass/fail where metadata.test_case_id matches; if none, use all case events as fallback only when testCaseId==unknown
    const caseEvents = evs.filter(e => e.event_type==='CASE_PASS' || e.event_type==='CASE_FAIL' || e.event_type==='INFRA_ERROR');
    const obs = caseEvents.length;
    if (obs < minObs) {
      return { project_id: projectId, test_case_id: testCaseId, classification: 'INCONCLUSIVE', observations: obs, min_observations: minObs, success_rate: 0, infra_rate: 0, evidence: caseEvents.map(e=>({kind:'event',ref:e.event_id})), confidence: 'LOW', reason: `Datos insuficientes: ${obs}/${minObs} observaciones mínimas.`, calculated_at: now() };
    }
    const pass = caseEvents.filter(e=>e.event_type==='CASE_PASS').length;
    const infra = caseEvents.filter(e=>e.event_type==='INFRA_ERROR' || e.metadata?.failure_kind==='INFRASTRUCTURE').length;
    const fail = caseEvents.filter(e=>e.event_type==='CASE_FAIL').length;
    const successRate = round(pass/obs);
    const infraRate = round(infra/obs);
    const durations = caseEvents.map(e=>Number(e.metadata?.duration_ms ?? 0)).filter(n=>n>0);
    const variability = durations.length ? Math.max(...durations)-Math.min(...durations) : undefined;
    let classification: FlakinessAnalysisResult['classification'] = 'STABLE';
    let reason = 'Resultados estables con evidencia suficiente.';
    if (infraRate >= 0.5) { classification = 'INFRA_ERROR'; reason = 'Predominan errores de infraestructura.'; }
    else if (pass > 0 && fail > 0 && successRate >= 0.2 && successRate <= 0.8) { classification = obs >= minObs * 2 ? 'CONFIRMED_FLAKY' : 'SUSPECTED_INSTABILITY'; reason = 'Resultados mixtos PASS/FAIL con tasa intermedia.'; }
    else if (fail > 0 && pass === 0) { classification = 'FUNCTIONAL_FAIL'; reason = 'Fallas consistentes sin pases observados; no se declara flaky.'; }
    return { project_id: projectId, test_case_id: testCaseId, classification, observations: obs, min_observations: minObs, success_rate: successRate, infra_rate: infraRate, variability_ms: variability, evidence: caseEvents.slice(-50).map(e=>({kind:'event',ref:e.event_id})), confidence: conf(obs), reason, calculated_at: now() };
  }

  private filtered(projectId: string, opts: { since?: string; until?: string; mission_id?: string; automation_id?: string; agent_id?: string }) {
    return this.events.listAll(projectId).filter(e => {
      if (opts.since && e.timestamp < opts.since) return false;
      if (opts.until && e.timestamp > opts.until) return false;
      if (opts.mission_id && e.mission_id !== opts.mission_id) return false;
      if (opts.automation_id && e.automation_id !== opts.automation_id) return false;
      if (opts.agent_id && e.agent_id !== opts.agent_id) return false;
      return true;
    });
  }
}
