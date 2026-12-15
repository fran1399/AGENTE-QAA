// M-24 — Diagnóstico Inteligente de Fallos (modelos).
//
// Modelos independientes del adaptador de ejecución: el diagnóstico sólo
// consume evidencia ya capturada y decide una categoría con su clasificación
// QA. Regla rectora: NO EVIDENCE = NO CONFIRMED RESULT; un FAIL nunca se
// transforma en APP_BUG automáticamente.

import type { ExecutionHistoryEntry, FailureClassification } from '../memory/memory-base.js';

/** Causa raíz propuesta para un fallo observado. */
export type DiagnosisCategory =
  | 'APP_DEFECT'
  | 'AUTOMATION_ERROR'
  | 'INFRASTRUCTURE'
  | 'CONFIGURATION'
  | 'TEST_DATA'
  | 'AUTH_PERMISSION'
  | 'INTERMITTENT'
  | 'INCONCLUSIVE';

/** Pieza de evidencia verificable que sustenta (o descarta) una conclusión. */
export interface FailureEvidence {
  type: 'SCREENSHOT' | 'LOG' | 'TRACE' | 'HISTORY' | 'RECENT_CHANGE' | 'CONTEXT';
  id: string;
  summary: string;
}

/** Datos controlados con los que se alimenta el diagnóstico (nunca inferidos). */
export interface DiagnosisInput {
  test_case_id: string;
  project_id: string;
  expected: string;
  observed: string;
  evidence: FailureEvidence[];
  history: ExecutionHistoryEntry[];
  recent_changes: string[];
  error_message?: string;
}

/** Conclusión trazable: toda afirmación lleva explicación y evidencia usada. */
export interface DiagnosisResult {
  category: DiagnosisCategory;
  classification: FailureClassification;
  confidence: number;
  explanation: string;
  evidence_used: string[];
  possible_causes: string[];
  next_steps: string[];
  requires_human_approval: boolean;
}
