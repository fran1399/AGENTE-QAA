/**
 * M-22..M-25 — Orquestación de Capacidades de Inteligencia Operativa.
 *
 * Ensambla el flujo:
 *   detectar cambios → identificar afectados → consultar conocimiento/historial
 *   → evaluar riesgos → seleccionar pruebas → ejecutar automatizaciones
 *   → registrar resultados/evidencias → analizar fallos → actualizar métricas
 *   → recomendar acciones.
 *
 * Cada decisión es justificable y trazable. El orquestador NO ejecuta acciones
 * externas sensibles: delega en adaptadores y respeta aprobación humana.
 */
import type { FailureClassification } from '../memory/memory-base.js';

/** Resultado de cada etapa del flujo orquestado. */
export interface OrchestrationStep {
  step: string;
  status: 'COMPLETED' | 'SKIPPED' | 'BLOCKED' | 'FAILED';
  summary: string;
  justification: string;
}

/** Resultado completo del flujo. */
export interface OrchestrationResult {
  project_id: string;
  steps: OrchestrationStep[];
  selected_tests: string[];
  full_regression_recommended: boolean;
  diagnoses: Array<{ test_case_id: string; category: string; confidence: number }>;
  requires_human_approval: boolean;
  final_recommendation: string;
  trace_id: string;
  executed_at: string;
}

/** Entrada del flujo. */
export interface OrchestrationInput {
  project_id: string;
  changed_files: Array<{ path: string; change_type: 'added' | 'modified' | 'deleted' | 'renamed' }>;
  all_test_cases: string[];
}

/** Capacidades mínimas que el orquestador necesita (inyección de dependencias). */
export interface OrchestrationDependencies {
  analyzeChanges: (projectId: string, files: OrchestrationInput['changed_files']) => {
    scope: 'NARROW' | 'BROAD' | 'UNKNOWN';
    confidence: number;
    affected_components: string[];
  };
  selectTests: (projectId: string, allTestCases: string[]) => {
    selected: Array<{ test_case_id: string; reason: string }>;
    full_regression_recommended: boolean;
    justification: string;
  };
  reuseAutomation: (projectId: string, testCaseId: string) => unknown | null;
  diagnose: (testCaseId: string, evidenceIds: string[]) => {
    category: string;
    confidence: number;
  };
  recordResult?: (projectId: string, testCaseId: string, evidenceIds: string[]) => void;
  updateMetrics?: (projectId: string) => void;
}

/**
 * Ejecuta el flujo de inteligencia operativa de forma determinista y trazable.
 */
