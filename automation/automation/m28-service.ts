// M-28 — Intelligent Automation Generation Service (facade).
// Integrates: M-20 registry, M-21 trace, M-12 memory, M-19 knowledge, M-23 metrics, M-24 diagnosis.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AutomationRegistry } from './registry.js';
import type { Automation } from './automation-base.js';
import { M28AutomationStore } from './m28-store.js';
import { AutomationOpportunityDiscovery, type DiscoveryContext } from './m28-discovery.js';
import { AutomationDesigner, type DesignInput } from './m28-design.js';
import { AutomationArtifactGenerator } from './m28-generator.js';
import { AutomationValidator } from './m28-validator.js';
import { AutomationExecutionController } from './m28-executor.js';
import { AutomationMaintenanceService } from './m28-maintenance.js';
import type {
  AutomationArtifact,
  AutomationDesign,
  AutomationExecutionRecord,
  AutomationOpportunity,
  AutomationRecommendation,
  AutomationValidation,
} from './m28-contracts.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { TraceStore } from '../traceability/trace-store.js';

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

export interface M28ServiceOptions {
  project_id: string;
  rootDir: string; // base dir for stores/artifacts/evidence
  repoRoot?: string;
  registry?: AutomationRegistry;
  memory?: PersistentMemoryStore;
  knowledge?: ProjectKnowledgeBase;
  trace?: TraceStore;
}

export class M28AutomationService {
  readonly store: M28AutomationStore;
  readonly registry: AutomationRegistry;
  readonly memory: PersistentMemoryStore;
  readonly knowledge: ProjectKnowledgeBase;
  readonly trace: TraceStore;
  readonly discovery: AutomationOpportunityDiscovery;
  readonly designer: AutomationDesigner;
  readonly generator: AutomationArtifactGenerator;
  readonly validator: AutomationValidator;
  readonly executor: AutomationExecutionController;
  readonly maintenance: AutomationMaintenanceService;
  private readonly projectId: string;
  private readonly rootDir: string;
  private readonly repoRoot: string;

  constructor(opts: M28ServiceOptions) {
    this.projectId = opts.project_id;
    this.rootDir = resolve(opts.rootDir);
    this.repoRoot = resolve(opts.repoRoot ?? process.cwd());
    this.store = new M28AutomationStore(join(this.rootDir, 'automation-intelligence'));
    this.registry = opts.registry ?? new AutomationRegistry(join(this.rootDir, 'automations'));
    this.memory = opts.memory ?? new PersistentMemoryStore(join(this.rootDir, 'memory'));
    this.knowledge = opts.knowledge ?? new ProjectKnowledgeBase(this.memory);
    this.trace = opts.trace ?? new TraceStore(join(this.rootDir, 'traceability'));
    this.discovery = new AutomationOpportunityDiscovery(this.store, this.registry);
    this.designer = new AutomationDesigner(this.store);
    this.generator = new AutomationArtifactGenerator(this.store);
    this.validator = new AutomationValidator(this.store);
    this.executor = new AutomationExecutionController(this.store);
    this.maintenance = new AutomationMaintenanceService(this.store);
  }

  discover(inputs: DiscoveryContext['inputs'], capabilities?: DiscoveryContext['capabilities']): AutomationOpportunity[] {
    const opps = this.discovery.discover({ project_id: this.projectId, inputs, capabilities });
    this.memory.record({ project_id: this.projectId, session_id: `m28-${this.projectId}`, type: 'DECISION', content: { kind: 'm28_discovery', count: opps.length, kinds: opps.map((o) => o.kind) }, evidence_ids: [], source: 'm28-discovery', tags: ['m28', 'discovery'] });
    return opps;
  }

  design(input: Omit<DesignInput, 'opportunity'> & { opportunity_id: string }): AutomationDesign {
    const opp = this.store.listOpportunities(this.projectId).find((o) => o.opportunity_id === input.opportunity_id);
    if (!opp) throw new Error(`Opportunity no encontrada: ${input.opportunity_id}`);
    const design = this.designer.design({ ...input, opportunity: opp });
    this.memory.record({ project_id: this.projectId, session_id: `m28-${this.projectId}`, type: 'DECISION', content: { kind: 'm28_design', design_id: design.design_id, automation_id: design.automation_id }, evidence_ids: [], source: 'm28-design', tags: ['m28', 'design'] });
    return design;
  }

  generate(designId: string, opts: { web_server?: { command: string; url: string; timeout_ms?: number }; target_url?: string } = {}): AutomationArtifact {
    const design = this.store.listDesigns(this.projectId).find((d) => d.design_id === designId);
    if (!design) throw new Error(`Design no encontrada: ${designId}`);
    const artifact = this.generator.generate(design, opts);
    this.memory.record({ project_id: this.projectId, session_id: `m28-${this.projectId}`, type: 'RESULT', content: { kind: 'm28_generate', automation_id: artifact.automation_id, version: artifact.version, state: artifact.state }, evidence_ids: [], source: 'm28-generate', tags: ['m28', 'generate'] });
    return artifact;
  }

