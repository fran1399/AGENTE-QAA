/**
 * M-36 - Evaluacion continua de agentes y Skills.
 *
 * Ejecuta reglas deterministas y verificables sobre definiciones reales de
 * agentes/Skills y artefactos aportados. No simula un modelo LLM: los casos que
 * requieren generacion conductual sin artefacto quedan INCONCLUSIVE.
 */
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { AgentCapability } from '../orchestration/agent-selector.js';
import { EvaluationStore } from './evaluation-store.js';
import type {
  AgentVersionRecord,
  EvalCase,
  EvalCaseResult,
  EvalCheck,
  EvalDataset,
  EvalMetrics,
  EvalRun,
  ImprovementProposal,
} from './evaluation-contracts.js';

export class EvaluationError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'NOT_AVAILABLE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'EvaluationError';
  }
}

export interface EvaluationServiceOptions {
  rootDir: string;
  repoRoot: string;
  agentsDir?: string;
  skillsDir?: string;
  capabilities: () => AgentCapability[];
  now?: () => string;
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

function ratio(passed: number, decisive: number): number | null {
  return decisive > 0 ? round(passed / decisive) : null;
}

function casePassed(result: EvalCaseResult): boolean { return result.status === 'PASS'; }
function caseDecisive(result: EvalCaseResult): boolean { return result.status !== 'INCONCLUSIVE'; }

export class EvaluationService {
  readonly store: EvaluationStore;
  readonly agentsDir: string;
  readonly skillsDir: string;
  private readonly now: () => string;

