/**
 * M-37 - Auditoria integral, integridad de evidencia y mapeo de controles.
 *
 * Reutiliza M-21 (trazabilidad), M-29 (eventos), M-34 (seguridad), M-36
 * (evaluaciones) y M-31 (API). No crea otro motor de trazabilidad ni de
 * seguridad: agrega paquetes verificables y controles de cumplimiento.
 *
 * Un hash demuestra integridad del contenido, NO una firma digital.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import type { PipelineService } from '../pipeline/pipeline-service.js';
import type { TraceStore } from '../traceability/trace-store.js';
import type { TraceNode } from '../traceability/trace-base.js';
import type { EvaluationService } from '../evaluation/evaluation-service.js';
import type { AdminApproval, SecurityEvent } from '../security/security-contracts.js';
import type { ApiAuditRecord } from '../api/api-contracts.js';

export class AuditError extends Error {
  constructor(readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT', message: string, readonly status: number) {
    super(message); this.name = 'AuditError';
  }
}

export interface AuditExtras {
  security_events?: SecurityEvent[];
  admin_approvals?: AdminApproval[];
  api_audit?: ApiAuditRecord[];
}

export interface AuditScope {
  kind: 'project' | 'release' | 'mission' | 'execution' | 'period' | 'requirement' | 'evaluation' | 'incident';
  value?: string;
  from?: string;
  to?: string;
}

export interface EvidenceRecord {
  evidence_id: string;
  origin: 'M-21' | 'M-30' | 'M-36' | 'M-34' | 'M-31';
  project_id: string;
  execution_id?: string;
  date: string;
  actor: string;
  type: string;
  sha256?: string;
  size_bytes?: number;
  location: string;
  integrity: 'VERIFIED' | 'MISSING' | 'MODIFIED' | 'DUPLICATE' | 'INCONSISTENT' | 'UNKNOWN';
  trace_links: string[];
  detail: string;
}

export interface ControlDefinition {
  control_id: string;
  framework: string;
  title: string;
  requirement: string;
  evidence_required: string[];
  mapping_keys: string[];
}

export interface ControlAssessment extends ControlDefinition {
  owner: string | null;
  status: 'NOT_ASSESSED' | 'GAP' | 'EVIDENCE_AVAILABLE' | 'ALIGNED_DOCUMENTED' | 'AUDITED';
  available: Record<string, boolean>;
  gap: string[];
  recommendation: string;
  note?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface AuditPackage {
  package_id: string;
  project_id: string;
  title: string;
  scope: AuditScope;
  created_at: string;
  created_by: string;
  summary: string;
  sections: {
    requirements: unknown[];
    stories: unknown[];
    criteria: unknown[];
    cases: unknown[];
    executions: unknown[];
    results: unknown[];
    evidences: EvidenceRecord[];
    approvals: unknown[];
    history: unknown[];
    incidents: unknown[];
    findings: string[];
    gaps: string[];
    agent_audit: unknown[];
  };
  controls_summary: Array<{ framework: string; audited: number; evidence: number; gaps: number; not_assessed: number }>;
  integrity: {
    evidence_total: number;
    verified: number;
    missing: number;
    modified: number;
    duplicate: number;
    inconsistent: number;
    manifest_sha256: string;
    chain_prev: string;
    chain_hash: string;
    signature: 'NOT_A_DIGITAL_SIGNATURE';
  };
  exports: { json: string; markdown: string };
}

interface ChainEntry { seq: number; at: string; event: string; resource: string; actor: string; prev_hash: string; hash: string }
interface AccessEntry { at: string; actor: string; action: string; resource: string; detail?: string }
interface AuditState {
  schema_version: 1;
  project_id: string;
  packages: AuditPackage[];
  control_overrides: Record<string, { owner?: string; status?: ControlAssessment['status']; note?: string; updated_at: string; updated_by: string }>;
  retention: { package_days: number; evidence_days: number; updated_at: string; updated_by: string; reason: string };
  access_log: AccessEntry[];
  chain: ChainEntry[];
  updated_at: string;
}

export interface AuditServiceOptions {
  projectId: string;
  repoRoot: string;
  dataRoot: string;
  trace: TraceStore;
  pipeline?: PipelineService;
  pipelineProjectId?: string;
  evaluation: EvaluationService;
  approvals: () => Array<Record<string, unknown>>;
  observabilityAlertsAvailable?: () => boolean;
  now?: () => string;
}

const CONTROL_CATALOG: ControlDefinition[] = [
  { control_id: 'ISO29119-PLAN', framework: 'ISO 29119', title: 'Planificacion de pruebas por riesgo', requirement: 'Debe existir estrategia y criterios de cobertura.', evidence_required: ['test_strategy', 'risk_matrix'], mapping_keys: ['TEST_CASES', 'PIPELINE_RESULTS'] },
  { control_id: 'ISO29119-TRACE', framework: 'ISO 29119', title: 'Trazabilidad de casos y resultados', requirement: 'Requisito -> caso -> ejecucion -> resultado.', evidence_required: ['trace_chain', 'execution_evidence'], mapping_keys: ['TRACE_NODES', 'EXECUTION_EVIDENCE'] },
  { control_id: 'ISO29119-EVID', framework: 'ISO 29119', title: 'Registro y preservacion de evidencia', requirement: 'Evidencia verificable, retenida y recuperable.', evidence_required: ['evidence_integrity', 'retention_policy'], mapping_keys: ['EXECUTION_EVIDENCE', 'RETENTION'] },
  { control_id: 'ISO27001-LOG', framework: 'ISO 27001', title: 'Logging y monitoreo', requirement: 'Eventos de seguridad persistentes y consultables.', evidence_required: ['security_events', 'monitoring'], mapping_keys: ['SECURITY_EVENTS'] },
  { control_id: 'ISO27001-ACCESS', framework: 'ISO 27001', title: 'Control de acceso y minimo privilegio', requirement: 'RBAC verificado en servidor y por proyecto.', evidence_required: ['rbac_tests', 'access_log'], mapping_keys: ['SECURITY_EVENTS', 'ACCESS_LOG'] },
  { control_id: 'ISO27001-CHANGE', framework: 'ISO 27001', title: 'Gestion de cambios', requirement: 'Cambios de agentes/politicas aprobados y auditados.', evidence_required: ['change_approvals', 'version_history'], mapping_keys: ['APPROVALS', 'AGENT_VERSIONS'] },
  { control_id: 'SOC2-MON', framework: 'SOC 2', title: 'Monitoreo y respuesta', requirement: 'Alertas, investigacion y evidencia de respuesta.', evidence_required: ['alerts', 'response_history'], mapping_keys: ['QUALITY_ALERTS'] },
  { control_id: 'SOC2-AVAIL', framework: 'SOC 2', title: 'Disponibilidad operativa', requirement: 'Componentes monitoreados y fallos registrados.', evidence_required: ['health_checks', 'pipeline_history'], mapping_keys: ['PIPELINE_RESULTS', 'HEALTH'] },
  { control_id: 'PCI-AUDIT', framework: 'PCI DSS', title: 'Registros de auditoria protegidos', requirement: 'Registro append-only, acceso restringido y retención.', evidence_required: ['append_only_log', 'retention_policy'], mapping_keys: ['ACCESS_LOG', 'RETENTION'] },
  { control_id: 'PCI-LEAST', framework: 'PCI DSS', title: 'Minimo privilegio y claves', requirement: 'API keys revocables y sin secretos expuestos.', evidence_required: ['api_key_tests', 'secret_protection'], mapping_keys: ['SECURITY_EVENTS'] },
  { control_id: 'IEC62304-TEST', framework: 'IEC 62304', title: 'Registros de verificacion de software', requirement: 'Casos, resultados y evidencia retenidos.', evidence_required: ['execution_records', 'evidence'], mapping_keys: ['PIPELINE_RESULTS', 'EXECUTION_EVIDENCE'] },
  { control_id: 'IEC62304-RISK', framework: 'IEC 62304', title: 'Trazabilidad de controles de riesgo', requirement: 'Riesgo -> requisito -> prueba -> resultado.', evidence_required: ['risk_trace'], mapping_keys: ['TRACE_NODES', 'TEST_CASES'] },
  { control_id: 'OWASP-AUTHZ', framework: 'OWASP', title: 'Autorizacion rota', requirement: 'Denegacion por defecto y aislamiento horizontal.', evidence_required: ['authz_tests'], mapping_keys: ['SECURITY_EVENTS'] },
  { control_id: 'OWASP-INJECTION', framework: 'OWASP', title: 'Inyeccion y validacion', requirement: 'Entradas validadas y casos adversariales.', evidence_required: ['negative_tests'], mapping_keys: ['TEST_CASES'] },
  { control_id: 'OWASP-SECRETS', framework: 'OWASP', title: 'Secretos y configuracion', requirement: 'Sin secretos en repo, respuestas o logs.', evidence_required: ['secret_scan'], mapping_keys: ['SECURITY_EVENTS'] },
  { control_id: 'OWASP-DEPS', framework: 'OWASP', title: 'Dependencias vulnerables', requirement: 'Inventario y revision de dependencias.', evidence_required: ['dependency_review'], mapping_keys: [] },
];

function emptyState(projectId: string, at: string): AuditState {
  return {
    schema_version: 1, project_id: projectId, packages: [], control_overrides: {},
    retention: { package_days: 365, evidence_days: 730, updated_at: at, updated_by: 'system', reason: 'Retencion por defecto' },
    access_log: [], chain: [], updated_at: at,
  };
}

function hash(value: string | Buffer): string { return createHash('sha256').update(value).digest('hex'); }
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

export class AuditService {
  private readonly now: () => string;
  private readonly dir: string;
  private readonly stateFile: string;

  constructor(private readonly options: AuditServiceOptions) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.dir = join(options.dataRoot, 'audit-center');
    mkdirSync(this.dir, { recursive: true });
    this.stateFile = join(this.dir, 'state.json');
  }

  private read(): AuditState {
    if (!existsSync(this.stateFile)) return emptyState(this.options.projectId, this.now());
    try {
      const parsed = JSON.parse(readFileSync(this.stateFile, 'utf8')) as Partial<AuditState>;
      return { ...emptyState(this.options.projectId, this.now()), ...parsed, schema_version: 1 };
    } catch {
      try { writeFileSync(`${this.stateFile}.corrupt-${Date.now()}`, readFileSync(this.stateFile)); } catch { /* best effort */ }
      return emptyState(this.options.projectId, this.now());
    }
  }

  private write(state: AuditState): void {
    state.updated_at = this.now();
    const temp = `${this.stateFile}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.stateFile); } catch { writeFileSync(this.stateFile, readFileSync(temp)); }
  }

  private chainHash(entry: Omit<ChainEntry, 'hash'>): string { return hash(stable(entry)); }

  private appendEvent(state: AuditState, event: string, resource: string, actor: string): ChainEntry {
    const prev = state.chain[state.chain.length - 1]?.hash ?? 'GENESIS';
    const base = { seq: state.chain.length + 1, at: this.now(), event, resource, actor, prev_hash: prev };
    const entry: ChainEntry = { ...base, hash: this.chainHash(base) };
    state.chain.push(entry);
    return entry;
  }

  private access(state: AuditState, actor: string, action: string, resource: string, detail?: string): void {
    state.access_log.push({ at: this.now(), actor, action, resource, ...(detail ? { detail } : {}) });
    if (state.access_log.length > 5000) state.access_log = state.access_log.slice(-4000);
  }

  private allowedRoots(): string[] {
    return [
      resolve(this.options.repoRoot),
      resolve(this.options.dataRoot),
      ...(this.options.pipeline ? [resolve(this.options.pipeline.root_dir)] : []),
    ];
  }

  private inside(path: string): boolean {
    const abs = resolve(path);
    return this.allowedRoots().some((root) => {
      const rel = relative(root, abs);
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
    });
  }

  private fileEvidence(input: {
    evidence_id: string; origin: EvidenceRecord['origin']; type: string; location: string;
    execution_id?: string; trace_links?: string[]; declared_sha?: string; actor?: string; date?: string; detail?: string;
  }): EvidenceRecord {
    const projectId = this.options.projectId;
    const location = input.location;
    const absolute = isAbsolute(location) ? location : resolve(this.options.repoRoot, location);
    const base: EvidenceRecord = {
      evidence_id: input.evidence_id, origin: input.origin, project_id: projectId,
      ...(input.execution_id ? { execution_id: input.execution_id } : {}),
      date: input.date ?? this.now(), actor: input.actor ?? 'system', type: input.type,
      location, integrity: 'UNKNOWN', trace_links: input.trace_links ?? [],
      detail: input.detail ?? '',
    };
    if (!existsSync(absolute)) return { ...base, integrity: 'MISSING', detail: 'Archivo no existe.' };
    if (!this.inside(absolute)) return { ...base, integrity: 'INCONSISTENT', detail: 'Ruta fuera de roots autorizados.' };
    let stat;
    try { stat = statSync(absolute); } catch { return { ...base, integrity: 'INCONSISTENT', detail: 'No se pudo leer metadata.' }; }
    if (!stat.isFile()) return { ...base, integrity: 'INCONSISTENT', detail: 'No es archivo regular.' };
    let actual: string;
    try { actual = hash(readFileSync(absolute)); } catch { return { ...base, integrity: 'INCONSISTENT', detail: 'No se pudo leer contenido.' }; }
    const integrity: EvidenceRecord['integrity'] = input.declared_sha && input.declared_sha !== actual ? 'MODIFIED' : 'VERIFIED';
    return {
      ...base, sha256: actual, size_bytes: stat.size, integrity,
      detail: integrity === 'MODIFIED' ? `Hash declarado ${input.declared_sha} != real ${actual}` : 'Hash y tamano calculados del archivo real.',
    };
  }

  private buildInventory(extras: AuditExtras = {}): { evidence: EvidenceRecord[]; traceNodes: TraceNode[]; pipelineResults: any[]; evaluationRuns: any[]; approvals: any[]; securityEvents: SecurityEvent[]; adminApprovals: AdminApproval[]; apiAudit: ApiAuditRecord[] } {
    const projectId = this.options.projectId;
    const traceNodes = this.options.trace.listNodes(projectId);
    const traceEdges = this.options.trace.listEdges(projectId);
    const pipelineResults = this.options.pipeline && this.options.pipelineProjectId
      ? this.options.pipeline.store.listResults(this.options.pipelineProjectId)
      : [];
    const evaluationRuns = this.options.evaluation.store.read().runs.filter((r) => r.project_id === projectId);
    const approvals = this.options.approvals();
    const evidence: EvidenceRecord[] = [];
    for (const node of traceNodes.filter((n) => n.type === 'EVIDENCE')) {
      const location = typeof node.metadata.path === 'string' ? node.metadata.path : node.label;
      const links = traceEdges.filter((e) => e.from === node.node_id || e.to === node.node_id).map((e) => `${e.from}->${e.to}:${e.relation}`);
      evidence.push(this.fileEvidence({
        evidence_id: `TRACE-${node.node_id}`, origin: 'M-21', type: 'TRACE_EVIDENCE', location,
        trace_links: [node.node_id, ...links], date: node.created_at,
        detail: 'Nodo EVIDENCE de M-21.',
      }));
    }
    for (const result of pipelineResults) {
      for (const artifact of result.artifacts) {
        evidence.push(this.fileEvidence({
          evidence_id: artifact.artifact_id, origin: 'M-30', type: artifact.type, location: artifact.path,
          execution_id: result.execution_id, declared_sha: artifact.sha256,
          date: result.created_at, actor: 'pipeline',
          detail: `Artefacto de ejecucion ${result.execution_id}.`,
        }));
      }
      for (const path of result.evidence_paths) {
        if (result.artifacts.some((a) => a.path === path)) continue;
        evidence.push(this.fileEvidence({
          evidence_id: `EXEC-${result.execution_id}-${hash(path).slice(0, 8)}`, origin: 'M-30',
          type: 'EVIDENCE_PATH', location: path, execution_id: result.execution_id,
          date: result.created_at, actor: 'pipeline', detail: 'Ruta declarada por M-30.',
        }));
      }
    }
    for (const run of evaluationRuns) {
      for (const result of run.case_results) {
        for (const ref of result.evidence) {
          evidence.push({
            evidence_id: `EVAL-${run.run_id}-${result.case_id}-${hash(ref).slice(0, 8)}`,
            origin: 'M-36', project_id: projectId, date: run.finished_at, actor: run.executed_by,
            type: 'EVALUATION_EVIDENCE', location: ref, integrity: 'UNKNOWN', trace_links: [run.run_id, result.case_id],
            detail: 'Referencia de evidencia de evaluacion M-36 (no necesariamente archivo).',
          });
        }
      }
    }
    for (const event of extras.security_events ?? []) {
      evidence.push({
        evidence_id: `SEC-${event.event_id}`, origin: 'M-34', project_id: projectId,
        ...(event.project_id ? {} : {}),
        date: event.timestamp, actor: event.actor, type: 'SECURITY_EVENT',
        location: event.resource, integrity: 'UNKNOWN', trace_links: [event.resource],
        detail: `${event.action}: ${event.result} - ${event.reason}`,
      });
    }
    // Duplicados por path y por hash de archivo.
    const byPath = new Map<string, EvidenceRecord>();
    const byHash = new Map<string, EvidenceRecord>();
    for (const record of evidence) {
      if (record.integrity !== 'VERIFIED' && record.integrity !== 'MODIFIED') continue;
      const key = resolve(isAbsolute(record.location) ? record.location : join(this.options.repoRoot, record.location)).toLowerCase();
      const firstPath = byPath.get(key);
      if (firstPath) { record.integrity = 'DUPLICATE'; record.detail = `Misma ruta que ${firstPath.evidence_id}.`; continue; }
      byPath.set(key, record);
      if (record.sha256) {
        const firstHash = byHash.get(record.sha256);
        if (firstHash) { record.integrity = 'DUPLICATE'; record.detail = `Mismo contenido que ${firstHash.evidence_id}.`; continue; }
        byHash.set(record.sha256, record);
      }
    }
    return {
      evidence, traceNodes, pipelineResults, evaluationRuns, approvals,
      securityEvents: extras.security_events ?? [],
      adminApprovals: extras.admin_approvals ?? [],
      apiAudit: extras.api_audit ?? [],
    };
  }

  inventory(extras: AuditExtras = {}): Record<string, unknown> {
    const data = this.buildInventory(extras);
    const counts = data.evidence.reduce<Record<string, number>>((acc, e) => { acc[e.integrity] = (acc[e.integrity] ?? 0) + 1; return acc; }, {});
    return {
      project_id: this.options.projectId,
      generated_at: this.now(),
      sources: {
        trace_nodes: data.traceNodes.length,
        pipeline_results: data.pipelineResults.length,
        evaluation_runs: data.evaluationRuns.length,
        approvals: data.approvals.length,
        security_events: data.securityEvents.length,
        admin_approvals: data.adminApprovals.length,
        api_audit_records: data.apiAudit.length,
      },
      evidence_total: data.evidence.length,
      counts,
      gaps: [
        ...(counts.MISSING ? [`${counts.MISSING} evidencia(s) faltante(s)`] : []),
        ...(counts.MODIFIED ? [`${counts.MODIFIED} evidencia(s) modificada(s)`] : []),
        ...(counts.DUPLICATE ? [`${counts.DUPLICATE} duplicado(s)`] : []),
        ...(counts.INCONSISTENT ? [`${counts.INCONSISTENT} inconsistencia(s)`] : []),
      ],
      evidence: data.evidence,
      note: 'Un hash verifica integridad, no autenticidad ni firma digital.',
    };
  }

  verify(extras: AuditExtras = {}): Record<string, unknown> {
    const inventory = this.inventory(extras) as any;
    const chain = this.verifyChain();
    const counts = inventory.counts as Record<string, number>;
    return {
      ...inventory,
      result: (counts.MISSING || counts.MODIFIED || counts.INCONSISTENT) ? 'FINDINGS' : counts.DUPLICATE ? 'DUPLICATES' : 'VALID',
      hash_chain: chain,
      confirmed: false,
      confirmation_note: 'La integridad de archivos no confirma por si sola el resultado de un Test Case.',
    };
  }

  private matchesScope(scope: AuditScope, data: ReturnType<AuditService['buildInventory']>, nodeIds: Set<string>): { evidence: EvidenceRecord[]; nodes: TraceNode[]; results: any[]; evaluation: any[]; approvals: any[]; security: SecurityEvent[] } {
    const inPeriod = (date: unknown): boolean => {
      if (!scope.from && !scope.to) return true;
      const value = String(date ?? '');
      return (!scope.from || value >= scope.from) && (!scope.to || value <= scope.to);
    };
    let nodes = data.traceNodes;
    if (scope.kind === 'requirement' || scope.kind === 'incident') {
      const seed = data.traceNodes.find((n) => n.node_id === scope.value || (scope.kind === 'incident' && n.type === 'INCIDENT' && n.node_id === scope.value));
      if (seed) {
        const chain = this.options.trace.getChain(seed.node_id, 'forward');
        const backward = this.options.trace.getChain(seed.node_id, 'backward');
        nodeIds = new Set([seed.node_id, ...chain.nodes.map((n) => n.node_id), ...backward.nodes.map((n) => n.node_id)]);
      }
    }
    if (scope.kind === 'period') nodes = nodes.filter((n) => inPeriod(n.created_at));
    if (scope.kind === 'project') nodes = data.traceNodes;
    else if (scope.kind !== 'requirement' && scope.kind !== 'incident' && scope.kind !== 'period') {
      nodes = data.traceNodes.filter((n) =>
        (scope.kind === 'mission' && n.metadata.mission_id === scope.value)
        || (scope.kind === 'execution' && n.metadata.execution_id === scope.value)
        || (scope.kind === 'release' && n.metadata.release === scope.value));
    }
    if (nodeIds.size > 0) nodes = data.traceNodes.filter((n) => nodeIds.has(n.node_id));
    const relevantNodeIds = new Set(nodes.map((n) => n.node_id));
    const results = data.pipelineResults.filter((r) => {
      if (scope.kind === 'project') return true;
      if (scope.kind === 'execution') return r.execution_id === scope.value;
      if (scope.kind === 'mission') return r.mission_id === scope.value;
      if (scope.kind === 'period') return inPeriod(r.created_at);
      if (scope.kind === 'evaluation') return false;
      if (scope.kind === 'release') return String(r.pull_request?.head_ref ?? '') === scope.value;
      return relevantNodeIds.has(r.mission_id ?? '');
    });
    const relevantExecutions = new Set(results.map((r) => r.execution_id));
    const evidence = data.evidence.filter((e) =>
      scope.kind === 'project'
      || (e.execution_id && relevantExecutions.has(e.execution_id))
      || e.trace_links.some((link) => relevantNodeIds.has(link) || [...relevantNodeIds].some((id) => link.includes(id)))
      || (scope.kind === 'period' && inPeriod(e.date))
      || (scope.kind === 'release' && e.detail.includes(scope.value ?? '')));
    const evaluation = data.evaluationRuns.filter((r) =>
      scope.kind === 'project' || (scope.kind === 'evaluation' && r.run_id === scope.value) || (scope.kind === 'period' && inPeriod(r.finished_at)));
    const approvals = data.approvals.filter((a) => scope.kind === 'project'
      || (scope.kind === 'mission' && a.mission_id === scope.value)
      || (scope.kind === 'execution' && a.execution_id === scope.value)
      || (scope.kind === 'period' && inPeriod(a.created_at)));
    const security = data.securityEvents.filter((e) => scope.kind === 'project'
      || (scope.kind === 'mission' && e.correlation?.mission_id === scope.value)
      || (scope.kind === 'execution' && e.correlation?.execution_id === scope.value)
      || (scope.kind === 'period' && inPeriod(e.timestamp)));
    return { evidence, nodes, results, evaluation, approvals, security };
  }

  createPackage(input: { scope: AuditScope; title?: string; actor: string }, extras: AuditExtras = {}): AuditPackage {
    const data = this.buildInventory(extras);
    const nodeIds = new Set<string>();
    const scoped = this.matchesScope(input.scope, data, nodeIds);
    const sections: AuditPackage['sections'] = {
      requirements: scoped.nodes.filter((n) => n.type === 'REQUIREMENT'),
      stories: scoped.nodes.filter((n) => n.type === 'STORY'),
      criteria: scoped.nodes.filter((n) => n.type === 'ACCEPTANCE_CRITERION'),
      cases: scoped.nodes.filter((n) => n.type === 'TEST_CASE'),
      executions: scoped.nodes.filter((n) => n.type === 'EXECUTION'),
      results: scoped.nodes.filter((n) => n.type === 'RESULT'),
      evidences: scoped.evidence,
      approvals: scoped.approvals,
      history: [
        ...scoped.results.map((r) => ({ type: 'pipeline', id: r.execution_id, status: r.status, at: r.created_at })),
        ...scoped.evaluation.map((r) => ({ type: 'evaluation', id: r.run_id, status: r.status, at: r.finished_at })),
        ...extras.api_audit ?? [],
      ],
      incidents: scoped.nodes.filter((n) => n.type === 'INCIDENT'),
      findings: [],
      gaps: [],
      agent_audit: scoped.evaluation.map((r) => ({
        run_id: r.run_id, agent_id: r.agent_id, agent_version: r.agent_version,
        dataset_id: r.dataset_id, status: r.status, metrics: r.metrics,
        evaluator: r.evaluator, executed_by: r.executed_by,
      })),
    };
    const counts = sections.evidences.reduce<Record<string, number>>((acc, e) => { acc[e.integrity] = (acc[e.integrity] ?? 0) + 1; return acc; }, {});
    for (const [integrity, count] of Object.entries(counts)) {
      if (integrity !== 'VERIFIED' && integrity !== 'UNKNOWN') sections.findings.push(`${count} evidencia(s) ${integrity}`);
    }
    if (scoped.nodes.length === 0) sections.gaps.push('No se encontraron nodos de trazabilidad para el alcance.');
    if (sections.evidences.length === 0) sections.gaps.push('No hay evidencias para el alcance.');
    if (sections.approvals.length === 0) sections.gaps.push('No hay aprobaciones vinculadas al alcance.');
    if (sections.agent_audit.length === 0) sections.gaps.push('No hay evaluaciones de agentes vinculadas.');
    for (const node of scoped.nodes.filter((n) => ['REQUIREMENT', 'TEST_CASE'].includes(n.type)).slice(0, 100)) {
      const chain = this.options.trace.validateChain(node.node_id);
      if (!chain.complete) sections.gaps.push(`Cadena incompleta ${node.node_id}: faltan ${chain.gaps.join(', ')}`);
    }
    const controls = this.controls(undefined, extras);
    const frameworks = [...new Set(controls.map((c) => c.framework))];
    const controlsSummary = frameworks.map((framework) => {
      const list = controls.filter((c) => c.framework === framework);
      return {
        framework,
        audited: list.filter((c) => c.status === 'AUDITED').length,
        evidence: list.filter((c) => c.status === 'EVIDENCE_AVAILABLE').length,
        gaps: list.filter((c) => c.status === 'GAP').length,
        not_assessed: list.filter((c) => c.status === 'NOT_ASSESSED' || c.status === 'ALIGNED_DOCUMENTED').length,
      };
    });
    const packageId = `AUD-${this.now().replace(/[^0-9]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`;
    const packageDir = join(this.dir, 'packages', packageId);
    mkdirSync(packageDir, { recursive: true });
    const manifest = {
      package_id: packageId, scope: input.scope, created_at: this.now(), actor: input.actor,
      evidence: sections.evidences.map((e) => ({ evidence_id: e.evidence_id, sha256: e.sha256, size: e.size_bytes, integrity: e.integrity, location: e.location })),
      sections: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
    };
    const manifestSha = hash(stable(manifest));
    const state = this.read();
    const chainEntry = this.appendEvent(state, 'audit.package.created', packageId, input.actor);
    this.access(state, input.actor, 'CREATE_PACKAGE', packageId, `scope=${input.scope.kind}:${input.scope.value ?? ''}`);
    const packageRecord: AuditPackage = {
      package_id: packageId, project_id: this.options.projectId,
      title: input.title ?? `Paquete de auditoria ${input.scope.kind}: ${input.scope.value ?? 'todos'}`,
      scope: input.scope, created_at: this.now(), created_by: input.actor,
      summary: `${sections.cases.length} casos, ${sections.results.length} resultados, ${sections.evidences.length} evidencias, ${sections.approvals.length} aprobaciones, ${sections.findings.length} hallazgos y ${sections.gaps.length} vacios.`,
      sections,
      controls_summary: controlsSummary,
      integrity: {
        evidence_total: sections.evidences.length,
        verified: counts.VERIFIED ?? 0,
        missing: counts.MISSING ?? 0,
        modified: counts.MODIFIED ?? 0,
        duplicate: counts.DUPLICATE ?? 0,
        inconsistent: counts.INCONSISTENT ?? 0,
        manifest_sha256: manifestSha,
        chain_prev: chainEntry.prev_hash,
        chain_hash: chainEntry.hash,
        signature: 'NOT_A_DIGITAL_SIGNATURE',
      },
      exports: { json: join(packageDir, 'package.json'), markdown: join(packageDir, 'package.md') },
    };
    const markdown = this.renderMarkdown(packageRecord);
    writeFileSync(packageRecord.exports.json, JSON.stringify(packageRecord, null, 2), 'utf8');
    writeFileSync(packageRecord.exports.markdown, markdown, 'utf8');
    state.packages.push(packageRecord);
    this.write(state);
    return packageRecord;
  }

  private renderMarkdown(pkg: AuditPackage): string {
    const lines = [
      `# ${pkg.title}`,
      '',
      `- Paquete: \`${pkg.package_id}\``,
      `- Proyecto: \`${pkg.project_id}\``,
      `- Alcance: **${pkg.scope.kind}** ${pkg.scope.value ?? ''} ${pkg.scope.from ? `desde ${pkg.scope.from}` : ''} ${pkg.scope.to ? `hasta ${pkg.scope.to}` : ''}`,
      `- Generado: ${pkg.created_at} por ${pkg.created_by}`,
      `- Integridad: manifest \`${pkg.integrity.manifest_sha256}\``,
      `- Cadena: prev \`${pkg.integrity.chain_prev}\` -> hash \`${pkg.integrity.chain_hash}\``,
      '',
      '> Un hash demuestra integridad del contenido; **no es una firma digital**.',
      '',
      '## Resumen ejecutivo',
      '',
      pkg.summary,
      '',
      '## Evidencias',
      '',
      '| ID | Origen | Tipo | Integridad | SHA-256 | Bytes | Ubicacion |',
      '|---|---|---|---|---|---|---|',
      ...pkg.sections.evidences.slice(0, 200).map((e) => `| ${e.evidence_id} | ${e.origin} | ${e.type} | ${e.integrity} | ${e.sha256?.slice(0, 16) ?? '-'} | ${e.size_bytes ?? '-'} | \`${e.location.replace(/\|/g, '\\|')}\` |`),
      '',
      '## Hallazgos',
      '',
      ...(pkg.sections.findings.length ? pkg.sections.findings.map((f) => `- ${f}`) : ['- Sin hallazgos de integridad.']),
      '',
      '## Vacios de informacion',
      '',
      ...(pkg.sections.gaps.length ? pkg.sections.gaps.map((g) => `- ${g}`) : ['- Sin vacios detectados.']),
      '',
      '## Controles por marco',
      '',
      '| Marco | Auditados | Evidencia | Brechas | No evaluados |',
      '|---|---|---|---|---|',
      ...pkg.controls_summary.map((c) => `| ${c.framework} | ${c.audited} | ${c.evidence} | ${c.gaps} | ${c.not_assessed} |`),
      '',
      '## Auditoria de agentes',
      '',
      ...(pkg.sections.agent_audit.length ? pkg.sections.agent_audit.map((a: any) => `- ${a.agent_id} v${a.agent_version}: ${a.status} (accuracy ${a.metrics?.accuracy ?? 'n/d'})`) : ['- Sin evaluaciones en el alcance.']),
      '',
      '## Aviso de cumplimiento',
      '',
      'Este paquete documenta alineacion y evidencia disponible. No constituye certificacion ISO, SOC 2, PCI DSS, IEC 62304 ni OWASP, ni una opinion legal.',
    ];
    return lines.join('\n');
  }

  listPackages(): Array<Pick<AuditPackage, 'package_id' | 'title' | 'scope' | 'created_at' | 'created_by' | 'summary' | 'integrity'>> {
    return this.read().packages.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map((p) => ({
      package_id: p.package_id, title: p.title, scope: p.scope, created_at: p.created_at,
      created_by: p.created_by, summary: p.summary, integrity: p.integrity,
    }));
  }

  getPackage(packageId: string): AuditPackage {
    const pkg = this.read().packages.find((p) => p.package_id === packageId);
    if (!pkg) throw new AuditError('NOT_FOUND', `Paquete no encontrado: ${packageId}`, 404);
    return pkg;
  }

  exportPackage(packageId: string, format: 'json' | 'markdown', actor: string): Record<string, unknown> {
    const pkg = this.getPackage(packageId);
    const file = format === 'json' ? pkg.exports.json : pkg.exports.markdown;
    if (!existsSync(file)) throw new AuditError('NOT_FOUND', `Export no encontrado: ${file}`, 404);
    const state = this.read();
    this.access(state, actor, 'EXPORT_PACKAGE', packageId, format);
    this.appendEvent(state, 'audit.package.exported', packageId, actor);
    this.write(state);
    return {
      package_id: packageId, format, path: file, content: readFileSync(file, 'utf8'),
      manifest_sha256: pkg.integrity.manifest_sha256, signature: 'NOT_A_DIGITAL_SIGNATURE',
    };
  }

  controls(framework?: string, extras: AuditExtras = {}): ControlAssessment[] {
    const inventory = this.buildInventory(extras);
    const available: Record<string, boolean> = {
      TRACE_NODES: this.options.trace.listNodes(this.options.projectId).length > 0,
      TEST_CASES: this.options.trace.listNodes(this.options.projectId).some((n) => n.type === 'TEST_CASE'),
      PIPELINE_RESULTS: inventory.pipelineResults.length > 0,
      EXECUTION_EVIDENCE: inventory.evidence.some((e) => e.integrity === 'VERIFIED' && e.origin === 'M-30'),
      SECURITY_EVENTS: (extras.security_events ?? []).length > 0,
      APPROVALS: inventory.approvals.length > 0 || (extras.admin_approvals ?? []).length > 0,
      AGENT_VERSIONS: this.options.evaluation.store.read().versions.length > 0,
      AGENT_EVALUATIONS: inventory.evaluationRuns.length > 0,
      QUALITY_ALERTS: this.options.observabilityAlertsAvailable?.() ?? false,
      HEALTH: true,
      ACCESS_LOG: this.read().access_log.length > 0,
      RETENTION: true,
      AUDIT_PACKAGES: this.read().packages.length > 0,
    };
    const overrides = this.read().control_overrides;
    return CONTROL_CATALOG
      .filter((c) => !framework || c.framework.toLowerCase() === framework.toLowerCase())
      .map((control) => {
        const override = overrides[control.control_id];
        const keys = Object.fromEntries(control.mapping_keys.map((key) => [key, available[key] === true]));
        const gap = control.mapping_keys.filter((key) => !available[key]);
        const derived: ControlAssessment['status'] = override?.status
          ?? (control.mapping_keys.length === 0 ? 'NOT_ASSESSED' : gap.length === 0 ? 'EVIDENCE_AVAILABLE' : 'GAP');
        return {
          ...control,
          owner: override?.owner ?? null,
          status: derived,
          available: keys,
          gap,
          recommendation: gap.length === 0
            ? 'Evidencia disponible. Requiere revision humana para declarar auditoria.'
            : `Obtener evidencia para: ${gap.join(', ')}.`,
          ...(override?.note ? { note: override.note } : {}),
          ...(override?.updated_at ? { updated_at: override.updated_at } : {}),
          ...(override?.updated_by ? { updated_by: override.updated_by } : {}),
        };
      });
  }

  updateControl(controlId: string, input: { owner?: string; status?: ControlAssessment['status']; note?: string }, actor: string): ControlAssessment {
    const definition = CONTROL_CATALOG.find((c) => c.control_id === controlId);
    if (!definition) throw new AuditError('NOT_FOUND', `Control no encontrado: ${controlId}`, 404);
    if (input.status && !['NOT_ASSESSED', 'GAP', 'EVIDENCE_AVAILABLE', 'ALIGNED_DOCUMENTED', 'AUDITED'].includes(input.status)) {
      throw new AuditError('VALIDATION_ERROR', 'status de control invalido', 400);
    }
    const state = this.read();
    state.control_overrides[controlId] = {
      ...state.control_overrides[controlId],
      ...(input.owner !== undefined ? { owner: input.owner } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      updated_at: this.now(),
      updated_by: actor,
    };
    this.access(state, actor, 'UPDATE_CONTROL', controlId, input.status);
    this.appendEvent(state, 'audit.control.updated', controlId, actor);
    this.write(state);
    return this.controls().find((c) => c.control_id === controlId)!;
  }

  retention(): Record<string, unknown> {
    const state = this.read();
    const cutoff = new Date(Date.now() - state.retention.package_days * 86400000).toISOString();
    const candidates = state.packages.filter((p) => p.created_at < cutoff).map((p) => p.package_id);
    return {
      policy: state.retention,
      status: {
        package_cutoff: cutoff,
        packages_total: state.packages.length,
        packages_older_than_policy: candidates.length,
        candidates,
        deletion_executed: false,
        note: 'La politica se aplica como reporte; borrar evidencia requiere aprobacion explicita y no se ejecuta automaticamente.',
      },
    };
  }

  setRetention(input: { package_days: number; evidence_days: number; reason: string }, actor: string): Record<string, unknown> {
    if (!Number.isInteger(input.package_days) || input.package_days < 1 || !Number.isInteger(input.evidence_days) || input.evidence_days < 1) {
      throw new AuditError('VALIDATION_ERROR', 'Dias de retencion deben ser enteros >= 1', 400);
    }
    if (!input.reason || input.reason.trim().length < 3) throw new AuditError('VALIDATION_ERROR', 'reason es obligatorio', 400);
    const state = this.read();
    state.retention = { ...input, updated_at: this.now(), updated_by: actor };
    this.access(state, actor, 'UPDATE_RETENTION', 'retention', JSON.stringify(input));
    this.appendEvent(state, 'audit.retention.updated', 'retention', actor);
    this.write(state);
    return this.retention();
  }

  accessLog(limit = 100): AccessEntry[] {
    return this.read().access_log.slice(-Math.max(1, Math.min(1000, limit)));
  }

  verifyChain(): { valid: boolean; entries: number; broken_at?: number } {
    const chain = this.read().chain;
    let prev = 'GENESIS';
    for (let i = 0; i < chain.length; i += 1) {
      const entry = chain[i];
      const base = { seq: entry.seq, at: entry.at, event: entry.event, resource: entry.resource, actor: entry.actor, prev_hash: entry.prev_hash };
      if (entry.prev_hash !== prev || entry.hash !== this.chainHash(base)) return { valid: false, entries: chain.length, broken_at: entry.seq };
      prev = entry.hash;
    }
    return { valid: true, entries: chain.length };
  }
}