  async validate(automationId: string, version?: number): Promise<AutomationValidation> {
    const artifact = this.store.getArtifact(this.projectId, automationId, version);
    if (!artifact) throw new Error(`Artifact no encontrado: ${automationId}`);
    artifact.state = 'VALIDATING';
    this.store.saveArtifact(this.projectId, artifact);
    const validation = await this.validator.validate(artifact, this.repoRoot);
    this.memory.record({ project_id: this.projectId, session_id: `m28-${this.projectId}`, type: 'RESULT', content: { kind: 'm28_validation', automation_id: automationId, version: artifact.version, state: validation.state, errors: validation.issues.filter((i) => i.severity === 'ERROR').length }, evidence_ids: [], source: 'm28-validation', tags: ['m28', 'validation', validation.state.toLowerCase()] });
    return validation;
  }

  markReady(automationId: string, version?: number, approver = 'human-reviewer'): AutomationArtifact {
    const artifact = this.store.getArtifact(this.projectId, automationId, version);
    if (!artifact) throw new Error(`Artifact no encontrado: ${automationId}`);
    if (artifact.state !== 'VALIDATED') throw new Error(`Solo artefactos VALIDATED pueden pasar a READY (estado actual=${artifact.state})`);
    artifact.state = 'READY';
    artifact.approved_by = approver;
    artifact.approved_at = now();
    artifact.updated_at = now();
    artifact.history.push({ version: artifact.version, state: 'READY', created_at: now(), summary: `Aprobado por ${approver}` });
    this.store.saveArtifact(this.projectId, artifact);
    this.syncToM20(artifact);
    this.recordTraceForArtifact(artifact);
    return artifact;
  }

  async execute(automationId: string, version?: number, outDir?: string): Promise<AutomationExecutionRecord> {
    const artifact = this.store.getArtifact(this.projectId, automationId, version);
    if (!artifact) throw new Error(`Artifact no encontrado: ${automationId}`);
    const executionDir = outDir ?? join(this.rootDir, 'evidence', 'm28-executions', automationId, `v${artifact.version}`, uid('run'));
    const record = await this.executor.execute(artifact, { repoRoot: this.repoRoot, outDir: executionDir });
    this.memory.record({ project_id: this.projectId, session_id: `m28-${this.projectId}`, type: 'RESULT', content: { kind: 'm28_execution', automation_id: automationId, version: artifact.version, status: record.status, execution_id: record.execution_id }, evidence_ids: record.evidence_paths, source: 'm28-execution', tags: ['m28', 'execution', record.status.toLowerCase()] });
    this.recordExecutionTrace(artifact, record);
    this.updateKnowledgeFromExecution(artifact, record);
    return record;
  }

  /** Reuse: returns latest READY artifact for a test case. */
  reuse(testCaseId: string): AutomationArtifact | null {
    const candidates = this.store.findByTestCase(this.projectId, testCaseId)
      .filter((a) => a.state === 'READY')
      .sort((a, b) => b.version - a.version);
    return candidates[0] ?? null;
  }

  detectDuplicates(testCaseId?: string, title?: string): AutomationArtifact[] {
    return this.store.listArtifacts(this.projectId).filter((a) => {
      if (testCaseId && a.test_case_ids.includes(testCaseId)) return true;
      if (title && a.objective.toLowerCase().trim() === title.toLowerCase().trim()) return true;
      return false;
    });
  }

  scanMaintenance(ctx: Parameters<AutomationMaintenanceService['scan']>[1] = {}) {
    return this.maintenance.scan(this.projectId, ctx);
  }

  private syncToM20(artifact: AutomationArtifact): void {
    // Register or update a compatible M-20 automation for reuse.
    const existing = this.registry.list(this.projectId).find((a) => a.automation_id === artifact.automation_id);
    const mapped: Automation = {
      automation_id: artifact.automation_id,
      project_id: artifact.project_id,
      test_case_id: artifact.test_case_ids[0] ?? artifact.automation_id,
      version: artifact.version,
      steps: artifact.steps.map((s) => ({ step_id: s.step_id, action: s.action, locator: s.target, value: s.value })),
      status: 'APPROVED',
      created_at: existing?.created_at ?? artifact.created_at,
      updated_at: now(),
      evidence_ids: this.store.listExecutions(this.projectId).filter((e) => e.automation_id === artifact.automation_id).flatMap((e) => e.evidence_paths).slice(0, 20),
    };
    if (!existing) {
      try { this.registry.register(mapped); } catch { /* already exists globally, ignore */ }
    } else {
      // Registry has no update method; register newer version as separate record not possible same id.
      // Keep M-20 as reuse index: we can mark old obsolete and register versioned ID if needed.
      // For simplicity, update by marking obsolete and re-registering with version suffix when version changes.
      if (existing.version !== mapped.version) {
        try { this.registry.markObsolete(existing.automation_id); } catch { /* ignore */ }
        const versioned: Automation = { ...mapped, automation_id: `${artifact.automation_id}-V${artifact.version}` };
        try { this.registry.register(versioned); } catch { /* ignore */ }
        return;
      }
    }
    try { this.registry.approve(artifact.automation_id); } catch { /* already approved */ }
  }

