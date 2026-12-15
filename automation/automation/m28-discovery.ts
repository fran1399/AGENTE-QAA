// M-28.1 — Discovery of automation opportunities.
import { randomUUID } from 'node:crypto';
import { AutomationRegistry } from './registry.js';
import type { AutomationOpportunity, AutomationOpportunityInput, AutomationOpportunityKind } from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';

export interface DiscoveryContext {
  project_id: string;
  inputs: AutomationOpportunityInput[];
  /** Known existing automations/artifacts (IDs) to detect duplicates/already automated. */
  existing_automation_ids?: string[];
  /** Known manual/automated test case IDs currently automated. */
  automated_test_case_ids?: string[];
  /** Capability flags; default web/pwa playwright only. */
  capabilities?: {
    web?: boolean;
    pwa?: boolean;
    api?: boolean;
    hybrid?: boolean;
    native?: boolean;
  };
}

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

function hasExpectedBehavior(input: AutomationOpportunityInput): boolean {
  return typeof input.expected_behavior === 'string' && input.expected_behavior.trim().length > 0;
}

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function inferKind(input: AutomationOpportunityInput, ctx: DiscoveryContext): { kind: AutomationOpportunityKind; blockers: string[]; rationale: string; confidence: 'HIGH' | 'MEDIUM' | 'LOW' } {
  const blockers: string[] = [];
  const caps = { web: true, pwa: true, api: false, hybrid: false, native: false, ...(ctx.capabilities ?? {}) };
  const platform = input.platform ?? 'web';

  if (platform === 'hybrid' || platform === 'native') {
    blockers.push(`Plataforma ${platform} no automatizable con capacidades actuales`);
    return { kind: 'NOT_AUTOMATABLE_WITH_CURRENT_CAPABILITIES', blockers, rationale: `No existe adaptador ejecutable para ${platform} en el alcance actual.`, confidence: 'HIGH' };
  }
  if (platform === 'api' && !caps.api) {
    blockers.push('Plataforma API sin adaptador compatible confirmado');
    return { kind: 'NOT_AUTOMATABLE_WITH_CURRENT_CAPABILITIES', blockers, rationale: 'El input es API pero no hay capacidad API confirmada en el contexto.', confidence: 'MEDIUM' };
  }
  if (!caps.web && (platform === 'web' || platform === 'pwa')) {
    blockers.push(`Capacidad ${platform} no disponible`);
    return { kind: 'NOT_AUTOMATABLE_WITH_CURRENT_CAPABILITIES', blockers, rationale: `Capacidad ${platform} deshabilitada en el contexto.`, confidence: 'HIGH' };
  }

  const automatedTc = new Set(ctx.automated_test_case_ids ?? []);
  if (input.test_case_id && automatedTc.has(input.test_case_id)) {
    return { kind: 'ALREADY_AUTOMATED', blockers, rationale: `El test case ${input.test_case_id} ya figura como automatizado.`, confidence: 'HIGH' };
  }
  if (input.existing_automation_id && (ctx.existing_automation_ids ?? []).includes(input.existing_automation_id)) {
    return { kind: 'ALREADY_AUTOMATED', blockers, rationale: `La automatización ${input.existing_automation_id} ya existe.`, confidence: 'HIGH' };
  }

  if (!hasExpectedBehavior(input) && !input.acceptance_criterion_id && !input.test_case_id) {
    blockers.push('Falta comportamiento esperado/criterio verificable');
    return { kind: 'REQUIRES_HUMAN_INTERVENTION', blockers, rationale: 'No hay comportamiento esperado ni criterio verificable suficiente para diseñar automatización sin intervención humana.', confidence: 'HIGH' };
  }

  const desc = normalizeText(`${input.title} ${input.description}`);
  const needsData = /otp|2fa|pago real|tarjeta real|datos reales|base de datos específica|id externo|credencial externa|secreto externo/.test(desc);
  if (needsData) {
    blockers.push('Puede requerir datos adicionales o sensibles');
    return { kind: 'REQUIRES_ADDITIONAL_DATA', blockers, rationale: 'La descripción sugiere dependencia de datos/credenciales/estados que deben validarse antes de automatizar.', confidence: 'MEDIUM' };
  }

  const needsHuman = /captcha|biometr|huella|face id|manual físico|hardware dedicado|validación legal/.test(desc);
  if (needsHuman) {
    blockers.push('Requiere intervención humana o capacidad fuera de alcance');
    return { kind: 'REQUIRES_HUMAN_INTERVENTION', blockers, rationale: 'El caso sugiere validación humana o capacidad no automatizable de forma confiable.', confidence: 'MEDIUM' };
  }

  return { kind: 'AUTOMATABLE', blockers, rationale: 'Existe comportamiento/alcance suficiente y capacidad compatible para diseñar una automatización candidata.', confidence: hasExpectedBehavior(input) ? 'HIGH' : 'MEDIUM' };
}