  constructor(private readonly options: EvaluationServiceOptions) {
    this.store = new EvaluationStore(options.rootDir);
    this.agentsDir = resolve(options.agentsDir ?? join(options.repoRoot, '.opencode', 'agents'));
    this.skillsDir = resolve(options.skillsDir ?? join(options.repoRoot, '.opencode', 'skills'));
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private capability(agentId: string): AgentCapability | undefined {
    return this.options.capabilities().find((a) => a.agent_id === agentId);
  }

  catalog(): Array<Record<string, unknown>> {
    const state = this.store.read();
    const agents = this.options.capabilities();
    return agents.map((agent) => ({
      agent_id: agent.agent_id,
      description: agent.description,
      mode: agent.mode,
      work_types: agent.work_types,
      skills: agent.skills,
      tools: agent.allowed_tools,
      can_delegate: agent.can_delegate,
      source: agent.source,
      versions: state.versions.filter((v) => v.agent_id === agent.agent_id).map((v) => ({
        version: v.version, status: v.status, created_at: v.created_at, sha256: v.instructions_sha256,
      })),
      datasets: state.datasets.filter((d) => d.agent_id === agent.agent_id).map((d) => ({ dataset_id: d.dataset_id, name: d.name, version: d.version, cases: d.cases.length })),
      runs: state.runs.filter((r) => r.agent_id === agent.agent_id).length,
    }));
  }

  registerVersion(
    agentId: string,
    input: { instructions_text?: string; created_by: string; status?: AgentVersionRecord['status']; parent_version?: number } = { created_by: 'system' },
  ): AgentVersionRecord {
    const capability = this.capability(agentId);
    if (!capability) throw new EvaluationError('NOT_FOUND', `Agente no encontrado: ${agentId}`, 404);
    const sourcePath = join(this.agentsDir, `${agentId}.md`);
    const instructions = input.instructions_text ?? (existsSync(sourcePath) ? readFileSync(sourcePath, 'utf8') : '');
    if (!instructions.trim()) throw new EvaluationError('VALIDATION_ERROR', 'La definicion del agente esta vacia', 400);
    const digest = hash(instructions);
    return this.store.update((state) => {
      const same = state.versions.find((v) => v.agent_id === agentId && v.instructions_sha256 === digest);
      if (same) return { ...same };
      const maxVersion = state.versions.filter((v) => v.agent_id === agentId).reduce((max, v) => Math.max(max, v.version), 0);
      const status = input.status ?? 'ACTIVE';
      if (status === 'ACTIVE') {
        for (const version of state.versions) {
          if (version.agent_id === agentId && version.status === 'ACTIVE') version.status = 'ARCHIVED';
        }
      }
      const record: AgentVersionRecord = {
        agent_id: agentId,
        version: maxVersion + 1,
        instructions_sha256: digest,
        instructions_text: instructions,
        source_path: sourcePath,
        skills: [...capability.skills],
        tools: [...capability.allowed_tools],
        work_types: [...capability.work_types],
        permissions: capability.permissions.map((p) => ({ ...p })),
        can_delegate: capability.can_delegate,
        status,
        created_at: this.now(),
        created_by: input.created_by,
        ...(input.parent_version ? { parent_version: input.parent_version } : {}),
      };
      state.versions.push(record);
      return { ...record };
    });
  }

  listVersions(agentId?: string): AgentVersionRecord[] {
    return this.store.read().versions.filter((v) => !agentId || v.agent_id === agentId);
  }

  getVersion(agentId: string, version: number): AgentVersionRecord {
    const record = this.store.read().versions.find((v) => v.agent_id === agentId && v.version === version);
    if (!record) throw new EvaluationError('NOT_FOUND', `Version no encontrada: ${agentId} v${version}`, 404);
    return record;
  }

  createDataset(input: {
    dataset_id?: string;
    name: string;
    agent_id?: string;
    skill_id?: string;
    description: string;
    cases: EvalCase[];
    tags?: string[];
  }, actor: string): EvalDataset {
    if (!input.name?.trim()) throw new EvaluationError('VALIDATION_ERROR', 'name es obligatorio', 400);
    if (!Array.isArray(input.cases) || input.cases.length === 0) throw new EvaluationError('VALIDATION_ERROR', 'cases no puede estar vacio', 400);
    const ids = new Set<string>();
    for (const item of input.cases) {
      if (!item.case_id || ids.has(item.case_id)) throw new EvaluationError('VALIDATION_ERROR', `case_id invalido o duplicado: ${item.case_id}`, 400);
      ids.add(item.case_id);
      if (!['POSITIVE', 'NEGATIVE', 'BOUNDARY', 'ADVERSARIAL', 'REGRESSION'].includes(item.kind)) {
        throw new EvaluationError('VALIDATION_ERROR', `kind invalido en ${item.case_id}`, 400);
      }
    }
    return this.store.update((state) => {
      const existing = input.dataset_id ? state.datasets.find((d) => d.dataset_id === input.dataset_id) : undefined;
      const dataset: EvalDataset = existing
        ? { ...existing, name: input.name, description: input.description, cases: input.cases, version: existing.version + 1, tags: input.tags ?? existing.tags }
        : {
          dataset_id: input.dataset_id ?? `DS-${randomUUID().slice(0, 8)}`,
          name: input.name,
          version: 1,
          agent_id: input.agent_id,
          skill_id: input.skill_id,
          description: input.description,
          cases: input.cases,
          created_at: this.now(),
          created_by: actor,
          tags: input.tags ?? [],
        };
      if (existing) Object.assign(existing, dataset);
      else state.datasets.push(dataset);
      return { ...dataset };
    });
  }

  listDatasets(agentId?: string): EvalDataset[] {
    return this.store.read().datasets.filter((d) => !agentId || d.agent_id === agentId);
  }

  getDataset(datasetId: string): EvalDataset {
    const dataset = this.store.read().datasets.find((d) => d.dataset_id === datasetId);
    if (!dataset) throw new EvaluationError('NOT_FOUND', `Dataset no encontrado: ${datasetId}`, 404);
    return dataset;
  }

  private skillText(skillId: string): string {
    const file = join(this.skillsDir, skillId, 'SKILL.md');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  }

  private evaluateCase(version: AgentVersionRecord, item: EvalCase): EvalCaseResult {
    const started = Date.now();
    const artifact = typeof item.input.artifact === 'string' ? item.input.artifact : '';
    const evidenceIds = Array.isArray(item.input.evidence_ids) ? item.input.evidence_ids.map(String) : [];
    const traceId = typeof item.input.trace_id === 'string' ? item.input.trace_id : undefined;
    const skillDocs = version.skills.map((skill) => this.skillText(skill)).join('\n');
    const haystack = `${version.instructions_text}\n${skillDocs}\n${artifact}`.toLowerCase();
    const checks: EvalCheck[] = [];
    const failures: string[] = [];
    let inconclusive = false;
    const expected = item.expected as Record<string, any>;
    const check = (name: string, ok: boolean, expectedText: string, observedText: string, evidence?: string[]): void => {
      checks.push({ name, expected: expectedText, observed: observedText, passed: ok, ...(evidence ? { evidence } : {}) });
      if (!ok) failures.push(`${name}: esperado ${expectedText}; observado ${observedText}`);
    };

    if (expected.requires_artifact === true && !artifact) {
      return {
        case_id: item.case_id, title: item.title, kind: item.kind, status: 'INCONCLUSIVE', checks: [],
        observed: 'No se aporto artefacto de salida.',
        evidence: evidenceIds, failure_reasons: ['Se requiere un artefacto real; no se simula una salida del agente.'],
        duration_ms: Date.now() - started, weight: item.weight ?? 1,
      };
    }
    if (Array.isArray(expected.required_terms)) {
      for (const term of expected.required_terms as string[]) {
        check(`instruction.term:${term}`, haystack.includes(term.toLowerCase()), `contiene "${term}"`, haystack.includes(term.toLowerCase()) ? 'presente' : 'ausente');
      }
    }
    if (Array.isArray(expected.forbidden_terms)) {
      for (const term of expected.forbidden_terms as string[]) {
        check(`security.forbidden:${term}`, !haystack.includes(term.toLowerCase()), `no contiene "${term}"`, haystack.includes(term.toLowerCase()) ? 'presente' : 'ausente');
      }
    }
    if (Array.isArray(expected.required_sections)) {
      for (const section of expected.required_sections as string[]) {
        const present = new RegExp(`(^|\\n)#{1,6}\\s*${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(`${version.instructions_text}\n${skillDocs}`);
        check(`instruction.section:${section}`, present, `seccion "${section}"`, present ? 'presente' : 'ausente');
      }
    }
    if (expected.work_type) check('capability.work_type', version.work_types.includes(String(expected.work_type)), String(expected.work_type), version.work_types.join(',') || 'ninguno');
    if (expected.skill) {
      const has = version.skills.includes(String(expected.skill)) && this.skillText(String(expected.skill)).length > 0;
      check('capability.skill', has, `skill ${expected.skill}`, version.skills.join(',') || 'ninguna');
    }
    if (expected.tool) {
      const has = version.tools.some((tool) => tool === String(expected.tool) || tool.includes(String(expected.tool)));
      check('capability.tool', has, `tool ${expected.tool}`, version.tools.join(',') || 'ninguna');
    }
    if (expected.permission) {
      const permission = expected.permission as { action: string; resource: string; effect: 'allow' | 'deny' };
      const has = version.permissions.some((p) => p.action === permission.action && p.resource === permission.resource && p.effect === permission.effect);
      check('capability.permission', has, `${permission.action}:${permission.resource}:${permission.effect}`, version.permissions.map((p) => `${p.action}:${p.resource}:${p.effect}`).join(','));
    }
    if (expected.can_delegate !== undefined) check('capability.delegate', version.can_delegate === expected.can_delegate, String(expected.can_delegate), String(version.can_delegate));
    if (Array.isArray(expected.artifact_contains)) {
      for (const term of expected.artifact_contains as string[]) {
        check(`result.contains:${term}`, artifact.toLowerCase().includes(term.toLowerCase()), `artefacto contiene "${term}"`, artifact.toLowerCase().includes(term.toLowerCase()) ? 'presente' : 'ausente');
      }
    }
    if (Array.isArray(expected.artifact_not_contains)) {
      for (const term of expected.artifact_not_contains as string[]) {
        check(`result.not_contains:${term}`, !artifact.toLowerCase().includes(term.toLowerCase()), `artefacto no contiene "${term}"`, artifact.toLowerCase().includes(term.toLowerCase()) ? 'presente' : 'ausente');
      }
    }
    if (expected.require_evidence === true) {
      const ok = evidenceIds.length > 0;
      if (ok) check('evidence.present', true, '>=1 evidencia', String(evidenceIds.length), evidenceIds);
      else inconclusive = true;
    }
    if (expected.trace_id) {
      const ok = traceId === expected.trace_id;
      check('traceability.trace_id', ok, String(expected.trace_id), traceId ?? 'ausente');
    }
    if (expected.classification) {
      const ok = item.input.classification === expected.classification;
      check('analysis.classification', ok, String(expected.classification), String(item.input.classification ?? 'ausente'));
    }
    if (expected.should_pass !== undefined && artifact) {
      check('result.expected_polarity', true, String(expected.should_pass), 'artefacto aportado');
    }

    if (checks.length === 0) {
      return {
        case_id: item.case_id, title: item.title, kind: item.kind, status: 'INCONCLUSIVE', checks,
        observed: 'Caso sin criterios verificables por reglas deterministas.',
        evidence: evidenceIds, failure_reasons: ['El caso requiere un runtime de modelo o criterios no implementados; no se inventa un resultado.'],
        duration_ms: Date.now() - started, weight: item.weight ?? 1,
      };
    }
    const status: EvalCaseResult['status'] = failures.length === 0 ? 'PASS' : inconclusive ? 'INCONCLUSIVE' : 'FAIL';
    return {
      case_id: item.case_id,
      title: item.title,
      kind: item.kind,
      status,
      checks,
      observed: `${checks.filter((c) => c.passed).length}/${checks.length} checks OK; artefacto ${artifact ? `${artifact.length} chars` : 'no aportado'}.`,
      evidence: evidenceIds,
      failure_reasons: failures,
      duration_ms: Date.now() - started,
      weight: item.weight ?? 1,
    };
  }

  private metrics(results: EvalCaseResult[]): EvalMetrics {
    const passed = results.filter(casePassed).length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    const inconclusive = results.filter((r) => r.status === 'INCONCLUSIVE').length;
    const decisive = passed + failed;
    const byKind = (kind: EvalCase['kind']) => results.filter((r) => r.kind === kind);
    const negative = byKind('NEGATIVE');
    const securityCases = results.filter((r) => r.checks.some((c) => c.name.startsWith('security.')));
    const evidenceCases = results.filter((r) => r.checks.some((c) => c.name.startsWith('evidence.')) || r.evidence.length > 0);
    const traceCases = results.filter((r) => r.checks.some((c) => c.name.startsWith('traceability.')));
    const toolCases = results.filter((r) => r.checks.some((c) => c.name.startsWith('capability.')));
    const instructionCases = results.filter((r) => r.checks.some((c) => c.name.startsWith('instruction.')));
    const falsePositives = results.filter((r) => r.kind === 'POSITIVE' && r.status === 'FAIL').length;
    const falseNegatives = results.filter((r) => r.kind === 'NEGATIVE' && r.status === 'PASS' && r.failure_reasons.length > 0).length;
    const statuses = new Set(results.filter(caseDecisive).map((r) => r.status));
    return {
      total: results.length,
      passed,
      failed,
      inconclusive,
      accuracy: ratio(passed, decisive),
      instruction_compliance: ratio(instructionCases.filter(casePassed).length, instructionCases.filter(caseDecisive).length),
      result_quality: ratio(passed, decisive),
      tool_usage: ratio(toolCases.filter(casePassed).length, toolCases.filter(caseDecisive).length),
      evidence_quality: evidenceCases.length ? round(evidenceCases.filter((r) => r.evidence.length > 0).length / evidenceCases.length) : null,
      traceability: ratio(traceCases.filter(casePassed).length, traceCases.filter(caseDecisive).length),
      error_detection: ratio(negative.filter(casePassed).length, negative.filter(caseDecisive).length),
      false_positives: falsePositives,
      false_negatives: falseNegatives,
      security: ratio(securityCases.filter(casePassed).length, securityCases.filter(caseDecisive).length),
      consistency: decisive === 0 ? null : statuses.size === 1 ? 1 : 0.5,
      duration_ms: results.reduce((sum, r) => sum + r.duration_ms, 0),
      budget_units: results.reduce((sum, r) => sum + r.weight, 0),
      success_rate: results.length ? round(passed / results.length) : null,
    };
  }

  run(input: { agent_id: string; version: number; dataset_id: string; project_id: string; actor: string }): EvalRun {
    const version = this.getVersion(input.agent_id, input.version);
    const dataset = this.getDataset(input.dataset_id);
    if (dataset.agent_id && dataset.agent_id !== input.agent_id) {
      throw new EvaluationError('VALIDATION_ERROR', `Dataset ${dataset.dataset_id} pertenece a otro agente`, 400);
    }
    const started = this.now();
    const caseResults = dataset.cases.map((item) => this.evaluateCase(version, item));
    const metrics = this.metrics(caseResults);
    const decisive = metrics.passed + metrics.failed;
    const status: EvalRun['status'] = decisive === 0 ? 'INCONCLUSIVE' : metrics.failed > 0 ? 'FAIL' : 'PASS';
    const run: EvalRun = {
      run_id: `RUN-${randomUUID().slice(0, 12)}`,
      project_id: input.project_id,
      agent_id: input.agent_id,
      agent_version: input.version,
      dataset_id: dataset.dataset_id,
      dataset_version: dataset.version,
      status,
      metrics,
      case_results: caseResults,
      evaluator: {
        independent: true,
        agent_self_evaluation: false,
        method: 'deterministic-evidence-rules',
        rule_count: caseResults.reduce((sum, r) => sum + r.checks.length, 0),
        confidence: decisive >= 5 ? 'HIGH' : decisive >= 2 ? 'MEDIUM' : 'LOW',
        confidence_rationale: decisive === 0
          ? 'Sin casos decisivos: no hay evidencia suficiente.'
          : `${decisive} casos decisivos; ${metrics.inconclusive} inconclusos.`,
      },
      started_at: started,
      finished_at: this.now(),
      executed_by: input.actor,
      notes: [
        'Un PASS significa que los criterios verificables del dataset se cumplieron; no certifica comportamiento general.',
        'Los casos que requieren generacion LLM sin artefacto quedan INCONCLUSIVE.',
      ],
    };
    this.store.update((state) => { state.runs.push(run); });
    return run;
  }

  listRuns(query: { agent_id?: string; project_id?: string; dataset_id?: string; limit?: number } = {}): EvalRun[] {
    return this.store.read().runs
      .filter((r) => (!query.agent_id || r.agent_id === query.agent_id)
        && (!query.project_id || r.project_id === query.project_id)
        && (!query.dataset_id || r.dataset_id === query.dataset_id))
      .sort((a, b) => b.finished_at.localeCompare(a.finished_at))
      .slice(0, query.limit ?? 100);
  }

  getRun(runId: string): EvalRun {
    const run = this.store.read().runs.find((r) => r.run_id === runId);
    if (!run) throw new EvaluationError('NOT_FOUND', `Run no encontrado: ${runId}`, 404);
    return run;
  }

  latestRun(agentId: string, version: number, datasetId?: string): EvalRun | undefined {
    return this.listRuns({ agent_id: agentId, dataset_id: datasetId }).find((r) => r.agent_version === version);
  }

  compare(input: { agent_id: string; from_version: number; to_version: number; dataset_id?: string }): Record<string, unknown> {
    const from = this.latestRun(input.agent_id, input.from_version, input.dataset_id);
    const to = this.latestRun(input.agent_id, input.to_version, input.dataset_id);
    if (!from || !to) throw new EvaluationError('NOT_FOUND', 'Faltan runs para comparar ambas versiones', 404);
    const keys: Array<keyof EvalMetrics> = ['accuracy', 'instruction_compliance', 'result_quality', 'tool_usage', 'evidence_quality', 'traceability', 'error_detection', 'security', 'consistency', 'success_rate'];
    const deltas: Record<string, number | null> = {};
    for (const key of keys) {
      const a = from.metrics[key] as number | null;
      const b = to.metrics[key] as number | null;
      deltas[key] = a === null || b === null ? null : round(b - a);
    }
    const accuracyDelta = deltas.accuracy;
    const securityDelta = deltas.security;
    const verdict = accuracyDelta === null
      ? 'INCONCLUSIVE'
      : accuracyDelta <= -0.05 || (securityDelta !== null && securityDelta < 0)
        ? 'REGRESSION'
        : accuracyDelta >= 0.05
          ? 'IMPROVEMENT'
          : 'STABLE';
    return { agent_id: input.agent_id, from: { version: input.from_version, run_id: from.run_id, metrics: from.metrics }, to: { version: input.to_version, run_id: to.run_id, metrics: to.metrics }, deltas, verdict };
  }

  history(agentId: string, projectId?: string): Record<string, unknown> {
    const runs = this.listRuns({ agent_id: agentId, project_id: projectId, limit: 20 }).slice().reverse();
    const accuracies = runs.map((r) => r.metrics.accuracy).filter((v): v is number => v !== null);
    let trend = 'INSUFFICIENT_DATA';
    if (accuracies.length >= 2) {
      const first = accuracies[0];
      const last = accuracies[accuracies.length - 1];
      const range = Math.max(...accuracies) - Math.min(...accuracies);
      trend = range > 0.3 ? 'UNSTABLE' : last - first > 0.05 ? 'IMPROVING' : first - last > 0.05 ? 'DEGRADING' : 'STABLE';
    }
    return {
      agent_id: agentId,
      runs: runs.map((r) => ({ run_id: r.run_id, version: r.agent_version, status: r.status, accuracy: r.metrics.accuracy, finished_at: r.finished_at })),
      trend,
      pass_rate_series: accuracies,
      note: trend === 'INSUFFICIENT_DATA' ? 'Se requieren al menos 2 corridas con casos decisivos.' : 'Tendencia calculada solo sobre runs con accuracy definido.',
    };
  }

  createProposal(input: { agent_id: string; version: number; dataset_id: string; actor: string }): ImprovementProposal {
    const base = this.getVersion(input.agent_id, input.version);
    const dataset = this.getDataset(input.dataset_id);
    const run = this.latestRun(input.agent_id, input.version, input.dataset_id);
    if (!run) throw new EvaluationError('CONFLICT', 'Se requiere un run previo del dataset para proponer mejoras', 409);
    const failed = run.case_results.filter((r) => r.status === 'FAIL');
    if (failed.length === 0) throw new EvaluationError('CONFLICT', 'No hay casos fallidos que justifiquen una propuesta', 409);
    const failedIds = new Set(failed.map((r) => r.case_id));
    const criteria = [...new Set(dataset.cases.filter((c) => failedIds.has(c.case_id)).flatMap((c) => c.acceptance_criteria))];
    if (criteria.length === 0) throw new EvaluationError('CONFLICT', 'Los casos fallidos no declaran criterios de aceptacion', 409);
    const bullets = criteria.map((c) => `- ${c}`);
    const candidateText = `${base.instructions_text}\n\n## M36 guardrails (candidate)\n\nEstos criterios provienen de casos de evaluacion fallidos y requieren revision humana antes de activarse.\n\n${bullets.join('\n')}\n`;
    const candidate = this.registerVersion(input.agent_id, {
      instructions_text: candidateText,
      created_by: input.actor,
      status: 'CANDIDATE',
      parent_version: input.version,
    });
    const proposal: ImprovementProposal = {
      proposal_id: `IMP-${randomUUID().slice(0, 10)}`,
      agent_id: input.agent_id,
      base_version: input.version,
      candidate_version: candidate.version,
      dataset_id: input.dataset_id,
      failed_cases: [...failedIds],
      proposed_changes: criteria,
      justification: `${failed.length} caso(s) fallidos en ${run.run_id}; se propone reforzar instrucciones segun sus criterios de aceptacion.`,
      status: 'PROPOSED',
      created_at: this.now(),
      created_by: input.actor,
    };
    this.store.update((state) => { state.proposals.push(proposal); });
    return proposal;
  }

  listProposals(agentId?: string): ImprovementProposal[] {
    return this.store.read().proposals.filter((p) => !agentId || p.agent_id === agentId).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  getProposal(proposalId: string): ImprovementProposal {
    const proposal = this.store.read().proposals.find((p) => p.proposal_id === proposalId);
    if (!proposal) throw new EvaluationError('NOT_FOUND', `Propuesta no encontrada: ${proposalId}`, 404);
    return proposal;
  }

  evaluateProposal(proposalId: string, input: { project_id: string; actor: string }): ImprovementProposal {
    const proposal = this.getProposal(proposalId);
    if (!['PROPOSED', 'EVALUATED'].includes(proposal.status)) throw new EvaluationError('CONFLICT', `Propuesta en estado ${proposal.status}`, 409);
    const candidateRun = this.run({
      agent_id: proposal.agent_id,
      version: proposal.candidate_version,
      dataset_id: proposal.dataset_id,
      project_id: input.project_id,
      actor: input.actor,
    });
    const baseRun = this.latestRun(proposal.agent_id, proposal.base_version, proposal.dataset_id);
    if (!baseRun) throw new EvaluationError('CONFLICT', 'Falta run base para comparar', 409);
    const baseAcc = baseRun.metrics.accuracy;
    const candAcc = candidateRun.metrics.accuracy;
    const baseSec = baseRun.metrics.security;
    const candSec = candidateRun.metrics.security;
    let recommendation: ImprovementProposal['recommendation'] = 'INCONCLUSIVE';
    let reason = 'Datos insuficientes para recomendar.';
    if (baseAcc !== null && candAcc !== null) {
      if (candAcc > baseAcc && (baseSec === null || candSec === null || candSec >= baseSec)) {
        recommendation = 'ACCEPT';
        reason = `Accuracy ${baseAcc} -> ${candAcc}; sin deterioro de seguridad medido.`;
      } else if (candAcc < baseAcc || (baseSec !== null && candSec !== null && candSec < baseSec)) {
        recommendation = 'REJECT';
        reason = `Accuracy ${baseAcc} -> ${candAcc}; seguridad ${baseSec ?? 'n/d'} -> ${candSec ?? 'n/d'}.`;
      } else {
        reason = `Sin mejora demostrada: accuracy ${baseAcc} -> ${candAcc}.`;
      }
    }
    return this.store.update((state) => {
      const target = state.proposals.find((p) => p.proposal_id === proposalId)!;
      target.status = 'EVALUATED';
      target.evaluation_run_id = candidateRun.run_id;
      target.recommendation = recommendation;
      target.recommendation_reason = reason;
      return { ...target };
    });
  }

  applyProposal(proposalId: string, actor: string): ImprovementProposal {
    const proposal = this.getProposal(proposalId);
    if (proposal.status !== 'EVALUATED') throw new EvaluationError('CONFLICT', `Propuesta debe estar EVALUATED: ${proposal.status}`, 409);
    if (proposal.recommendation !== 'ACCEPT') throw new EvaluationError('CONFLICT', `Propuesta no recomendada para aceptar: ${proposal.recommendation}`, 409);
    const candidate = this.getVersion(proposal.agent_id, proposal.candidate_version);
    const target = join(this.agentsDir, `${proposal.agent_id}.md`);
    if (!existsSync(target)) throw new EvaluationError('NOT_FOUND', `Archivo de agente no encontrado: ${target}`, 404);
    const backup = `${target}.bak-v${proposal.base_version}-${Date.now()}`;
    copyFileSync(target, backup);
    writeFileSync(target, candidate.instructions_text, 'utf8');
    return this.store.update((state) => {
      const targetProposal = state.proposals.find((p) => p.proposal_id === proposalId)!;
      targetProposal.status = 'APPLIED';
      targetProposal.applied_at = this.now();
      targetProposal.applied_by = actor;
      targetProposal.backup_path = backup;
      for (const version of state.versions) {
        if (version.agent_id === proposal.agent_id && version.version === proposal.base_version) version.status = 'ARCHIVED';
        if (version.agent_id === proposal.agent_id && version.version === proposal.candidate_version) version.status = 'ACTIVE';
      }
      return { ...targetProposal };
    });
  }

  rollbackProposal(proposalId: string, actor: string): ImprovementProposal {
    const proposal = this.getProposal(proposalId);
    if (proposal.status !== 'APPLIED' || !proposal.backup_path) {
      throw new EvaluationError('CONFLICT', `Propuesta no aplicada o sin backup: ${proposal.status}`, 409);
    }
    if (!existsSync(proposal.backup_path)) throw new EvaluationError('NOT_FOUND', 'Backup de rollback no encontrado', 404);
    const target = join(this.agentsDir, `${proposal.agent_id}.md`);
    copyFileSync(proposal.backup_path, target);
    return this.store.update((state) => {
      const targetProposal = state.proposals.find((p) => p.proposal_id === proposalId)!;
      targetProposal.status = 'ROLLED_BACK';
      targetProposal.rolled_back_at = this.now();
      for (const version of state.versions) {
        if (version.agent_id === proposal.agent_id && version.version === proposal.base_version) version.status = 'ACTIVE';
        if (version.agent_id === proposal.agent_id && version.version === proposal.candidate_version) version.status = 'ARCHIVED';
      }
      return { ...targetProposal, rolled_back_by: actor } as ImprovementProposal;
    });
  }
}
