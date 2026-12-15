import { existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventStore } from './event-store.js';
import { EventCollector } from './event-collector.js';
import { EventCorrelator } from './event-correlator.js';
import { MetricsAggregator } from './metrics-aggregator.js';
import { HealthMonitor, type HealthProbe } from './health-monitor.js';
import { AlertEngine } from './alert-engine.js';
import { TrendAnalyzer } from './trend-analyzer.js';
import { RecommendationEngine } from './recommendation-engine.js';
import type { AlertRecord, AgentMetricsSnapshot, AutomationMetricsSnapshot, FlakinessAnalysisResult, HealthCheckResult, ObservabilityEvent, QualityMetricsSnapshot, RecommendationRecord, TrendAnalysis } from './observability-contracts.js';

function repoRoot(): string { return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url))))); }

export interface ObservabilityServiceOptions {
  rootDir?: string;
}

export class ObservabilityService {
  readonly rootDir: string;
  readonly events: EventStore;
  readonly collector: EventCollector;
  readonly correlator: EventCorrelator;
  readonly metrics: MetricsAggregator;
  readonly health: HealthMonitor;
  readonly alerts: AlertEngine;
  readonly trends: TrendAnalyzer;
  readonly recommendations: RecommendationEngine;

  constructor(opts: ObservabilityServiceOptions = {}) {
    this.rootDir = resolve(opts.rootDir ?? resolve(repoRoot(), 'automation/.observability'));
    mkdirSync(this.rootDir, { recursive: true });
    this.events = new EventStore(this.rootDir);
    this.collector = new EventCollector(this.events);
    this.correlator = new EventCorrelator(this.events);
    this.metrics = new MetricsAggregator(this.events);
    this.alerts = new AlertEngine(this.rootDir);
    this.health = new HealthMonitor(this.rootDir, defaultProbes(repoRoot(), this.rootDir));
    this.trends = new TrendAnalyzer(this.events, this.metrics);
    this.recommendations = new RecommendationEngine();
  }

  emit(event: Omit<ObservabilityEvent, 'event_id' | 'timestamp'> & { event_id?: string; timestamp?: string }): ObservabilityEvent {
    return this.collector.emit(event);
  }

  async snapshot(projectId: string, opts: { since?: string; until?: string } = {}): Promise<{
    quality: QualityMetricsSnapshot;
    health: HealthCheckResult[];
    alerts: AlertRecord[];
    recommendations: RecommendationRecord[];
  }> {
    const quality = this.metrics.quality(projectId, opts);
    const health = await this.health.run(projectId);
    const newAlerts = this.alerts.evaluate(projectId, { metrics: quality, health, events: this.events.listAll(projectId) });
    const allAlerts = this.alerts.list(projectId);
    const recs = this.recommendations.generate({ projectId, quality, health, alerts: allAlerts });
    return { quality, health, alerts: allAlerts.length ? allAlerts : newAlerts, recommendations: recs };
  }

  agentMetrics(projectId: string, agentId: string, opts: { since?: string; until?: string } = {}): AgentMetricsSnapshot {
    return this.metrics.agent(projectId, agentId, opts);
  }
  automationMetrics(projectId: string, automationId?: string, opts: { since?: string; until?: string } = {}): AutomationMetricsSnapshot {
    return this.metrics.automation(projectId, automationId, opts);
  }
  flakiness(projectId: string, testCaseId: string, opts: { since?: string; until?: string; min_observations?: number } = {}): FlakinessAnalysisResult {
    return this.metrics.flakiness(projectId, testCaseId, opts);
  }
  trend(projectId: string, since: string, until: string, granularity: 'day' | 'week' = 'day'): TrendAnalysis {
    return this.trends.analyze(projectId, { since, until, granularity });
  }

  /** Integración M-26: registra eventos de misión desde estado de misión. */
  recordMissionState(projectId: string, mission: { mission_id: string; status: string; trace_id?: string; correlation_id?: string; source?: string; metadata?: Record<string, unknown> }): ObservabilityEvent {
    const typeMap: Record<string, any> = {
      PENDING: 'MISSION_CREATED', PLANNING: 'MISSION_PLANNED', RUNNING: 'MISSION_STARTED',
      BLOCKED: 'MISSION_BLOCKED', COMPLETED: 'MISSION_COMPLETED', FAILED: 'MISSION_FAILED',
    };
    const eventType = typeMap[mission.status] ?? 'MISSION_CREATED';
    return this.emit({ project_id: projectId, event_type: eventType, mission_id: mission.mission_id, source: mission.source ?? 'm26-orchestrator', severity: mission.status === 'FAILED' || mission.status === 'BLOCKED' ? 'HIGH' : 'INFO', status: mission.status, trace_id: mission.trace_id, correlation_id: mission.correlation_id, metadata: mission.metadata ?? {} });
  }

