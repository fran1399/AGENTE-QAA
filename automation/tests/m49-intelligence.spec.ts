/**
 * M-49 — Pruebas de Inteligencia QA (QAIIntelligenceEngine).
 *
 * Verifica las 14 etapas del flujo de inteligencia QA, el flujo completo,
 * pre-flight y el manejo de errores. Todas las pruebas usan instancias
 * directas del motor con opciones mínimas; no se requieren servicios externos.
 */

import { test, expect } from '@playwright/test';
import { QAIIntelligenceEngine } from '../qai-intelligence/qai-intelligence-engine.js';
import type {
  QAIIntelligenceEngineOptions,
  QAIRequirement,
  QAIStageResult,
  QAIGeneratedTestCase,
  QAIDiagnosisResult,
  QAICoverageAnalysis,
} from '../qai-intelligence/qai-contracts.js';
import type { ExecutionHistoryEntry, FailureClassification } from '../memory/memory-base.js';

type MockKnowledgeBase = {
  learn: (input: any) => any;
  getConfirmed: (projectId: string) => any[];
  getPendingValidation: (projectId: string) => any[];
  detectConflicts: (projectId: string) => any[];
};

type MockEvaluator = {
  evaluateScenario: (agentId: string, scenario: any) => any;
};

function makeEngine(opts?: Partial<QAIIntelligenceEngineOptions>): QAIIntelligenceEngine {
  return new QAIIntelligenceEngine({
    project_id: 'PROJ-TEST',
    organization_id: 'ORG-TEST',
    user_id: 'USR-TEST',
    ...opts,
  });
}

function makeRequirement(overrides: Partial<QAIRequirement> = {}): QAIRequirement {
  return {
    requirement_id: 'REQ-001',
    project_id: 'PROJ-TEST',
    title: 'Requisito de prueba',
    description: 'Descripción del requisito',
    acceptance_criteria: ['Criterio 1', 'Criterio 2'],
    source: 'user_story',
    is_ambiguous: false,
    is_verifiable: true,
    contradictions: [],
    missing_information: [],
    functional_risks: [],
    discovered_at: new Date().toISOString(),
    evidence_refs: [],
    ...overrides,
  };
}

function makeExecution(success: boolean, testCaseId: string = 'TC-001'): ExecutionHistoryEntry {
  return {
    test_case_id: testCaseId,
    executed_at: new Date().toISOString(),
    success,
    duration_ms: 100,
    failure_classification: success ? undefined : ('INSUFFICIENT_EVIDENCE' as FailureClassification),
    evidence_ids: [],
    context_snapshot: {},
  };
}

function makeTestCase(overrides: Partial<QAIGeneratedTestCase> = {}): QAIGeneratedTestCase {
  return {
    test_case_id: 'TC-001',
    project_id: 'PROJ-TEST',
    requirement_id: 'REQ-001',
    title: 'Caso 1',
    objective: 'Obj 1',
    steps: [],
    expected_result: 'OK',
    preconditions: [],
    priority: 'HIGH',
    risk_score: 0.5,
    risk_factors: [],
    status: 'GENERATED',
    coverage_of: ['REQ-001'],
    evidence_refs: [],
    generated_at: new Date().toISOString(),
    ...overrides,
  };
}

test.describe('M-49 Pre-flight', () => {
  test('1. preFlight lista causas cuando faltan componentes', () => {
    const engine = makeEngine({});
    const result = engine.preFlight();
    expect(result.ready).toBe(false);
    expect(result.causes.length).toBeGreaterThan(0);
    expect(result.missing_capabilities).toContain('knowledge_base (M-12/M-19)');
    expect(result.missing_capabilities).toContain('evaluator (M-18/M-36)');
  });

  test('2. preFlight está ready con knowledge_base y evaluator', () => {
    const engine = makeEngine({
      knowledge_base: {} as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
      evaluator: {} as unknown as QAIIntelligenceEngineOptions['evaluator'],
    });
    const result = engine.preFlight();
    expect(result.ready).toBe(true);
    expect(result.causes.length).toBe(0);
  });
});