  private recordTraceForArtifact(artifact: AutomationArtifact): void {
    const reqId = `REQ-M28-${artifact.automation_id}`;
    const storyId = `STORY-M28-${artifact.automation_id}`;
    const acId = `AC-M28-${artifact.automation_id}`;
    const tcId = artifact.test_case_ids[0] ? `TC-${artifact.test_case_ids[0]}` : `TC-M28-${artifact.automation_id}`;
    const autoId = `AUTO-${artifact.automation_id}-V${artifact.version}`;
    const ensure = (node: { node_id: string; type: any; label: string; metadata?: Record<string, unknown> }) => {
      if (!this.trace.getNode(node.node_id)) {
        this.trace.addNode({ node_id: node.node_id, type: node.type, project_id: this.projectId, label: node.label, metadata: node.metadata ?? {}, created_at: now() });
      }
    };
    ensure({ node_id: reqId, type: 'REQUIREMENT', label: artifact.requirement_ids[0] ?? artifact.objective });
    ensure({ node_id: storyId, type: 'STORY', label: artifact.objective });
    ensure({ node_id: acId, type: 'ACCEPTANCE_CRITERION', label: artifact.validations[0] ?? artifact.objective });
    ensure({ node_id: tcId, type: 'TEST_CASE', label: artifact.test_case_ids[0] ?? artifact.automation_id });
    ensure({ node_id: autoId, type: 'AUTOMATION', label: `${artifact.automation_id} v${artifact.version}`, metadata: { state: artifact.state, version: artifact.version } });
    try { this.trace.link(reqId, storyId, 'decomposes_to'); } catch {}
    try { this.trace.link(storyId, acId, 'has_criterion'); } catch {}
    try { this.trace.link(acId, tcId, 'verified_by'); } catch {}
    try { this.trace.link(tcId, autoId, 'automated_by'); } catch {}
  }

  private recordExecutionTrace(artifact: AutomationArtifact, record: AutomationExecutionRecord): void {
    const autoId = `AUTO-${artifact.automation_id}-V${artifact.version}`;
    const execId = `EXEC-M28-${record.execution_id}`;
    const evId = `EV-M28-${record.execution_id}`;
    const resId = `RES-M28-${record.execution_id}`;
    const ensure = (node: { node_id: string; type: any; label: string; metadata?: Record<string, unknown> }) => {
      if (!this.trace.getNode(node.node_id)) {
        this.trace.addNode({ node_id: node.node_id, type: node.type, project_id: this.projectId, label: node.label, metadata: node.metadata ?? {}, created_at: now() });
      }
    };
    ensure({ node_id: autoId, type: 'AUTOMATION', label: `${artifact.automation_id} v${artifact.version}` });
    ensure({ node_id: execId, type: 'EXECUTION', label: record.execution_id, metadata: { status: record.status } });
    ensure({ node_id: evId, type: 'EVIDENCE', label: `Evidence ${record.execution_id}`, metadata: { paths: record.evidence_paths } });
    ensure({ node_id: resId, type: 'RESULT', label: record.status, metadata: { status: record.status } });
    try { this.trace.link(autoId, execId, 'executed_as'); } catch {}
    try { this.trace.link(execId, evId, 'produced'); } catch {}
    try { this.trace.link(evId, resId, 'supports'); } catch {}
    // confirmResult only if evidence exists on disk
    const existingEvidence = record.evidence_paths.filter((p) => existsSync(p));
    if (existingEvidence.length > 0) {
      try { this.trace.confirmResult(resId, [evId]); } catch { /* no confirmation without valid linked evidence */ }
    }
  }

  private updateKnowledgeFromExecution(artifact: AutomationArtifact, record: AutomationExecutionRecord): void {
    const status = record.status === 'PASS' ? 'CONFIRMED' : record.status === 'FAIL' ? 'INFERRED' : 'PENDING_VALIDATION';
    this.knowledge.learn(this.projectId, {
      category: 'TEST_CASE',
      key: `m28:${artifact.automation_id}`,
      value: { automation_id: artifact.automation_id, version: artifact.version, last_status: record.status, executed_at: record.executed_at },
      status: status as any,
      source: 'm28-execution',
      evidence_ids: record.evidence_paths.slice(0, 10),
      related_test_cases: artifact.test_case_ids,
    });
  }

  getSummary() {
    const state = this.store.getState(this.projectId);
    return {
      project_id: this.projectId,
      opportunities: state.opportunities.length,
      designs: state.designs.length,
      artifacts: state.artifacts.length,
      validations: state.validations.length,
      executions: state.executions.length,
      maintenance: state.maintenance.length,
      recommendations: state.recommendations.length,
      ready: state.artifacts.filter((a) => a.state === 'READY').length,
      rejected: state.artifacts.filter((a) => a.state === 'REJECTED').length,
      deprecated: state.artifacts.filter((a) => a.state === 'DEPRECATED').length,
    };
  }
}


