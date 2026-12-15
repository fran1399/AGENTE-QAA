// M-28.2 — Automation design (reviewable before code generation).
import { randomUUID } from 'node:crypto';
import type { AutomationDesign, AutomationDesignStep, AutomationOpportunity } from './m28-contracts.js';
import { M28AutomationStore } from './m28-store.js';

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

export interface DesignInput {
  opportunity: AutomationOpportunity;
  objective?: string;
  preconditions?: string[];
  required_data?: string[];
  steps?: AutomationDesignStep[];
  expected_results?: string[];
  verifications?: string[];
  required_evidence?: string[];
  risks?: string[];
  dependencies?: string[];
  acceptance_criteria?: string[];
  cleanup_strategy?: string[];
  execution_conditions?: string[];
  platform?: 'web' | 'pwa' | 'api';
  adapter?: 'playwright' | 'api' | 'contract';
}

export class AutomationDesigner {
  constructor(private readonly store: M28AutomationStore) {}

  design(input: DesignInput): AutomationDesign {
    const o = input.opportunity;
    if (o.kind !== 'AUTOMATABLE') {
      throw new Error(`No se puede diseñar automatización para oportunidad ${o.opportunity_id} con estado ${o.kind}`);
    }
    const designId = uid('DSN');
    const automationId = `AUTM28-${randomUUID().slice(0, 12).toUpperCase()}`;
    const existing = this.store.listArtifacts(o.project_id).filter((a) => a.test_case_ids.some((tc) => o.related_test_case_ids.includes(tc)));
    const version = existing.length > 0 ? Math.max(...existing.map((a) => a.version)) + 1 : 1;

    const steps: AutomationDesignStep[] = (input.steps && input.steps.length > 0)
      ? input.steps.map((s, i) => ({ ...s, order: i + 1, step_id: s.step_id || `S${i + 1}` }))
      : [
          { step_id: 'S1', order: 1, action: 'navigate', target: '/', notes: 'Abrir la página objetivo definida por el contexto' },
          { step_id: 'S2', order: 2, action: 'assert_visible', target: 'main', assertion: 'El contenido principal está visible' },
        ];

    const design: AutomationDesign = {
      design_id: designId,
      project_id: o.project_id,
      opportunity_id: o.opportunity_id,
      automation_id: automationId,
      version,
      objective: input.objective ?? o.title,
      requirement_ids: o.related_requirement_ids,
      test_case_ids: o.related_test_case_ids,
      preconditions: input.preconditions ?? ['Entorno de prueba disponible', 'Datos de prueba validados'],
      required_data: input.required_data ?? [],
      steps,
      actions: steps.map((s) => s.action),
      expected_results: input.expected_results ?? [o.description],
      verifications: input.verifications ?? steps.filter((s) => s.assertion).map((s) => s.assertion as string),
      required_evidence: input.required_evidence ?? ['screenshot', 'trace', 'assertions-log'],
      risks: input.risks ?? o.blockers,
      dependencies: input.dependencies ?? [],
      acceptance_criteria: input.acceptance_criteria ?? [o.description],
      cleanup_strategy: input.cleanup_strategy ?? ['Restaurar estado local si aplica', 'No dejar datos persistentes sensibles'],
      execution_conditions: input.execution_conditions ?? ['Pre-flight READY', 'Navegador disponible', 'Evidencia habilitada'],
      platform: input.platform ?? 'web',
      adapter: input.adapter ?? 'playwright',
      status: 'DRAFT',
      created_at: now(),
      updated_at: now(),
    };
    this.store.saveDesign(o.project_id, design);
    return design;
  }

  approve(designId: string, projectId: string): AutomationDesign {
    const design = this.store.listDesigns(projectId).find((d) => d.design_id === designId);
    if (!design) throw new Error(`Design no encontrado: ${designId}`);
    design.status = 'APPROVED';
    design.updated_at = now();
    this.store.saveDesign(projectId, design);
    return design;
  }
}