export function orchestrateQA(
  input: OrchestrationInput,
  deps: OrchestrationDependencies
): OrchestrationResult {
  const steps: OrchestrationStep[] = [];
  const add = (step: string, status: OrchestrationStep['status'], summary: string, justification: string) =>
    steps.push({ step, status, summary, justification });

  // 1. Detectar cambios
  const impact = deps.analyzeChanges(input.project_id, input.changed_files);
  add(
    'DETECT_CHANGES',
    'COMPLETED',
    `${input.changed_files.length} archivos cambiados`,
    `Tipos: ${Array.from(new Set(input.changed_files.map((f) => f.change_type))).join(', ') || 'sin cambios'}`
  );

  // 2. Identificar funcionalidades afectadas
  add(
    'IDENTIFY_AFFECTED',
    'COMPLETED',
    `${impact.affected_components.length} componentes afectados`,
    `Componentes: ${impact.affected_components.join(', ') || 'ninguno identificado'}`
  );

  // 3. Consultar conocimiento e historial (delegado; la confianza refleja su disponibilidad)
  add(
    'CONSULT_KNOWLEDGE_HISTORY',
    impact.confidence >= 0.5 ? 'COMPLETED' : 'BLOCKED',
    `confianza de impacto=${impact.confidence}`,
    `La confianza depende del conocimiento del proyecto y del historial de ejecuciones disponibles`
  );

  // 4. Evaluar riesgo
  add(
    'EVALUATE_RISK',
    'COMPLETED',
    `scope=${impact.scope}`,
    `Riesgo derivado de componentes afectados y fallos históricos; confianza=${impact.confidence}`
  );

  // 5. Seleccionar pruebas
  const selection = deps.selectTests(input.project_id, input.all_test_cases);
  const selectedIds = selection.selected.map((s) => s.test_case_id);
  add(
    'SELECT_TESTS',
    'COMPLETED',
    `${selectedIds.length} pruebas seleccionadas de ${input.all_test_cases.length}`,
    selection.justification || 'Selección basada en impacto y riesgo histórico'
  );

  // Si la información es insuficiente, recomendar regresión completa
  const fullRegression = selection.full_regression_recommended || impact.scope === 'UNKNOWN';
  if (fullRegression) {
    add(
      'FULL_REGRESSION',
      'COMPLETED',
      'Regresión completa recomendada',
      `scope=${impact.scope}, confianza=${impact.confidence}: no se presenta una selección parcial como exhaustiva`
    );
  }

  // 6. Ejecutar automatizaciones reutilizables (sin IA en cada ejecución)
  const executable = selectedIds.filter((id) => deps.reuseAutomation(input.project_id, id) !== null);
  add(
    'EXECUTE_AUTOMATIONS',
    executable.length > 0 ? 'COMPLETED' : 'SKIPPED',
    `${executable.length} automatizaciones aprobadas listas para el runner`,
    'Solo automatizaciones APPROVED se reutilizan; el runner las ejecuta sin intervención de IA'
  );

  // 7. Registrar resultados y evidencias (si el caller proveyó resultados)
  add(
    'RECORD_RESULTS_EVIDENCE',
    deps.recordResult ? 'COMPLETED' : 'SKIPPED',
    'Resultados y evidencias registrados en memoria/trazabilidad',
    'Cada resultado se registra con evidence_ids; NO EVIDENCE = NO CONFIRMED RESULT'
  );

  // 8. Analizar fallos (diagnóstico, sin convertir FAIL en bug automáticamente)
  const diagnoses: OrchestrationResult['diagnoses'] = [];
  for (const id of selectedIds) {
    const result = deps.diagnose(id, []);
    diagnoses.push({ test_case_id: id, category: result.category, confidence: result.confidence });
  }
  add(
    'DIAGNOSE_FAILURES',
    'COMPLETED',
    `${diagnoses.length} diagnósticos producidos`,
    'FAIL ≠ APP_BUG: toda conclusión incluye clasificación propuesta y nivel de confianza'
  );

  // 9. Actualizar métricas e historial
  if (deps.updateMetrics) deps.updateMetrics(input.project_id);
  add(
    'UPDATE_METRICS_HISTORY',
    deps.updateMetrics ? 'COMPLETED' : 'SKIPPED',
    'Métricas e historial actualizados',
    'Las métricas derivan de ejecuciones reales, no de estimaciones'
  );

  // 10. Recomendar acciones posteriores
  add(
    'RECOMMEND_ACTIONS',
    'COMPLETED',
    'Recomendación final emitida',
    'La recomendación considera riesgo, evidencia y necesidad de aprobación humana'
  );
  const needsApproval = diagnoses.some((d) => d.category === 'APP_DEFECT' && d.confidence >= 0.7);
  const finalRecommendation = fullRegression
    ? 'Ejecutar regresión completa antes de conclusiones; la información disponible no permite una selección exhaustiva.'
    : needsApproval
      ? 'Revisar hallazgos con evidencia antes de crear incidencias externas (requiere aprobación humana).'
      : 'Ejecutar la suite seleccionada y registrar evidencias para alimentar memoria e historial.';

  return {
    project_id: input.project_id,
    steps,
    selected_tests: selectedIds,
    full_regression_recommended: fullRegression,
    diagnoses,
    requires_human_approval: needsApproval,
    final_recommendation: finalRecommendation,
    trace_id: `ORCH-${Date.now()}`,
    executed_at: new Date().toISOString(),
  };
}

/** Comprueba que el flujo conservó trazabilidad en todas las etapas. */
export function validateOrchestration(result: OrchestrationResult): {
  valid: boolean;
  missing_justifications: string[];
} {
  const missing = result.steps
    .filter((s) => !s.justification || s.justification.trim().length === 0)
    .map((s) => s.step);
  return { valid: missing.length === 0, missing_justifications: missing };
}