test.describe('M-49 Etapa 1: Ingesta de requisitos', () => {
  test('3. ingestRequirements bloquea sin requisitos', () => {
    const engine = makeEngine();
    const result = engine.ingestRequirements([]);
    expect(result.status).toBe('BLOCKED');
    expect(result.confidence).toBe('LOW');
    expect(result.conclusion).toContain('No hay requisitos');
  });

  test('4. ingestRequirements ingresa requisitos con evidencia', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement(), makeRequirement({ requirement_id: 'REQ-002' })];
    const result = engine.ingestRequirements(reqs);
    expect(result.status).toBe('COMPLETED');
    expect(result.confidence).toBe('HIGH');
    expect(result.conclusion).toContain('2 requisito(s)');
    expect(result.evidence_refs.length).toBe(2);
    expect(result.next_stage).toBe('acceptance_criteria_interpretation');
  });

  test('5. requisitos ambiguos se marcan PENDING_VALIDATION', () => {
    const learns: any[] = [];
    const engine = makeEngine({
      knowledge_base: { learn: (input: any) => { learns.push(input); return {}; } } as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
    });
    const reqs = [makeRequirement({ is_ambiguous: true })];
    const result = engine.ingestRequirements(reqs);
    expect(result.status).toBe('COMPLETED');
    expect(learns.length).toBe(1);
    expect(learns[0].status).toBe('PENDING_VALIDATION');
  });
});

test.describe('M-49 Etapa 2: Interpretación de criterios de aceptación', () => {
  test('6. detecta requisitos ambiguos y no verificables', () => {
    const engine = makeEngine();
    const reqs = [
      makeRequirement({ is_ambiguous: true }),
      makeRequirement({ is_verifiable: false, requirement_id: 'REQ-002' }),
      makeRequirement({ contradictions: ['Conflicto A'], requirement_id: 'REQ-003' }),
    ];
    const result = engine.interpretAcceptanceCriteria(reqs);
    expect(result.confidence).toBe('LOW');
    expect(result.conclusion).toContain('1 ambiguo(s)');
    expect(result.conclusion).toContain('1 no verificable(s)');
    expect(result.conclusion).toContain('1 con contradicción(es)');
    expect(result.requires_human_review).toBe(true);
  });

  test('7. todos verificables sin ambigüedad', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement(), makeRequirement({ requirement_id: 'REQ-002' })];
    const result = engine.interpretAcceptanceCriteria(reqs);
    expect(result.confidence).toBe('MEDIUM');
    expect(result.requires_human_review).toBe(false);
    expect(result.conclusion).toContain('Todos los 2 requisitos');
  });
});

test.describe('M-49 Etapa 3: Análisis de impacto', () => {
  test('8. bloquea sin knowledge_base', () => {
    const engine = makeEngine();
    const result = engine.analyzeImpact([{ path: 'src/a.ts', change_type: 'modified' }]);
    expect(result.status).toBe('BLOCKED');
    expect(result.confidence).toBe('LOW');
  });

  test('9. analiza archivos con knowledge_base', () => {
    const engine = makeEngine({
      knowledge_base: {} as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
    });
    const files = [
      { path: 'src/a.ts', change_type: 'modified' },
      { path: 'src/b.ts', change_type: 'added' },
    ];
    const result = engine.analyzeImpact(files);
    expect(result.status).toBe('COMPLETED');
    expect(result.conclusion).toContain('2 archivo(s)');
    expect(result.evidence_refs.length).toBe(2);
  });
});

test.describe('M-49 Etapa 4: Identificación de riesgos', () => {
  test('10. sin fallos reporta riesgo bajo', () => {
    const engine = makeEngine();
    const result = engine.identifyRisks([]);
    expect(result.confidence).toBe('MEDIUM');
    expect(result.conclusion).toContain('No hay fallos');
    expect(result.requires_human_review).toBe(false);
  });

  test('11. fallos con APP_BUG requieren revisión humana', () => {
    const engine = makeEngine();
    const executions = [
      makeExecution(false, 'TC-001'),
      makeExecution(false, 'TC-002'),
    ];
    (executions[0] as any).failure_classification = 'APP_BUG';
    const result = engine.identifyRisks(executions);
    expect(result.conclusion).toContain('2 fallo(s)');
    expect(result.conclusion).toContain('1 con clasificación APP_BUG');
    expect(result.requires_human_review).toBe(true);
  });
});