  /** Integración M-12/M-23: ingesta historial de ejecuciones como eventos observables. */
  ingestExecutionHistory(projectId: string, entries: Array<{ test_case_id: string; status: string; duration_ms?: number; executed_at?: string; execution_id?: string; failure_classification?: string; evidence_ids?: string[]; metadata?: Record<string, unknown> }>, source = 'm12-history'): ObservabilityEvent[] {
    const out: ObservabilityEvent[] = [];
    for (const e of entries) {
      const ts = e.executed_at ?? new Date().toISOString();
      const execId = e.execution_id ?? `HIST-${e.test_case_id}-${ts}`;
      out.push(this.emit({ project_id: projectId, event_type: 'EXECUTION_FINISHED', execution_id: execId, source, severity: e.status === 'PASS' ? 'INFO' : e.status === 'ERROR' ? 'HIGH' : 'MEDIUM', status: e.status, timestamp: ts, metadata: { test_case_id: e.test_case_id, duration_ms: e.duration_ms ?? 0, failure_kind: e.failure_classification, evidence_ids: e.evidence_ids ?? [], ...(e.metadata ?? {}) } } as any));
      if (e.status === 'PASS') out.push(this.emit({ project_id: projectId, event_type: 'CASE_PASS', execution_id: execId, source, severity: 'INFO', timestamp: ts, metadata: { test_case_id: e.test_case_id, duration_ms: e.duration_ms ?? 0 } } as any));
      else if (e.status === 'FAIL') out.push(this.emit({ project_id: projectId, event_type: 'CASE_FAIL', execution_id: execId, source, severity: 'MEDIUM', timestamp: ts, metadata: { test_case_id: e.test_case_id, duration_ms: e.duration_ms ?? 0, failure_kind: e.failure_classification } } as any));
      else if (e.status === 'ERROR') out.push(this.emit({ project_id: projectId, event_type: 'INFRA_ERROR', execution_id: execId, source, severity: 'HIGH', timestamp: ts, metadata: { test_case_id: e.test_case_id, duration_ms: e.duration_ms ?? 0, failure_kind: e.failure_classification ?? 'INFRASTRUCTURE' } } as any));
    }
    return out;
  }
}

function defaultProbes(repo: string, obsRoot: string): HealthProbe[] {
  return [
    {
      component: 'observability.persistence',
      check: async () => {
        const exists = existsSync(obsRoot);
        return { status: exists ? 'HEALTHY' : 'UNAVAILABLE', observation: exists ? `Observability root exists: ${obsRoot}` : `Missing observability root: ${obsRoot}`, evidence: [{ kind: 'health', ref: obsRoot }] };
      },
    },
    {
      component: 'contracts.validator',
      check: async () => {
        const p = resolve(repo, 'qa/tools/validate_contracts.py');
        return { status: existsSync(p) ? 'HEALTHY' : 'UNAVAILABLE', observation: existsSync(p) ? 'Contract validator present' : 'Contract validator missing', evidence: [{ kind: 'health', ref: p }] };
      },
    },
    {
      component: 'runner.build',
      check: async () => {
        const p = resolve(repo, 'automation/.dist/runner/runner.js');
        return { status: existsSync(p) ? 'HEALTHY' : 'DEGRADED', observation: existsSync(p) ? 'Runner build present' : 'Runner build missing (run build:runner)', evidence: [{ kind: 'health', ref: p }], recommendation: existsSync(p) ? 'No action required.' : 'Run npm run build:runner before real execution.' };
      },
    },
    {
      component: 'traceability.store',
      check: async () => {
        const p = resolve(repo, 'automation/.traceability');
        const exists = existsSync(p);
        return { status: exists ? 'HEALTHY' : 'DEGRADED', observation: exists ? 'Traceability store directory present' : 'Traceability store directory not present yet', evidence: [{ kind: 'health', ref: p }] };
      },
    },
  ];
}
