// M-21 — Trazabilidad Integral (modelos de datos).
//
// Cadena consultable en ambos sentidos:
//   REQUISITO → HISTORIA → CRITERIO DE ACEPTACIÓN → TEST CASE → EJECUCIÓN
//   → EVIDENCIA → RESULTADO → INCIDENCIA
//
// Este archivo define únicamente el contrato de datos. La persistencia y la
// lógica de consulta/confirmación viven en `trace-store.ts`, de modo que la
// trazabilidad quede desacoplada de los adaptadores de ejecución y de QA Core.
// Garantías aplicadas: NO EVIDENCE = NO CONFIRMED RESULT y FAIL ≠ APP_BUG.

/** Tipos de nodo permitidos en la cadena de trazabilidad. */
export type TraceNodeType =
  | 'REQUIREMENT'
  | 'STORY'
  | 'ACCEPTANCE_CRITERION'
  | 'TEST_CASE'
  | 'AUTOMATION'
  | 'EXECUTION'
  | 'EVIDENCE'
  | 'RESULT'
  | 'INCIDENT';

/** Nodo persistible de la cadena. `metadata` permite datos de confirmación. */
export interface TraceNode {
  node_id: string;
  type: TraceNodeType;
  project_id: string;
  label: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

/** Arista dirigida entre dos nodos del mismo proyecto. */
export interface TraceEdge {
  from: string;
  to: string;
  relation: string;
}

/** Resultado de una consulta de cadena, con brechas explícitas. */
export interface TraceQueryResult {
  nodes: TraceNode[];
  edges: TraceEdge[];
  complete: boolean;
  gaps: string[];
}
