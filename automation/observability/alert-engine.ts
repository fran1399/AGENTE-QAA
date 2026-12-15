/**
 * M-29 AlertEngine, extendido por M-35.
 *
 * Un unico motor de alertas: reglas persistentes y configurables, dedupe,
 * agrupacion, ciclo de vida (OPEN/ACKNOWLEDGED/RESOLVED/DISMISSED), owner,
 * correlacion y evidencia. M-35 lo alimenta con datos de M-23/M-26/M-28/M-29/
 * M-30/M-31/M-34; no hay un segundo motor.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AlertRecord, AlertRule, AlertStatus, MetricEvidenceRef, ObservabilitySeverity } from './observability-contracts.js';

const FILE = 'alerts.json';
const RULES_FILE = 'alert-rules.json';

export interface AlertQuery {
  status?: AlertStatus;
  severity?: ObservabilitySeverity;
  mission_id?: string;
  execution_id?: string;
  owner?: string;
  group_key?: string;
  limit?: number;
  offset?: number;
}

type Hit = {
  description: string;
  evidence: MetricEvidenceRef[];
  source: string;
  correlation?: AlertRecord['correlation'];
};

function safeProject(projectId: string): string {
  return projectId.replace(/[^A-Za-z0-9_-]/g, '_');
}

function severityRank(severity: ObservabilitySeverity): number {
  return { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 }[severity] ?? 5;
}

export class AlertEngine {
  private readonly rootDir: string;
  private readonly initialRules: AlertRule[];

  constructor(rootDir: string, rules: AlertRule[] = []) {
    this.rootDir = resolve(rootDir);
    this.initialRules = rules;
    mkdirSync(this.rootDir, { recursive: true });
  }

  private projectDir(projectId: string): string {
    const dir = join(this.rootDir, safeProject(projectId));
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private file(projectId: string): string { return join(this.projectDir(projectId), FILE); }

  private rulesPath(): string { return join(this.rootDir, RULES_FILE); }

  private backupCorrupt(file: string): void {
    try { writeFileSync(`${file}.corrupt-${Date.now()}`, readFileSync(file)); } catch { /* best effort */ }
  }

  private read(projectId: string): AlertRecord[] {
    const file = this.file(projectId);
    if (!existsSync(file)) return [];
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { alerts?: AlertRecord[] };
      return Array.isArray(parsed.alerts) ? parsed.alerts : [];
    } catch {
      // Se conserva el original y se informa vacio; no se inventan alertas.
      this.backupCorrupt(file);
      return [];
    }
  }

  private write(projectId: string, alerts: AlertRecord[]): void {
    const file = this.file(projectId);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, project_id: projectId, updated_at: new Date().toISOString(), alerts }, null, 2), 'utf8');
    try { renameSync(tmp, file); }
    catch { try { writeFileSync(file, readFileSync(tmp)); } finally { /* noop */ } }
  }

  // -------------------------------------------------------------------------
  // Reglas configurables y persistentes
  // -------------------------------------------------------------------------

  private readRulesFile(): AlertRule[] | null {
    const file = this.rulesPath();
    if (!existsSync(file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { rules?: AlertRule[] };
      return Array.isArray(parsed.rules) ? parsed.rules : null;
    } catch {
      this.backupCorrupt(file);
      return null;
    }
  }

  private writeRules(rules: AlertRule[]): void {
    const file = this.rulesPath();
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema_version: 1, updated_at: new Date().toISOString(), rules }, null, 2), 'utf8');
    renameSync(tmp, file);
  }

  private baseRules(): AlertRule[] {
    const stored = this.readRulesFile();
    if (stored) return stored;
    return this.initialRules.length ? this.initialRules : defaultRules();
  }

  listRules(projectId?: string): AlertRule[] {
    return this.baseRules().filter((rule) => !rule.project_id || !projectId || rule.project_id === projectId);
  }

  saveRule(rule: AlertRule): AlertRule {
    if (!rule || typeof rule.rule_id !== 'string' || !rule.rule_id.trim()) throw new Error('rule_id es obligatorio');
    if (!rule.type || typeof rule.type !== 'string') throw new Error('type es obligatorio');
    if (!['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(rule.severity)) throw new Error('severity invalida');
    const rules = this.baseRules();
    const index = rules.findIndex((r) => r.rule_id === rule.rule_id && (r.project_id ?? null) === (rule.project_id ?? null));
    const normalized: AlertRule = {
      ...rule,
      enabled: rule.enabled !== false,
      description: rule.description || `Regla ${rule.type}`,
    };
    if (index >= 0) rules[index] = normalized;
    else rules.push(normalized);
    this.writeRules(rules);
    return normalized;
  }

  setRuleEnabled(ruleId: string, enabled: boolean, projectId?: string): AlertRule | null {
    const rules = this.baseRules();
    const rule = rules.find((r) => r.rule_id === ruleId && (!projectId || !r.project_id || r.project_id === projectId));
    if (!rule) return null;
    rule.enabled = enabled;
    this.writeRules(rules);
    return rule;
  }

  // -------------------------------------------------------------------------
  // Evaluacion
  // -------------------------------------------------------------------------

  evaluate(projectId: string, input: {
    metrics?: any;
    health?: any[];
    events?: any[];
    context?: Record<string, unknown>;
    quality?: Record<string, unknown>;
    pipeline?: Record<string, unknown>;
    missions?: Record<string, unknown>;
    agents?: Record<string, unknown>;
    integrations?: Record<string, unknown>;
    security?: Record<string, unknown>;
    persistence?: Record<string, unknown>;
    flakiness?: Record<string, unknown>;
    executions?: Record<string, unknown>;
    budgets?: Record<string, unknown>;
  }): AlertRecord[] {
    const alerts = this.read(projectId);
    const created: AlertRecord[] = [];
    for (const rule of this.listRules(projectId).filter((r) => r.enabled)) {
      const hit = this.ruleHit(rule, input);
      if (hit) created.push(this.upsert(alerts, projectId, rule, hit));
    }
    this.write(projectId, alerts);
    return created;
  }

  upsert(alerts: AlertRecord[], projectId: string, rule: AlertRule, hit: Hit): AlertRecord {
    const correlationKey = hit.correlation?.mission_id
      ?? hit.correlation?.execution_id
      ?? hit.correlation?.trace_id
      ?? 'global';
    const dedupKey = `${rule.rule_id}:${rule.type}:${hit.source}:${correlationKey}`;
    const groupKey = `${rule.type}:${hit.source}`;
    const now = new Date().toISOString();
    const existing = alerts.find((a) => a.dedup_key === dedupKey && a.status !== 'RESOLVED' && a.status !== 'DISMISSED');
    if (existing) {
      existing.updated_at = now;
      existing.last_seen_at = now;
      existing.occurrence_count += 1;
      existing.evidence = [...existing.evidence, ...hit.evidence].slice(-20);
      existing.correlation = {
        ...(existing.correlation ?? {}),
        ...(hit.correlation ?? {}),
        event_ids: [...new Set([...(existing.correlation?.event_ids ?? []), ...(hit.correlation?.event_ids ?? [])])].slice(-20),
      };
      existing.history.push({ at: now, status: existing.status, note: 'duplicate suppressed/incremented' });
      return existing;
    }
    const alert: AlertRecord = {
      alert_id: `ALT-${randomUUID()}`,
      dedup_key: dedupKey,
      group_key: groupKey,
      type: rule.type,
      severity: rule.severity,
      project_id: projectId,
      source: hit.source,
      description: hit.description,
      evidence: hit.evidence.slice(-20),
      created_at: now,
      updated_at: now,
      last_seen_at: now,
      status: 'OPEN',
      recommendation: rule.description,
      history: [{ at: now, status: 'OPEN', note: 'created' }],
      occurrence_count: 1,
      owner: null,
      rule_id: rule.rule_id,
      correlation: hit.correlation,
      actions: rule.actions ?? ['ACKNOWLEDGE', 'RESOLVE', 'DISMISS', 'ASSIGN', 'CREATE_MISSION', 'GENERATE_REPORT', 'NOTIFY_LOCAL'],
    };
    alerts.push(alert);
    return alert;
  }

  // -------------------------------------------------------------------------
  // Gestion
  // -------------------------------------------------------------------------

  list(projectId: string, filter?: AlertStatus | AlertQuery): AlertRecord[] {
    const all = this.read(projectId);
    const query: AlertQuery = typeof filter === 'string' ? { status: filter } : (filter ?? {});
    const filtered = all.filter((a) =>
      (!query.status || a.status === query.status)
      && (!query.severity || a.severity === query.severity)
      && (!query.mission_id || a.correlation?.mission_id === query.mission_id)
      && (!query.execution_id || a.correlation?.execution_id === query.execution_id)
      && (!query.owner || a.owner === query.owner)
      && (!query.group_key || a.group_key === query.group_key));
    const sorted = filtered.slice().sort((a, b) =>
      severityRank(a.severity) - severityRank(b.severity) || b.updated_at.localeCompare(a.updated_at));
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.max(1, Math.min(500, query.limit ?? 100));
    return sorted.slice(offset, offset + limit);
  }

  get(projectId: string, alertId: string): AlertRecord | null {
    return this.read(projectId).find((a) => a.alert_id === alertId) ?? null;
  }

  groups(projectId: string): Array<{ group_key: string; count: number; open: number; severity: ObservabilitySeverity; alert_ids: string[] }> {
    const grouped = new Map<string, AlertRecord[]>();
    for (const alert of this.read(projectId)) {
      const key = alert.group_key ?? `${alert.type}:${alert.source}`;
      grouped.set(key, [...(grouped.get(key) ?? []), alert]);
    }
    return [...grouped.entries()].map(([group_key, alerts]) => ({
      group_key,
      count: alerts.length,
      open: alerts.filter((a) => a.status === 'OPEN' || a.status === 'ACKNOWLEDGED').length,
      severity: alerts.slice().sort((a, b) => severityRank(a.severity) - severityRank(b.severity))[0].severity,
      alert_ids: alerts.map((a) => a.alert_id),
    })).sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  }

  private transition(projectId: string, alertId: string, status: AlertStatus, note: string, actor?: string): AlertRecord | null {
    const alerts = this.read(projectId);
    const alert = alerts.find((a) => a.alert_id === alertId);
    if (!alert) return null;
    alert.status = status;
    alert.updated_at = new Date().toISOString();
    alert.history.push({ at: alert.updated_at, status, note, ...(actor ? { actor } : {}) });
    this.write(projectId, alerts);
    return alert;
  }

  acknowledge(projectId: string, alertId: string, note = 'acknowledged', actor?: string): AlertRecord | null {
    return this.transition(projectId, alertId, 'ACKNOWLEDGED', note, actor);
  }

  resolve(projectId: string, alertId: string, note = 'resolved', actor?: string): AlertRecord | null {
    return this.transition(projectId, alertId, 'RESOLVED', note, actor);
  }

  dismiss(projectId: string, alertId: string, note = 'dismissed', actor?: string): AlertRecord | null {
    return this.transition(projectId, alertId, 'DISMISSED', note, actor);
  }

  note(projectId: string, alertId: string, note: string, actor?: string): AlertRecord | null {
    const alerts = this.read(projectId);
    const alert = alerts.find((a) => a.alert_id === alertId);
    if (!alert) return null;
    alert.updated_at = new Date().toISOString();
    alert.history.push({ at: alert.updated_at, status: alert.status, note, ...(actor ? { actor } : {}) });
    this.write(projectId, alerts);
    return alert;
  }

  assign(projectId: string, alertId: string, owner: string, actor?: string): AlertRecord | null {
    const alerts = this.read(projectId);
    const alert = alerts.find((a) => a.alert_id === alertId);
    if (!alert) return null;
    alert.owner = owner;
    alert.updated_at = new Date().toISOString();
    alert.history.push({ at: alert.updated_at, status: alert.status, note: `assigned to ${owner}`, ...(actor ? { actor } : {}) });
    this.write(projectId, alerts);
    return alert;
  }

  metrics(projectId: string): Record<string, unknown> {
    const alerts = this.read(projectId);
    const byStatus: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    for (const alert of alerts) {
      byStatus[alert.status] = (byStatus[alert.status] ?? 0) + 1;
      bySeverity[alert.severity] = (bySeverity[alert.severity] ?? 0) + 1;
    }
    return { total: alerts.length, by_status: byStatus, by_severity: bySeverity, groups: this.groups(projectId).length };
  }

  // -------------------------------------------------------------------------
  // Deteccion por regla
  // -------------------------------------------------------------------------

  private ruleHit(rule: AlertRule, input: any): Hit | null {
    const m = input.metrics;
    const health = input.health ?? [];
    const events = input.events ?? [];
    const correlation = eventCorrelation(events);
    const evidenceFromEvents = (filter: (e: any) => boolean): MetricEvidenceRef[] =>
      events.filter(filter).slice(-5).map((e: any) => ({ kind: 'event', ref: String(e.event_id ?? e.event_type ?? 'event') }));
    switch (rule.type) {
      case 'FAILURE_SPIKE':
        if (m && m.failure_rate >= (rule.threshold ?? 0.4) && (m.cases ?? 0) >= 5) {
          return { description: `Tasa de fallas elevada: ${m.failure_rate}`, evidence: m.evidence ?? [], source: 'metrics', correlation };
        }
        return null;
      case 'INFRA_ERROR_SPIKE':
        if (m && m.breakdown?.infrastructure_failures >= (rule.threshold ?? 3)) {
          return { description: `Errores de infraestructura elevados: ${m.breakdown.infrastructure_failures}`, evidence: m.evidence ?? [], source: 'metrics', correlation };
        }
        return null;
      case 'MISSION_STALLED':
        if ((input.missions?.stalled ?? 0) >= (rule.threshold ?? 1) || events.some((e: any) => e.event_type === 'MISSION_BLOCKED' || e.status === 'STALLED')) {
          return { description: 'Mision bloqueada o estancada', evidence: evidenceFromEvents((e: any) => e.event_type === 'MISSION_BLOCKED' || e.status === 'STALLED'), source: 'missions', correlation };
        }
        return null;
      case 'UNHEALTHY_COMPONENT':
        { const bad = health.filter((h: any) => ['UNAVAILABLE', 'BLOCKED', 'DEGRADED'].includes(h.status));
          if (bad.length) return { description: `Componentes no saludables: ${bad.map((b: any) => b.component).join(', ')}`, evidence: bad.map((b: any) => ({ kind: 'health', ref: String(b.check_id ?? b.component) })), source: 'health' };
          return null; }
      case 'MISSING_EVIDENCE':
        if (m && m.unconfirmed_results > 0) return { description: `Resultados sin evidencia/validacion confirmada: ${m.unconfirmed_results}`, evidence: m.evidence ?? [], source: 'metrics', correlation };
        return null;
      case 'CONTRACT_INVALID':
        if (events.some((e: any) => e.metadata?.contract_invalid === true || e.event_type === 'CONTRACT_INVALID')) {
          return { description: 'Contrato invalido detectado', evidence: evidenceFromEvents((e: any) => e.metadata?.contract_invalid === true || e.event_type === 'CONTRACT_INVALID'), source: 'contracts', correlation };
        }
        return null;
      case 'DURATION_ANOMALY':
        if (m && m.duration_ms_p95 && m.duration_ms_avg && m.duration_ms_p95 > m.duration_ms_avg * 3 && m.executions >= 5) {
          return { description: `Anomalia de duracion p95=${m.duration_ms_p95} avg=${m.duration_ms_avg}`, evidence: m.evidence ?? [], source: 'metrics', correlation };
        }
        return null;
      case 'FLAKY_INCREASE':
        if ((input.flakiness?.unstable ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Tests inestables: ${input.flakiness.unstable}`, evidence: [{ kind: 'memory', ref: 'flakiness' }], source: 'flakiness' };
        }
        return null;
      case 'REGRESSION':
        if ((input.quality?.regressions ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Regresiones detectadas: ${input.quality.regressions}`, evidence: [{ kind: 'event', ref: 'trend-regression' }], source: 'trends' };
        }
        return null;
      case 'QUALITY_DEGRADATION':
        if (m && (m.executions ?? 0) >= 5 && m.success_rate < (rule.threshold ?? 0.8)) {
          return { description: `Calidad degradada: success_rate=${m.success_rate}`, evidence: m.evidence ?? [], source: 'metrics', correlation };
        }
        return null;
      case 'BLOCKED_EXECUTIONS':
        if ((input.executions?.blocked ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Ejecuciones bloqueadas: ${input.executions.blocked}`, evidence: events.filter((e: any) => e.status === 'BLOCKED').slice(-5).map((e: any) => ({ kind: 'event', ref: String(e.event_id) })), source: 'executions', correlation };
        }
        return null;
      case 'BUDGET_EXCEEDED':
        if ((input.budgets?.exceeded ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Presupuestos excedidos: ${input.budgets.exceeded}`, evidence: [{ kind: 'execution', ref: 'budget' }], source: 'budgets' };
        }
        return null;
      case 'AGENT_UNAVAILABLE':
        if ((input.agents?.unavailable ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Agentes no disponibles: ${input.agents.unavailable}`, evidence: [{ kind: 'health', ref: 'agents' }], source: 'agents' };
        }
        return null;
      case 'INTEGRATION_DISCONNECTED':
        if ((input.integrations?.disconnected ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Integraciones desconectadas: ${input.integrations.disconnected}`, evidence: [{ kind: 'health', ref: 'integrations' }], source: 'integrations' };
        }
        return null;
      case 'CICD_FAILURE':
        if ((input.pipeline?.failed ?? 0) >= (rule.threshold ?? 1) || ['FAIL', 'ERROR', 'BLOCKED'].includes(String(input.pipeline?.last_status))) {
          return { description: `Fallos CI/CD: ${input.pipeline?.failed ?? 0} (ultimo ${input.pipeline?.last_status ?? 'n/d'})`, evidence: [{ kind: 'execution', ref: String(input.pipeline?.last_execution_id ?? 'pipeline') }], source: 'pipeline', correlation };
        }
        return null;
      case 'SECURITY_RISK':
        if ((input.security?.denied ?? 0) >= (rule.threshold ?? 1) || (input.security?.pending_approvals ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Riesgo de seguridad: denied=${input.security?.denied ?? 0} pending=${input.security?.pending_approvals ?? 0}`, evidence: [{ kind: 'event', ref: 'security' }], source: 'security' };
        }
        return null;
      case 'PERSISTENCE_ERROR':
        if ((input.persistence?.errors ?? 0) >= (rule.threshold ?? 1)) {
          return { description: `Errores de persistencia: ${input.persistence.errors}`, evidence: [{ kind: 'health', ref: 'persistence' }], source: 'persistence' };
        }
        return null;
      default:
        return null;
    }
  }
}

function eventCorrelation(events: any[]): AlertRecord['correlation'] {
  const mission = events.find((e) => typeof e.mission_id === 'string')?.mission_id;
  const execution = events.find((e) => typeof e.execution_id === 'string')?.execution_id;
  const trace = events.find((e) => typeof e.trace_id === 'string')?.trace_id;
  const ids = events.map((e) => String(e.event_id ?? '')).filter(Boolean).slice(-20);
  return {
    ...(mission ? { mission_id: mission } : {}),
    ...(execution ? { execution_id: execution } : {}),
    ...(trace ? { trace_id: trace } : {}),
    ...(ids.length ? { event_ids: ids } : {}),
  };
}

function defaultRules(): AlertRule[] {
  return [
    { rule_id: 'R1', type: 'FAILURE_SPIKE', enabled: true, severity: 'HIGH', description: 'Investigar aumento de fallas; revisar evidencia y clasificar antes de confirmar APP_BUG.', threshold: 0.4 },
    { rule_id: 'R2', type: 'INFRA_ERROR_SPIKE', enabled: true, severity: 'HIGH', description: 'Revisar infraestructura/runner/adaptadores; no clasificar como defecto funcional automaticamente.', threshold: 3 },
    { rule_id: 'R3', type: 'MISSION_STALLED', enabled: true, severity: 'MEDIUM', description: 'Revisar mision bloqueada/estancada y dependencias.' },
    { rule_id: 'R4', type: 'UNHEALTHY_COMPONENT', enabled: true, severity: 'HIGH', description: 'Restaurar componente o marcar alcance como bloqueado/degradado con evidencia.' },
    { rule_id: 'R5', type: 'MISSING_EVIDENCE', enabled: true, severity: 'MEDIUM', description: 'Completar evidencia antes de confirmar resultados (NO EVIDENCE = NO CONFIRMED RESULT).' },
    { rule_id: 'R6', type: 'CONTRACT_INVALID', enabled: true, severity: 'HIGH', description: 'Corregir contrato/artefacto invalido; no transformar resultado.' },
    { rule_id: 'R7', type: 'DURATION_ANOMALY', enabled: true, severity: 'MEDIUM', description: 'Investigar incremento anormal de duracion.' },
    { rule_id: 'R8', type: 'FLAKY_INCREASE', enabled: true, severity: 'MEDIUM', description: 'Revisar tests inestables; no confirmar APP_BUG sin evidencia.', threshold: 1 },
    { rule_id: 'R9', type: 'REGRESSION', enabled: true, severity: 'HIGH', description: 'Revisar regresion de calidad y evidencia asociada.', threshold: 1 },
    { rule_id: 'R10', type: 'QUALITY_DEGRADATION', enabled: true, severity: 'HIGH', description: 'Investigar deterioro de calidad antes de declarar PASS.', threshold: 0.8 },
    { rule_id: 'R11', type: 'BLOCKED_EXECUTIONS', enabled: true, severity: 'MEDIUM', description: 'Desbloquear ejecuciones y registrar causas.', threshold: 1 },
    { rule_id: 'R12', type: 'BUDGET_EXCEEDED', enabled: true, severity: 'HIGH', description: 'Revisar presupuesto/consumo y detener nuevas ejecuciones si corresponde.', threshold: 1 },
    { rule_id: 'R13', type: 'AGENT_UNAVAILABLE', enabled: true, severity: 'MEDIUM', description: 'Revisar disponibilidad de agentes; no simular actividad.', threshold: 1 },
    { rule_id: 'R14', type: 'INTEGRATION_DISCONNECTED', enabled: true, severity: 'MEDIUM', description: 'Revisar integraciones desconectadas; no declarar conexion sin evidencia.', threshold: 1 },
    { rule_id: 'R15', type: 'CICD_FAILURE', enabled: true, severity: 'HIGH', description: 'Revisar fallo de CI/CD y artefactos.', threshold: 1 },
    { rule_id: 'R16', type: 'SECURITY_RISK', enabled: true, severity: 'CRITICAL', description: 'Revisar eventos de seguridad y aprobaciones pendientes.', threshold: 1 },
    { rule_id: 'R17', type: 'PERSISTENCE_ERROR', enabled: true, severity: 'CRITICAL', description: 'Revisar persistencia/almacenamiento; puede afectar evidencia.', threshold: 1 },
  ];
}