export class AutomationOpportunityDiscovery {
  constructor(
    private readonly store: M28AutomationStore,
    private readonly registry?: AutomationRegistry,
  ) {}

  discover(ctx: DiscoveryContext): AutomationOpportunity[] {
    const existingArtifacts = this.store.listArtifacts(ctx.project_id);
    const automatedTcIds = new Set<string>(ctx.automated_test_case_ids ?? []);
    for (const a of existingArtifacts) {
      if (a.state === 'READY' || a.state === 'VALIDATED' || a.state === 'GENERATED') {
        for (const tc of a.test_case_ids) automatedTcIds.add(tc);
      }
    }
    if (this.registry) {
      for (const a of this.registry.list(ctx.project_id)) {
        if (a.status === 'APPROVED' || a.status === 'VALIDATED') automatedTcIds.add(a.test_case_id);
      }
    }
    const knownAutomationIds = new Set<string>([
      ...(ctx.existing_automation_ids ?? []),
      ...existingArtifacts.map((a) => a.automation_id),
      ...(this.registry ? this.registry.list(ctx.project_id).map((a) => a.automation_id) : []),
    ]);

    const out: AutomationOpportunity[] = [];
    for (const input of ctx.inputs) {
      const inferred = inferKind(input, {
        ...ctx,
        automated_test_case_ids: [...automatedTcIds],
        existing_automation_ids: [...knownAutomationIds],
      });

      const opportunity: AutomationOpportunity = {
        opportunity_id: uid('OPP'),
        project_id: ctx.project_id,
        kind: inferred.kind,
        title: input.title,
        description: input.description,
        source_kind: input.source_kind,
        source_refs: {
          ...(input.requirement_id ? { requirement_id: input.requirement_id } : {}),
          ...(input.story_id ? { story_id: input.story_id } : {}),
          ...(input.acceptance_criterion_id ? { acceptance_criterion_id: input.acceptance_criterion_id } : {}),
          ...(input.test_case_id ? { test_case_id: input.test_case_id } : {}),
          ...(input.suite_id ? { suite_id: input.suite_id } : {}),
          ...(input.execution_id ? { execution_id: input.execution_id } : {}),
          ...(input.defect_id ? { defect_id: input.defect_id } : {}),
          ...(input.change_ref ? { change_ref: input.change_ref } : {}),
          ...(input.pattern_ref ? { pattern_ref: input.pattern_ref } : {}),
          ...(input.existing_automation_id ? { existing_automation_id: input.existing_automation_id } : {}),
        },
        related_test_case_ids: input.test_case_id ? [input.test_case_id] : [],
        related_requirement_ids: input.requirement_id ? [input.requirement_id] : [],
        related_automation_ids: input.existing_automation_id ? [input.existing_automation_id] : [],
        automatable: inferred.kind === 'AUTOMATABLE',
        requires_additional_data: inferred.kind === 'REQUIRES_ADDITIONAL_DATA',
        requires_human_intervention: inferred.kind === 'REQUIRES_HUMAN_INTERVENTION',
        blockers: inferred.blockers,
        rationale: inferred.rationale,
        confidence: inferred.confidence,
        discovered_at: now(),
      };
      this.store.saveOpportunity(ctx.project_id, opportunity);
      out.push(opportunity);
    }
    return out;
  }

  detectDuplicates(projectId: string, candidate: { test_case_id?: string; title: string; expected_behavior?: string }): AutomationOpportunity[] {
    const title = normalizeText(candidate.title);
    const expected = normalizeText(candidate.expected_behavior ?? '');
    return this.store.listOpportunities(projectId).filter((o) => {
      if (candidate.test_case_id && o.related_test_case_ids.includes(candidate.test_case_id)) return true;
      const sameTitle = normalizeText(o.title) === title;
      const sameExpected = expected.length > 0 && normalizeText(o.description).includes(expected);
      return sameTitle || sameExpected;
    });
  }
}


