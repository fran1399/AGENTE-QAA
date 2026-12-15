// M-20 — Modelos de datos de Automatizaciones Reutilizables.
//
// Ciclo: DISCOVER → DESIGN → GENERATE → VALIDATE → EXECUTE → RECORD → REUSE.
// Este archivo define únicamente el contrato de datos. La lógica de generación
// y validación vive en `generator.ts` y la persistencia/reutilización en
// `registry.ts`, de modo que el runner pueda ejecutar automatizaciones
// aprobadas sin intervención de IA.

/** Un paso atómico descubierto/diseñado y luego generado como automatización. */
export interface AutomationStep {
  step_id: string;
  action: string;
  locator?: string;
  value?: string;
}

/** Estados del ciclo de vida de una automatización. */
export type AutomationStatus = 'DRAFT' | 'VALIDATED' | 'APPROVED' | 'OBSOLETE';

/**
 * Automatización persistible y reutilizable.
 *
 * `evidence_ids` vincula la automatización con las evidencias producidas por
 * el runner (RECORD), sin acoplar este módulo a los adaptadores de ejecución.
 */
export interface Automation {
  automation_id: string;
  project_id: string;
  test_case_id: string;
  version: number;
  steps: AutomationStep[];
  status: AutomationStatus;
  created_at: string;
  updated_at: string;
  evidence_ids: string[];
}

/** Resultado estructurado de la validación de una automatización. */
export interface AutomationValidationResult {
  valid: boolean;
  errors: string[];
}