test.describe('M-49 Etapa 5: Planificación de cobertura', () => {
  test('12. detecta requisitos sin cobertura', () => {
    const engine = makeEngine();
    const reqs = [
      makeRequirement(),
      makeRequirement({ requirement_id: 'REQ-002' }),
    ];
    const testCases: QAIGeneratedTestCase[] = [
      makeTestCase({ requirement_id: 'REQ-001', coverage_of: ['REQ-001'] }),
    ];
    const coverage: QAICoverageAnalysis = {
      project_id: 'PROJ-TEST',
      covered_requirements: ['REQ-001'],
      uncovered_requirements: ['REQ-002'],
      covered_scenarios: [],
      uncovered_scenarios: [],
      coverage_gaps: [],
      confidence: 'LOW',
    };
    const result = engine.planCoverage(reqs, testCases);
    expect(result.confidence).toBe('LOW');
    expect(result.conclusion).toContain('1 requisito(s) sin cobertura');
    expect(result.requires_human_review).toBe(true);
  });

  test('13. todos los requisitos cubiertos', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement()];
    const testCases: QAIGeneratedTestCase[] = [
      makeTestCase({ requirement_id: 'REQ-001', coverage_of: ['REQ-001'] }),
    ];
    const coverage: QAICoverageAnalysis = {
      project_id: 'PROJ-TEST',
      covered_requirements: ['REQ-001'],
      uncovered_requirements: [],
      covered_scenarios: [],
      uncovered_scenarios: [],
      coverage_gaps: [],
      confidence: 'HIGH',
    };
    const result = engine.planCoverage(reqs, testCases);
    expect(result.confidence).toBe('MEDIUM');
    expect(result.conclusion).toContain('Todos los 1 requisitos');
    expect(result.requires_human_review).toBe(false);
  });
});

test.describe('M-49 Etapa 6: Diseño de casos', () => {
  test('14. no genera casos para requisitos ambiguos o no verificables', () => {
    const engine = makeEngine();
    const reqs = [
      makeRequirement({ is_ambiguous: true }),
      makeRequirement({ is_verifiable: false, requirement_id: 'REQ-002' }),
      makeRequirement({ requirement_id: 'REQ-003' }),
    ];
    const cases = engine.designTestCases(reqs);
    expect(cases.length).toBe(1);
    expect(cases[0].requirement_id).toBe('REQ-003');
    expect(cases[0].status).toBe('GENERATED');
  });

  test('15. genera casos con pasos vacíos y criterio por defecto', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement({ acceptance_criteria: [] })];
    const cases = engine.designTestCases(reqs);
    expect(cases.length).toBe(1);
    expect(cases[0].expected_result).toBe('Criterio de aceptación cumplido');
    expect(cases[0].steps).toEqual([]);
  });
});

test.describe('M-49 Etapa 7: Selección de agentes', () => {
  test('16. bloquea sin knowledge_base', () => {
    const engine = makeEngine();
    const result = engine.selectAgentsAndSkills('EXECUTION', []);
    expect(result.status).toBe('BLOCKED');
    expect(result.confidence).toBe('LOW');
  });

  test('17. completa con knowledge_base', () => {
    const engine = makeEngine({
      knowledge_base: {} as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
    });
    const result = engine.selectAgentsAndSkills('EXECUTION', ['playwright']);
    expect(result.status).toBe('COMPLETED');
    expect(result.conclusion).toContain('Agentes y skills seleccionados');
  });
});

test.describe('M-49 Etapa 8: Preparación de datos', () => {
  test('18. detecta dependencia de datos', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement({ description: 'necesita credencial de acceso' })];
    const result = engine.prepareTestData(reqs);
    expect(result.confidence).toBe('MEDIUM');
    expect(result.conclusion).toContain('1 requisito(s) con posible dependencia');
    expect(result.requires_human_review).toBe(true);
  });

  test('19. no detecta dependencia de datos', () => {
    const engine = makeEngine();
    const reqs = [makeRequirement({ description: 'simple requisito' })];
    const result = engine.prepareTestData(reqs);
    expect(result.confidence).toBe('HIGH');
    expect(result.requires_human_review).toBe(false);
  });
});

