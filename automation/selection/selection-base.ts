/**
 * M-22 — Selección Inteligente de Pruebas según cambios.
 *
 * Modelos de dominio puros (sin adaptadores, sin cantidad de ejecución).
 * La selección siempre es verificable: cada inclusión/exclusión lleva razón
 * explícita y la justificación nunca se presenta como cobertura exhaustiva
 * cuando la información es insuficiente.
 */

/** Tipo de cambio sobre un archivo del repositorio. */
export type ChangeType = 'added' | 'modified' | 'deleted' | 'renamed';

/** Archivo modificado, con su tipo de cambio. */
export interface ChangedFile {
  path: string;
  change_type: ChangeType;
}

/** Alcance de la influencia de un conjunto de cambios. */
export type SelectionScope = 'NARROW' | 'BROAD' | 'UNKNOWN';

/** Resultado de mapear cambios → componentes → test cases. */
export interface ImpactAnalysis {
  changed_files: ChangedFile[];
  affected_components: string[];
  related_test_cases: string[];
  scope: SelectionScope;
  confidence: number;
}

/** Resultado de la selección de pruebas. */
export interface SelectionResult {
  selected: Array<{ test_case_id: string; reason: string; risk_level: string }>;
  excluded: Array<{ test_case_id: string; reason: string }>;
  full_regression_recommended: boolean;
  justification: string;
}
