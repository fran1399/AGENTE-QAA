/**
 * M-35 - Calidad continua y alertas.
 *
 * Coordina datos ya producidos por M-23/M-26/M-28/M-29/M-30/M-31 y delega la
 * deteccion en el AlertEngine de M-29. No crea un segundo motor de metricas,
 * eventos, alertas ni un bus de notificaciones.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { AlertQuery } from '../observability/alert-engine.js';
import type { AlertRecord, AlertRule, ObservabilityEvent } from '../observability/observability-contracts.js';
import { ObservabilityService } from '../observability/observability-service.js';
import type { PipelineService } from '../pipeline/pipeline-service.js';
import type { Mission } from '../orchestration/mission-contracts.js';

export class QualityError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'NOT_AVAILABLE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'QualityError';
  }
}

export interface ContinuousQualityOptions {
  projectId: string;
  observability: ObservabilityService;
  pipeline?: PipelineService;
  pipelineProjectId?: string;
  missions: () => Mission[];
  agents: () => Array<Record<string, unknown>>;
  integrations: () => Array<Record<string, unknown>>;
  m23Metrics: () => Record<string, unknown>;
  traceCounts?: () => Record<string, number>;
  createMission?: (input: { objective: string; context: Record<string, unknown>; priority?: string }) => Record<string, unknown>;
  now?: () => string;
}

interface Collected {
  snapshot: Record<string, any>;
  raw: {
    quality: Record<string, any>;
    health: any[];
    events: ObservabilityEvent[];
    regressions: number;
    unstable: number;
    pipeline: Record<string, any>;
    missions: Record<string, any>;
    agents: Record<string, any>;
    integrations: Record<string, any>;
    security: Record<string, any>;
    persistence: Record<string, any>;
    budgets: Record<string, any>;
  };
}

function countBy(items: Array<Record<string, unknown>>, key: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const value = String(item[key] ?? 'UNKNOWN');
    out[value] = (out[value] ?? 0) + 1;
  }
  return out;
}

export class ContinuousQualityService {
  private readonly now: () => string;

  constructor(private readonly options: ContinuousQualityOptions) {
    this.now = options.now ?? (() => new Date().toISOString());
  }

  get projectId(): string { return this.options.projectId; }

  private alertEngine() { return this.options.observability.alerts; }

  private async collect(): Promise<Collected> {
    const projectId = this.projectId;
    const observability = this.options.observability;
    const events = observability.events.listAll(projectId);
    const quality = observability.metrics.quality(projectId);
    const health = await observability.health.run(projectId);
    const now = this.now();
    const trend = observability.trend(projectId, new Date(Date.now() - 30 * 86400000).toISOString(), now);
    const regressions = trend.findings.filter((f) => f.kind === 'REGRESSION' || f.kind === 'NEGATIVE_TREND').length;
    const testIds = [...new Set(events.flatMap((event) => {
      const value = event.metadata?.test_case_id;
      return typeof value === 'string' ? [value] : [];
    }))].slice(0, 100);
    const flakiness = testIds.map((id) => observability.flakiness(projectId, id));
    const unstable = flakiness.filter((f) => f.classification === 'CONFIRMED_FLAKY' || f.classification === 'SUSPECTED_INSTABILITY').length;

    const executions = this.options.pipeline && this.options.pipelineProjectId
      ? this.options.pipeline.store.listExecutions(this.options.pipelineProjectId)
      : [];
    const results = this.options.pipeline && this.options.pipelineProjectId
      ? this.options.pipeline.store.listResults(this.options.pipelineProjectId)
      : [];
    const lastExecution = executions[0];
    const pipeline = {
      executions: executions.length,
      failed: results.filter((r) => r.status === 'FAIL' || r.status === 'ERROR').length,
      blocked: results.filter((r) => r.status === 'BLOCKED').length,
      inconclusive: results.filter((r) => r.status === 'INCONCLUSIVE').length,
      last_status: lastExecution?.result_status ?? lastExecution?.status ?? 'NONE',
      last_execution_id: lastExecution?.execution_id,
    };

    const missions = this.options.missions();
    const activeMissions = missions.filter((m) => !['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status));
    const missionData = {
      total: missions.length,
      active: activeMissions.length,
      stalled: missions.filter((m) => m.status === 'BLOCKED').length,
      blocked: missions.filter((m) => m.status === 'BLOCKED').length,
      requires_approval: missions.filter((m) => m.status === 'REQUIRES_APPROVAL').length,
      with_budget: missions.filter((m) => m.budget.max_resource_units > 0).length,
    };

    const agents = this.options.agents();
    const agentData = {
      total: agents.length,
      busy: agents.filter((a) => (a.availability as Record<string, unknown> | undefined)?.state === 'BUSY').length,
      unavailable: agents.filter((a) => (a.availability as Record<string, unknown> | undefined)?.state !== 'AVAILABLE').length,
    };

    const integrations = this.options.integrations();
    const integrationData = {
      total: integrations.length,
      configured: integrations.filter((i) => ['CONFIGURED', 'AUTHENTICATED'].includes(String(i.state))).length,
      disconnected: integrations.filter((i) => ['CONFIGURED', 'AUTHENTICATED'].includes(String(i.state))
        && Array.isArray(i.missing_credentials) && (i.missing_credentials as unknown[]).length === 0).length,
      not_configured: integrations.filter((i) => String(i.state) === 'NOT_CONFIGURED').length,
      verified: integrations.filter((i) => ['CONNECTED', 'OPERATIONAL', 'VERIFIED'].includes(String(i.state))).length,
    };

    const securityDenied = events.filter((e) => e.event_type.startsWith('SECURITY_') && e.status === 'DENIED').length;
    const persistenceErrors = health.filter((h) => h.status === 'UNAVAILABLE').length;
    const budgetsExceeded = missions.filter((m) => m.budget.max_resource_units > 0 && m.resource_units_used > m.budget.max_resource_units).length;
    let m23: Record<string, unknown>;
    try { m23 = this.options.m23Metrics(); }
    catch (error) { m23 = { available: false, error: error instanceof Error ? error.message : String(error) }; }

    const snapshot = {
      project_id: projectId,
      generated_at: now,
      sources: [
        'M-23 MetricsEngine', 'M-26 mission snapshots', 'M-28 automation metrics',
        'M-29 MetricsAggregator/AlertEngine', 'M-30 PipelineStore', 'M-21 TraceStore',
      ],
      quality: {
        m29: quality,
        m23,
        flakiness: { analyzed_test_cases: flakiness.length, unstable, analyses: flakiness },
        regressions: { count: regressions, trend_period_days: 30, findings: trend.findings },
      },
      pipeline,
      missions: missionData,
      agents: agentData,
      integrations: integrationData,
      security: { denied_events: securityDenied, source: 'M-29 security events' },
      persistence: { unavailable_components: persistenceErrors, health },
      budgets: { exceeded: budgetsExceeded },
      traceability: this.options.traceCounts?.() ?? {},
      alerts: this.alertEngine().metrics(projectId),
      limitations: [
        'Los indicadores son salidas de motores existentes y conteos directos; no se recalculan formulas de calidad.',
        'Un FAIL no se convierte en APP_BUG: las alertas recomiendan investigar.',
        'Canales EMAIL/WEBHOOK no estan configurados ni verificados.',
      ],
    };
    return {
      snapshot,
      raw: {
        quality,
        health,
        events,
        regressions,
        unstable,
        pipeline,
        missions: missionData,
        agents: agentData,
        integrations: integrationData,
        security: { denied: securityDenied },
        persistence: { errors: persistenceErrors },
        budgets: { exceeded: budgetsExceeded },
      },
    };
  }

  async snapshot(): Promise<Record<string, any>> {
    return (await this.collect()).snapshot;
  }

  async evaluate(): Promise<{ alerts: AlertRecord[]; snapshot: Record<string, any> }> {
    const { snapshot, raw } = await this.collect();
    const created = this.alertEngine().evaluate(this.projectId, {
      metrics: raw.quality,
      health: raw.health,
      events: raw.events,
      quality: { regressions: raw.regressions },
      flakiness: { unstable: raw.unstable },
      pipeline: raw.pipeline,
      missions: raw.missions,
      agents: raw.agents,
      integrations: raw.integrations,
      security: raw.security,
      persistence: raw.persistence,
      budgets: raw.budgets,
      executions: { blocked: raw.pipeline.blocked },
    });
    for (const alert of created) {
      this.emit('ALERT_EVALUATED', alert, 'system', { occurrence_count: alert.occurrence_count });
    }
    return { alerts: created, snapshot };
  }

  listAlerts(query: AlertQuery = {}): AlertRecord[] {
    return this.alertEngine().list(this.projectId, query);
  }

  getAlert(alertId: string): AlertRecord {
    const alert = this.alertEngine().get(this.projectId, alertId);
    if (!alert) throw new QualityError('NOT_FOUND', `Alerta no encontrada: ${alertId}`, 404);
    return alert;
  }

  groups(): ReturnType<AlertEngineGroups> {
    return this.alertEngine().groups(this.projectId);
  }

  acknowledge(alertId: string, actor: string, note = 'acknowledged'): AlertRecord {
    const alert = this.alertEngine().acknowledge(this.projectId, alertId, note, actor);
    if (!alert) throw new QualityError('NOT_FOUND', `Alerta no encontrada: ${alertId}`, 404);
    this.emit('ALERT_ACKNOWLEDGED', alert, actor, { note });
    return alert;
  }

  resolve(alertId: string, actor: string, note = 'resolved'): AlertRecord {
    const alert = this.alertEngine().resolve(this.projectId, alertId, note, actor);
    if (!alert) throw new QualityError('NOT_FOUND', `Alerta no encontrada: ${alertId}`, 404);
    this.emit('ALERT_RESOLVED', alert, actor, { note });
    return alert;
  }

  dismiss(alertId: string, actor: string, note = 'dismissed'): AlertRecord {
    const alert = this.alertEngine().dismiss(this.projectId, alertId, note, actor);
    if (!alert) throw new QualityError('NOT_FOUND', `Alerta no encontrada: ${alertId}`, 404);
    this.emit('ALERT_DISMISSED', alert, actor, { note });
    return alert;
  }

  assign(alertId: string, owner: string, actor: string): AlertRecord {
    if (!owner.trim()) throw new QualityError('VALIDATION_ERROR', 'owner es obligatorio', 400);
    const alert = this.alertEngine().assign(this.projectId, alertId, owner, actor);
    if (!alert) throw new QualityError('NOT_FOUND', `Alerta no encontrada: ${alertId}`, 404);
    this.emit('ALERT_ASSIGNED', alert, actor, { owner });
    return alert;
  }

  listRules(): AlertRule[] { return this.alertEngine().listRules(this.projectId); }

  saveRule(rule: AlertRule): AlertRule {
    try { return this.alertEngine().saveRule(rule); }
    catch (error) { throw new QualityError('VALIDATION_ERROR', error instanceof Error ? error.message : String(error), 400); }
  }

  toggleRule(ruleId: string, enabled: boolean): AlertRule {
    const rule = this.alertEngine().setRuleEnabled(ruleId, enabled, this.projectId);
    if (!rule) throw new QualityError('NOT_FOUND', `Regla no encontrada: ${ruleId}`, 404);
    return rule;
  }

  async act(alertId: string, action: string, actor: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const alert = this.getAlert(alertId);
    const normalized = action.toUpperCase();
    let outcome: Record<string, unknown>;
    if (normalized === 'CREATE_MISSION' || normalized === 'REQUEST_ANALYSIS') {
      if (!this.options.createMission) throw new QualityError('NOT_AVAILABLE', 'No hay creador de misiones M-26 configurado', 503);
      const mission = this.options.createMission({
        objective: `${normalized === 'CREATE_MISSION' ? 'Investigar' : 'Analizar'} alerta ${alert.type}: ${alert.description}`,
        context: {
          alert_id: alert.alert_id,
          alert_type: alert.type,
          severity: alert.severity,
          correlation: alert.correlation ?? {},
          evidence: alert.evidence,
        },
        priority: alert.severity === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
      });
      outcome = { action: normalized, mission, requires_external_approval: false };
    } else if (normalized === 'RECOMMEND_EXECUTION') {
      outcome = {
        action: normalized,
        recommendation: 'Ejecutar una regresion completa o la suite afectada y revisar la evidencia antes de confirmar un defecto.',
        requires_human_confirmation: true,
        executed: false,
      };
    } else if (normalized === 'GENERATE_REPORT') {
      const snapshot = await this.snapshot();
      const dir = join(this.options.observability.rootDir, 'quality-reports');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `alert-${alert.alert_id}-${Date.now()}.json`);
      writeFileSync(file, JSON.stringify({ generated_at: this.now(), alert, snapshot }, null, 2), 'utf8');
      outcome = { action: normalized, report_path: file, persisted: true };
    } else if (normalized === 'NOTIFY') {
      const channel = String(params.channel ?? 'IN_APP').toUpperCase();
      const delivered = channel === 'IN_APP' || channel === 'SSE';
      const record = {
        notification_id: `NTF-${randomUUID()}`,
        created_at: this.now(),
        alert_id: alert.alert_id,
        project_id: this.projectId,
        channel,
        delivered,
        status: delivered ? 'DELIVERED_LOCAL' : 'NOT_CONFIGURED',
        recipients: Array.isArray(params.recipients) ? params.recipients : [],
        message: `Alerta ${alert.severity} ${alert.type}: ${alert.description}`,
        actor,
      };
      this.appendNotification(record);
      outcome = { action: normalized, notification: record };
    } else {
      throw new QualityError('VALIDATION_ERROR', `Accion no soportada: ${action}`, 400);
    }
    this.alertEngine().note(this.projectId, alertId, `action:${normalized} -> ${JSON.stringify(outcome).slice(0, 500)}`, actor);
    this.emit('ALERT_ACTION', alert, actor, { action: normalized, outcome_summary: outcome });
    return { alert_id: alertId, ...outcome };
  }

  notifications(limit = 100): Array<Record<string, unknown>> {
    const file = this.notificationsFile();
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(500, limit))).map((line) => {
      try { return JSON.parse(line) as Record<string, unknown>; } catch { return { corrupt: true, line }; }
    });
  }

  private notificationsFile(): string {
    return join(this.options.observability.rootDir, 'quality-notifications.jsonl');
  }

  private appendNotification(record: Record<string, unknown>): void {
    mkdirSync(this.options.observability.rootDir, { recursive: true });
    appendFileSync(this.notificationsFile(), `${JSON.stringify(record)}\n`, 'utf8');
  }

  private emit(eventType: string, alert: AlertRecord, actor: string, metadata: Record<string, unknown>): void {
    this.options.observability.emit({
      project_id: this.projectId,
      event_type: eventType,
      source: 'm35-quality',
      severity: alert.severity,
      status: alert.status,
      mission_id: alert.correlation?.mission_id,
      execution_id: alert.correlation?.execution_id,
      trace_id: alert.correlation?.trace_id,
      metadata: { alert_id: alert.alert_id, group_key: alert.group_key, owner: alert.owner, actor, ...metadata },
    });
  }
}

// Tipo auxiliar para no acoplar la vista al import del AlertEngine.
type AlertEngineGroups = () => Array<{ group_key: string; count: number; open: number; severity: string; alert_ids: string[] }>;