test.describe('M-49 Etapa 9: Selección de pruebas', () => {
  test('20. recomienda regresión completa sin casos relacionados', () => {
    const engine = makeEngine();
    const result = engine.selectTests({
      affected_components: ['src/a.ts'],
      related_test_cases: [],
      scope: 'UNKNOWN',
      confidence: 'LOW',
    });
    expect(result.full_regression_recommended).toBe(true);
    expect(result.selected.length).toBe(0);
  });

  test('21. selecciona casos relacionados', () => {
    const engine = makeEngine();
    const result = engine.selectTests({
      affected_components: ['src/a.ts'],
      related_test_cases: ['TC-001', 'TC-002'],
      scope: 'PROJECT',
      confidence: 'HIGH',
    });
    expect(result.full_regression_recommended).toBe(false);
    expect(result.selected.length).toBe(2);
    expect(result.selected[0].risk_level).toBe('HIGH');
  });
});

test.describe('M-49 Etapa 10: Ejecución', () => {
  test('22. bloquea sin casos', () => {
    const engine = makeEngine();
    const result = engine.executeTests([]);
    expect(result.status).toBe('BLOCKED');
    expect(result.confidence).toBe('LOW');
  });

  test('23. ejecuta casos', () => {
    const engine = makeEngine();
    const cases: QAIGeneratedTestCase[] = [
      makeTestCase(),
    ];
    const result = engine.executeTests(cases);
    expect(result.status).toBe('COMPLETED');
    expect(result.conclusion).toContain('1 caso(s)');
  });
});

test.describe('M-49 Etapa 11: Análisis de resultados', () => {
  test('24. bloquea sin ejecuciones', () => {
    const engine = makeEngine();
    const result = engine.analyzeResults([]);
    expect(result.status).toBe('BLOCKED');
    expect(result.confidence).toBe('LOW');
  });

  test('25. analiza tasa de éxito', () => {
    const engine = makeEngine();
    const executions = [
      makeExecution(true, 'TC-001'),
      makeExecution(true, 'TC-002'),
      makeExecution(false, 'TC-003'),
    ];
    const result = engine.analyzeResults(executions);
    expect(result.conclusion).toContain('2/3 caso(s) pasaron');
    expect(result.conclusion).toContain('66.7%');
    expect(result.evidence_refs.length).toBe(3);
  });
});

test.describe('M-49 Etapa 12: Diagnóstico', () => {
  test('26. diagnostica fallos con clasificación', () => {
    const engine = makeEngine();
    const failed = [makeExecution(false, 'TC-001')];
    (failed[0] as any).failure_classification = 'APP_BUG';
    const diagnoses = engine.diagnoseFailures(failed);
    expect(diagnoses.length).toBe(1);
    expect(diagnoses[0].classification).toBe('APP_BUG');
    expect(diagnoses[0].is_app_bug).toBe(false);
    expect(diagnoses[0].requires_human_review).toBe(true);
    expect(diagnoses[0].confidence).toBe('LOW');
  });

  test('27. ignora ejecuciones exitosas', () => {
    const engine = makeEngine();
    const diagnoses = engine.diagnoseFailures([makeExecution(true, 'TC-001')]);
    expect(diagnoses.length).toBe(0);
  });
});

test.describe('M-49 Etapa 13: Recomendaciones', () => {
  test('28. genera recomendaciones para diagnósticos con revisión', () => {
    const engine = makeEngine();
    const diagnoses: QAIDiagnosisResult[] = [
      {
        diagnosis_id: 'DIAG-001',
        project_id: 'PROJ-TEST',
        execution_id: 'TC-001',
        test_case_id: 'TC-001',
        symptom: 'Falló',
        probable_cause: 'Causa',
        evidence: [],
        hypothesis: 'Hipótesis',
        confidence: 'LOW',
        classification: 'INSUFFICIENT_EVIDENCE' as FailureClassification,
        is_app_bug: false,
        next_experiment: 'Recolectar evidencia',
        requires_human_review: true,
        created_at: new Date().toISOString(),
      },
    ];
    const coverage: QAICoverageAnalysis = {
      project_id: 'PROJ-TEST',
      covered_requirements: [],
      uncovered_requirements: [],
      covered_scenarios: [],
      uncovered_scenarios: [],
      coverage_gaps: [{ area: 'API', missing: ['REQ-001'], recommendation: 'Agregar casos' }],
      confidence: 'LOW',
    };
    const recs = engine.recommendActions(diagnoses, coverage);
    expect(recs.length).toBe(2);
    expect(recs[0].type).toBe('DIAGNOSIS');
    expect(recs[1].type).toBe('COVERAGE_GAP');
  });

  test('29. sin diagnósticos ni brechas no genera recomendaciones', () => {
    const engine = makeEngine();
    const recs = engine.recommendActions([], {
      project_id: 'PROJ-TEST',
      covered_requirements: [],
      uncovered_requirements: [],
      covered_scenarios: [],
      uncovered_scenarios: [],
      coverage_gaps: [],
      confidence: 'HIGH',
    });
    expect(recs.length).toBe(0);
  });
});

test.describe('M-49 Etapa 14: Aprendizaje validado', () => {
  test('30. aprende solo de casos aprobados con evidencia', () => {
    const learns: any[] = [];
    const engine = makeEngine({
      knowledge_base: { learn: (input: any) => { learns.push(input); return {}; } } as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
    });
    const cases: QAIGeneratedTestCase[] = [
      makeTestCase({ status: 'APPROVED', evidence_refs: ['EVID-001'] }),
      makeTestCase({ test_case_id: 'TC-002', status: 'GENERATED', evidence_refs: [] }),
    ];
    const learnings = engine.learnFromExecution([], cases);
    expect(learnings.length).toBe(1);
    expect(learnings[0].status).toBe('CONFIRMED');
    expect(learns.length).toBe(1);
    expect(learns[0].category).toBe('TEST_CASE');
  });

  test('31. no aprende de casos sin evidencia', () => {
    const engine = makeEngine();
    const cases: QAIGeneratedTestCase[] = [
      makeTestCase({ status: 'APPROVED', evidence_refs: [] }),
    ];
    const learnings = engine.learnFromExecution([], cases);
    expect(learnings.length).toBe(0);
  });
});

test.describe('M-49 Flujo completo (runFullFlow)', () => {
  test('32. ejecuta todas las 14 etapas', async () => {
    const engine = makeEngine({
      knowledge_base: {} as unknown as QAIIntelligenceEngineOptions['knowledge_base'],
      evaluator: {} as unknown as QAIIntelligenceEngineOptions['evaluator'],
    });
    const reqs = [makeRequirement()];
    const cases: QAIGeneratedTestCase[] = [
      makeTestCase(),
    ];
    const result = await engine.runFullFlow({
      objective: 'Validar requisito',
      requirements: reqs,
      changedFiles: [{ path: 'src/a.ts', change_type: 'modified' }],
      executions: [],
      testCases: cases,
      diagnoses: [],
      coverage: {
        project_id: 'PROJ-TEST',
        covered_requirements: ['REQ-001'],
        uncovered_requirements: [],
        covered_scenarios: [],
        uncovered_scenarios: [],
        coverage_gaps: [],
        confidence: 'HIGH',
      },
    });

    expect(result.mission_id).toBeDefined();
    expect(result.project_id).toBe('PROJ-TEST');
    expect(result.stages_executed.length).toBe(14);
    expect(result.generated_test_cases).toBe(cases);
    expect(result.risk_impact_analysis).toBeNull();
    expect(result.diagnosis).toBeNull();
    expect(result.artifacts).toEqual([]);
    expect(result.created_at).toBeDefined();
    expect(result.completed_at).toBeDefined();
  });

  test('33. flujo completo detecta etapas bloqueadas', async () => {
    const engine = makeEngine();
    const result = await engine.runFullFlow({
      objective: 'Test',
      requirements: [],
      changedFiles: [],
      executions: [],
      testCases: [],
      diagnoses: [],
      coverage: {
        project_id: 'PROJ-TEST',
        covered_requirements: [],
        uncovered_requirements: [],
        covered_scenarios: [],
        uncovered_scenarios: [],
        coverage_gaps: [],
        confidence: 'LOW',
      },
    });

    // Primera etapa (requirements_ingestion) debe estar BLOCKED
    const firstStage = result.stages_executed[0];
    expect(firstStage.success).toBe(false);
    expect(firstStage.result!.status).toBe('BLOCKED');
    expect(result.overall_success).toBe(false);
  });
});
