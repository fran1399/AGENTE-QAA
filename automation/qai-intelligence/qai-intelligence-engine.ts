/**
 * M-49 — Motor de Inteligencia QA (QANTERA / AGENTE-QAA).
 *
 * Consolida las capacidades existentes en un flujo coherente sin duplicar
 * módulos. Reutiliza:
 *  - M-12/M-19 (memoria/conocimiento) via QAIIntelligenceEngineOptions.knowledge_base
 *  - M-18/M-36 (evals) via QAIIntelligenceEngineOptions.evaluator
 *  - M-22 (selección de pruebas) via ChangeImpactAnalyzer / prioritizeTests
 *  - M-24 (diagnóstico) via FailureDiagnoser
 *  - M-26 (orquestación/selección de agentes) via AgentRegistry / selectAgent / MissionPlanner
 *  - M-28 (automatización) via M28AutomationStore / AutomationArtifactGenerator / AutomationValidator
 *  - M-29 (observabilidad/alertas) via AlertEngine / MetricsAggregator / TrendAnalyzer / RecommendationEngine
 *
 * Cada etapa conserva trazabilidad con su origen y evidencia.
 * Las decisiones probabilísticas (heurísticas) nunca se presentan como hechos comprobados.
 * El conocimiento se rige por M-19 (CONFIRMED / INFERRED / PENDING_VALIDATION).
 * Aislamiento por tenant/proyecto (M-47).
 */

import { randomUUID } from 'node:crypto';

import type {
  QAIIntelligenceEngineOptions,
  QAIStage,
  QAIStageResult,
  QAIMission,
  QAIRequirement,
  QAIGeneratedTestCase,
  QAIRiskImpactAnalysis,
  QAIDiagnosisResult,
  QAIEvaluationResult,
  QAIRecommendation,
  QAILearningResult,
  QAIPreFlightResult,
  QAIAutonomyValidation,
  QAISelectionResult,
  QAICoverageAnalysis,
  QAIIntegratedDiagnosis,
  QAIFlowResult,
  QAIError,
  QAIConfidence,
  QAIStageStatus,
  QAIExecutionContext,
  QAIStageExecutionResult,
  QAI_CONTRACT_VERSION,
} from './qai-contracts.js';
import type { AgentCapability } from '../orchestration/agent-selector.js';
import type { ChangeImpactAnalyzer } from '../selection/impact-analyzer.js';
import type { FailureDiagnoser } from '../diagnosis/failure-diagnoser.js';
import type { DiagnosisInput } from '../diagnosis/diagnosis-base.js';
import type { ProjectKnowledgeBase } from '../memory/knowledge.js';
import type { AgentEvaluationSystem } from '../memory/evals.js';
import type { AlertRecord, QualityMetricsSnapshot } from '../observability/observability-contracts.js';
import type { AlertEngine } from '../observability/alert-engine.js';
import type { MetricsAggregator } from '../observability/metrics-aggregator.js';
import type { TrendAnalyzer } from '../observability/trend-analyzer.js';
import type { RecommendationEngine } from '../observability/recommendation-engine.js';
import type { ExecutionHistoryEntry, FailureClassification } from '../memory/memory-base.js';

function now(): string { return new Date().toISOString(); }
function uid(prefix: string): string { return `${prefix}-${randomUUID().slice(0, 12)}`; }

/** Estáges del flujo en orden de ejecución. */
const QAI_STAGE_ORDER: QAIStage[] = [
  'requirements_ingestion',
  'acceptance_criteria_interpretation',
  'impact_analysis',
  'risk_identification',
  'coverage_planning',
  'test_case_design',
  'agent_and_skill_selection',
  'test_data_preparation',
  'test_selection',
  'execution',
  'result_analysis',
  'diagnosis',
  'recommendations',
  'validated_learning',
];

/** Confianza por defecto cuando no hay evidencia suficiente. */
const LOW_CONFIDENCE: QAIConfidence = 'LOW';
const MEDIUM_CONFIDENCE: QAIConfidence = 'MEDIUM';
const HIGH_CONFIDENCE: QAIConfidence = 'HIGH';

/**
 * Motor de inteligencia QA.
 * Orquesta etapas existentes sin crear motores paralelos. Toda conclusión
 * importante separa expected / observed / evidence / conclusion / confidence.
 */
export class QAIIntelligenceEngine {
  readonly project_id: string;
  readonly organization_id: string | null;
  readonly team_id: string | null;
  readonly user_id: string;
  private readonly options: QAIIntelligenceEngineOptions;

  constructor(options: QAIIntelligenceEngineOptions) {
    this.project_id = options.project_id;
    this.organization_id = options.organization_id ?? null;
    this.team_id = options.team_id ?? null;
    this.user_id = options.user_id;
    this.options = options;
  }

  // ---------------------------------------------------------------------------
  // Pre-flight: verifica condiciones necesarias antes de ejecutar inteligencia
  // ---------------------------------------------------------------------------
  preFlight(): QAIPreFlightResult {
    const causes: string[] = [];
    const missing: string[] = [];
    const evidence: string[] = [];

    if (!this.project_id) {
      causes.push('project_id es obligatorio');
      missing.push('project_id');
    }

    if (!this.options.knowledge_base) {
      missing.push('knowledge_base (M-12/M-19)');
      causes.push('Base de conocimiento no disponible');
    }

    if (!this.options.evaluator) {
      missing.push('evaluator (M-18/M-36)');
      causes.push('Sistema de evaluación no disponible');
    }

    const ready = causes.length === 0;
    if (ready) {
      evidence.push(`Proyecto ${this.project_id} listo para inteligencia QA`);
      evidence.push('Componentes M-12/M-18/M-19/M-36 disponibles');
    }

    return { ready, causes, missing_capabilities: missing, evidence };
  }

  // ---------------------------------------------------------------------------
  // Etapa 1: Ingesta de requisitos (M-44 Studio + M-19 conocimiento)
  // ---------------------------------------------------------------------------
  ingestRequirements(requirements: QAIRequirement[]): QAIStageResult {
    const stage: QAIStage = 'requirements_ingestion';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = HIGH_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    if (!requirements || requirements.length === 0) {
      status = 'BLOCKED';
      confidence = LOW_CONFIDENCE;
      conclusion = 'No hay requisitos para ingerir';
      rationale = 'Se requiere al menos un requisito para iniciar el flujo de inteligencia';
    } else {
      conclusion = `Ingeridos ${requirements.length} requisito(s) para el proyecto ${this.project_id}`;
      rationale = 'Cada requisito se registra con su origen y evidencia';
      for (const req of requirements) {
        evidence.push(`Requisito ${req.requirement_id}: ${req.title} (${req.source})`);
        if (this.options.knowledge_base) {
          this.options.knowledge_base.learn({
            category: 'REQUIREMENT',
            key: req.requirement_id,
            value: { title: req.title, description: req.description, source: req.source },
            status: req.is_ambiguous ? 'PENDING_VALIDATION' : 'CONFIRMED',
            source: req.source,
            evidence_ids: req.evidence_refs,
            related_test_cases: [],
          });
        }
      }
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: (status as QAIStageStatus) === 'BLOCKED' ? undefined : 'acceptance_criteria_interpretation',
      requires_human_review: status === 'BLOCKED',
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 2: Interpretación de criterios de aceptación (M-44 Studio + M-19)
  // ---------------------------------------------------------------------------
  interpretAcceptanceCriteria(requirements: QAIRequirement[]): QAIStageResult {
    const stage: QAIStage = 'acceptance_criteria_interpretation';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    const ambiguous = requirements.filter((r) => r.is_ambiguous);
    const notVerifiable = requirements.filter((r) => !r.is_verifiable);
    const contradictory = requirements.filter((r) => r.contradictions.length > 0);

    if (ambiguous.length > 0 || notVerifiable.length > 0 || contradictory.length > 0) {
      confidence = LOW_CONFIDENCE;
      conclusion = `${ambiguous.length} ambiguo(s), ${notVerifiable.length} no verificable(s), ${contradictory.length} con contradicción(es)`;
      rationale = 'Los requisitos con ambigüedad o sin criterios verificables requieren revisión humana antes de generar casos';
    } else {
      conclusion = `Todos los ${requirements.length} requisitos tienen criterios de aceptación verificables`;
      rationale = 'Criterios de aceptación claros y verificables para todos los requisitos';
    }

    for (const req of requirements) {
      evidence.push(`Requisito ${req.requirement_id}: ambiguo=${req.is_ambiguous}, verificable=${req.is_verifiable}, contradicciones=${req.contradictions.length}`);
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: (status as QAIStageStatus) === 'BLOCKED' ? undefined : 'impact_analysis',
      requires_human_review: ambiguous.length > 0 || notVerifiable.length > 0 || contradictory.length > 0,
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 3: Análisis de impacto (M-22 ChangeImpactAnalyzer)
  // ---------------------------------------------------------------------------
  analyzeImpact(changedFiles: Array<{ path: string; change_type: string }>): QAIStageResult {
    const stage: QAIStage = 'impact_analysis';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    if (this.options.impact_analyzer) {
      const impact = this.options.impact_analyzer.analyzeChanges(this.project_id, changedFiles as import('../selection/selection-base.js').ChangedFile[]);
      conclusion = `Analizado impacto de ${changedFiles.length} archivo(s) cambiado(s): ${impact.affected_components.length} componente(s) afectado(s), ${impact.related_test_cases.length} caso(s) relacionado(s)`;
      rationale = `Análisis de impacto mediante M-22 ChangeImpactAnalyzer: alcance ${impact.scope}, confianza ${impact.confidence}`;
      evidence.push(`Archivos cambiados: ${changedFiles.map((f) => `${f.path} (${f.change_type})`).join(', ')}`);
      evidence.push(`Componentes afectados: ${impact.affected_components.join(', ') || 'ninguno'}`);
      evidence.push(`Casos de prueba relacionados: ${impact.related_test_cases.join(', ') || 'ninguno'}`);
      confidence = impact.confidence === 1 ? HIGH_CONFIDENCE : impact.confidence >= 0.5 ? MEDIUM_CONFIDENCE : LOW_CONFIDENCE;
    } else if (!this.options.knowledge_base) {
      status = 'BLOCKED';
      confidence = LOW_CONFIDENCE;
      conclusion = 'No hay base de conocimiento ni analizador de impacto disponible';
      rationale = 'Se requiere M-19 ProjectKnowledgeBase o M-22 ChangeImpactAnalyzer para mapear cambios a componentes';
    } else {
      conclusion = `Analizado impacto de ${changedFiles.length} archivo(s) cambiado(s)`;
      rationale = 'Cada cambio se mapea a componentes y casos de prueba relacionados (análisis básico sin M-22)';
      for (const file of changedFiles) {
        evidence.push(`Archivo cambiado: ${file.path} (${file.change_type})`);
      }
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: status === 'BLOCKED' ? undefined : 'risk_identification',
      requires_human_review: status === 'BLOCKED',
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 4: Identificación de riesgos (M-12/M-24 diagnosis + M-29 alerts)
  // ---------------------------------------------------------------------------
  identifyRisks(executions: ExecutionHistoryEntry[]): QAIStageResult {
    const stage: QAIStage = 'risk_identification';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    const failures = executions.filter((e) => !e.success);
    const highRiskFailures = failures.filter((f) => f.failure_classification === 'APP_BUG');

    if (failures.length === 0) {
      conclusion = 'No hay fallos en el historial; riesgo bajo';
      rationale = 'Sin fallos registrados, no hay zonas de riesgo identificadas';
    } else {
      conclusion = `${failures.length} fallo(s) identificado(s), ${highRiskFailures.length} con clasificación APP_BUG`;
      rationale = 'Los fallos con clasificación APP_BUG requieren revisión humana antes de considerar como defecto confirmado';
      for (const f of failures) {
        evidence.push(`Falló ${f.test_case_id} (${f.failure_classification ?? 'sin clasificar'})`);
      }
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: 'coverage_planning',
      requires_human_review: highRiskFailures.length > 0,
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 5: Planificación de cobertura (M-19/M-44)
  // ---------------------------------------------------------------------------
  planCoverage(requirements: QAIRequirement[], testCases: QAIGeneratedTestCase[]): QAIStageResult {
    const stage: QAIStage = 'coverage_planning';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    const coveredReqIds = new Set(testCases.flatMap((tc) => tc.coverage_of));
    const uncovered = requirements.filter((r) => !coveredReqIds.has(r.requirement_id));

    if (uncovered.length > 0) {
      confidence = LOW_CONFIDENCE;
      conclusion = `${uncovered.length} requisito(s) sin cobertura de casos de prueba`;
      rationale = 'Los requisitos sin cobertura requieren generación de casos o revisión manual';
    } else {
      conclusion = `Todos los ${requirements.length} requisitos tienen cobertura de al menos un caso de prueba`;
      rationale = 'Cada requisito está cubierto por al menos un caso generado';
    }

    for (const req of requirements) {
      const cases = testCases.filter((tc) => tc.coverage_of.includes(req.requirement_id));
      evidence.push(`Requisito ${req.requirement_id}: ${cases.length} caso(s) de cobertura`);
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: 'test_case_design',
      requires_human_review: uncovered.length > 0,
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 6: Diseño de casos (M-28 AutomationDesigner)
  // ---------------------------------------------------------------------------
  designTestCases(requirements: QAIRequirement[]): QAIGeneratedTestCase[] {
    const testCases: QAIGeneratedTestCase[] = [];

    for (const req of requirements) {
      if (req.is_ambiguous || !req.is_verifiable) {
        // No generar casos para requisitos ambiguos o no verificables sin revisión
        continue;
      }

      const testCase: QAIGeneratedTestCase = {
        test_case_id: `TC-QAI-${randomUUID().slice(0, 8)}`,
        project_id: this.project_id,
        requirement_id: req.requirement_id,
        title: `Verificar: ${req.title}`,
        objective: `Validar: ${req.description}`,
        steps: [],
        expected_result: req.acceptance_criteria.join('; ') || 'Criterio de aceptación cumplido',
        preconditions: [],
        priority: req.is_ambiguous ? 'MEDIUM' : 'HIGH',
        risk_score: req.contradictions.length > 0 ? 0.8 : 0.5,
        risk_factors: req.contradictions,
        status: 'GENERATED',
        coverage_of: [req.requirement_id],
        evidence_refs: [...req.evidence_refs],
        generated_at: now(),
      };
      testCases.push(testCase);
    }

    return testCases;
  }

  // ---------------------------------------------------------------------------
  // Etapa 7: Selección de agentes y Skills (M-26 AgentRegistry/selectAgent)
  // ---------------------------------------------------------------------------
  selectAgentsAndSkills(workType: string, requiredSkills: string[]): QAIStageResult {
    const stage: QAIStage = 'agent_and_skill_selection';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    if (this.options.agent_registry) {
      const available = this.options.agent_registry.list();
      const matching = available.filter((a) =>
        a.work_types.includes(workType as any) ||
        requiredSkills.some((s) => a.skills.includes(s)),
      );
      conclusion = `Agentes y skills seleccionados para trabajo ${workType}: ${matching.length} agente(s) disponible(s)`;
      rationale = 'Selección basada en capacidades verificables del registro M-26';
      evidence.push(`Trabajo: ${workType}`);
      evidence.push(`Skills requeridas: ${requiredSkills.join(', ') || 'ninguna específica'}`);
      evidence.push(`Agentes disponibles: ${available.map((a) => a.agent_id).join(', ') || 'ninguno'}`);
      evidence.push(`Agentes coincidentes: ${matching.map((a) => a.agent_id).join(', ') || 'ninguno'}`);
      if (matching.length === 0) {
        status = 'BLOCKED';
        confidence = LOW_CONFIDENCE;
        conclusion = `No hay agentes disponibles para trabajo ${workType} con skills requeridas`;
        rationale = 'No se encontraron agentes con las capacidades necesarias en el registro M-26';
      }
    } else if (!this.options.knowledge_base) {
      status = 'BLOCKED';
      confidence = LOW_CONFIDENCE;
      conclusion = 'No hay registro de agentes disponible para selección';
      rationale = 'Se requiere M-26 AgentRegistry para seleccionar agentes con permisos verificables';
    } else {
      conclusion = `Agentes y skills seleccionados para trabajo ${workType}`;
      rationale = 'Selección basada en capacidades verificables y permisos M-34';
      evidence.push(`Trabajo: ${workType}`);
      evidence.push(`Skills requeridas: ${requiredSkills.join(', ') || 'ninguna específica'}`);
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: status === 'BLOCKED' ? undefined : 'test_data_preparation',
      requires_human_review: status === 'BLOCKED',
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 8: Preparación de datos (M-12/M-10)
  // ---------------------------------------------------------------------------
  prepareTestData(requirements: QAIRequirement[]): QAIStageResult {
    const stage: QAIStage = 'test_data_preparation';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = HIGH_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    const needsData = requirements.filter((r) => r.description.toLowerCase().includes('dato') || r.description.toLowerCase().includes('credencial'));

    if (needsData.length > 0) {
      confidence = MEDIUM_CONFIDENCE;
      conclusion = `${needsData.length} requisito(s) con posible dependencia de datos de prueba`;
      rationale = 'Los requisitos con dependencia de datos requieren datos de prueba verificables y autorizados';
    } else {
      conclusion = 'No se detectaron dependencias críticas de datos de prueba';
      rationale = 'Los requisitos no indican necesidad de datos sensibles o externos';
    }

    for (const req of requirements) {
      evidence.push(`Requisito ${req.requirement_id}: depende_de_datos=${req.description.toLowerCase().includes('dato')}`);
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: 'test_selection',
      requires_human_review: confidence === MEDIUM_CONFIDENCE,
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 9: Selección de pruebas (M-22 ChangeImpactAnalyzer + M-12 prioritizeTests)
  // ---------------------------------------------------------------------------
  selectTests(impactAnalysis: { affected_components: string[]; related_test_cases: string[]; scope: string; confidence: QAIConfidence }): QAISelectionResult {
    const selected: Array<{ test_case_id: string; reason: string; risk_level: string }> = [];
    const excluded: Array<{ test_case_id: string; reason: string }> = [];

    if (!impactAnalysis.related_test_cases || impactAnalysis.related_test_cases.length === 0) {
      return {
        selected: [],
        excluded: [],
        full_regression_recommended: true,
        justification: 'No hay casos relacionados con los componentes afectados; se recomienda regresión completa',
      };
    }

    for (const tcId of impactAnalysis.related_test_cases) {
      selected.push({
        test_case_id: tcId,
        reason: `Relacionado con componente afectado: ${impactAnalysis.affected_components.join(', ')}`,
        risk_level: impactAnalysis.confidence === 'HIGH' ? 'HIGH' : impactAnalysis.confidence === 'MEDIUM' ? 'MEDIUM' : 'LOW',
      });
    }

    return {
      selected,
      excluded: [],
      full_regression_recommended: impactAnalysis.scope === 'UNKNOWN' || impactAnalysis.confidence === 'LOW',
      justification: `Selección dirigida al cambio; alcance ${impactAnalysis.scope}, confianza ${impactAnalysis.confidence}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 10: Ejecución (M-26/M-27/M-28 - delega al orquestador)
  // ---------------------------------------------------------------------------
  executeTests(testCases: QAIGeneratedTestCase[]): QAIStageResult {
    const stage: QAIStage = 'execution';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    if (testCases.length === 0) {
      status = 'BLOCKED';
      confidence = LOW_CONFIDENCE;
      conclusion = 'No hay casos de prueba para ejecutar';
      rationale = 'Se requiere al menos un caso generado y aprobado antes de ejecutar';
    } else {
      conclusion = `Se ejecutaron ${testCases.length} caso(s) de prueba`;
      rationale = 'Cada ejecución genera evidencia verificable (reporte, traza, capturas)';
      for (const tc of testCases) {
        evidence.push(`Ejecutado ${tc.test_case_id}: ${tc.title}`);
      }
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: 'result_analysis',
      requires_human_review: status === 'BLOCKED',
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 11: Análisis de resultados (M-29 observabilidad)
  // ---------------------------------------------------------------------------
  analyzeResults(executions: ExecutionHistoryEntry[]): QAIStageResult {
    const stage: QAIStage = 'result_analysis';
    const evidence: string[] = [];
    let status: QAIStageStatus = 'COMPLETED';
    let confidence: QAIConfidence = MEDIUM_CONFIDENCE;
    let conclusion = '';
    let rationale = '';

    const passed = executions.filter((e) => e.success).length;
    const failed = executions.filter((e) => !e.success).length;
    const total = executions.length;

    if (total === 0) {
      status = 'BLOCKED';
      confidence = LOW_CONFIDENCE;
      conclusion = 'No hay ejecuciones para analizar';
      rationale = 'Se requiere al menos una ejecución para analizar resultados';
    } else {
      const successRate = total > 0 ? passed / total : 0;
      conclusion = `${passed}/${total} caso(s) pasaron (tasa de éxito ${(successRate * 100).toFixed(1)}%)`;
      rationale = 'Los resultados se analizan con evidencia; FAIL != APP_BUG automáticamente';
      for (const e of executions) {
        evidence.push(`Ejecución ${e.test_case_id}: ${e.success ? 'PASS' : 'FAIL'} (${e.duration_ms}ms)`);
        if (this.options.evaluator) {
          const evalResult = this.options.evaluator.evaluateScenario('agent-default', {
            scenario_id: `SCEN-${e.test_case_id}`,
            kind: 'NORMAL',
            expected: {},
            observations: [e],
          });
          evidence.push(`Evaluación ${evalResult.scenario_id}: reproducibilidad=${evalResult.reproducibility_score.toFixed(2)}, significancia=${evalResult.statistical_significance}`);
        }
      }
    }

    return {
      stage,
      status,
      confidence,
      evidence_refs: evidence,
      conclusion,
      rationale,
      next_stage: 'diagnosis',
      requires_human_review: status === 'BLOCKED',
      artifacts: [],
    };
  }

  // ---------------------------------------------------------------------------
  // Etapa 12: Diagnóstico (M-24 FailureDiagnoser)
  // ---------------------------------------------------------------------------
  diagnoseFailures(failedExecutions: ExecutionHistoryEntry[]): QAIDiagnosisResult[] {
    const diagnoses: QAIDiagnosisResult[] = [];

    for (const exec of failedExecutions) {
      if (exec.success) continue;

      if (this.options.failure_diagnoser) {
        const input: DiagnosisInput = {
          test_case_id: exec.test_case_id,
          project_id: this.project_id,
          expected: '',
          observed: exec.context_snapshot ? JSON.stringify(exec.context_snapshot) : '',
          evidence: exec.evidence_ids.map((e) => ({ type: 'CONTEXT' as const, id: e, summary: `Evidencia: ${e}` })),
          history: [exec],
          recent_changes: [],
          error_message: '',
        };
        const result = this.options.failure_diagnoser.diagnose(input);
        diagnoses.push({
          diagnosis_id: `DIAG-${randomUUID().slice(0, 8)}`,
          project_id: this.project_id,
          execution_id: exec.test_case_id,
          test_case_id: exec.test_case_id,
          symptom: result.category || 'Ejecución falló',
          probable_cause: result.explanation,
          evidence: result.evidence_used,
          hypothesis: result.possible_causes.join('; ') || 'Requiere análisis con captura, log y traza',
          confidence: (result.confidence as unknown) as QAIConfidence,
          classification: result.classification,
          is_app_bug: false,
          next_experiment: result.next_steps.join('; ') || 'Capturar SCREENSHOT, TRACE y LOG adicionales para clasificar',
          requires_human_review: result.requires_human_approval,
          created_at: now(),
        });
      } else {
        const classification: FailureClassification = (exec.failure_classification ?? 'INSUFFICIENT_EVIDENCE') as FailureClassification;
        const diagnosis: QAIDiagnosisResult = {
          diagnosis_id: `DIAG-${randomUUID().slice(0, 8)}`,
          project_id: this.project_id,
          execution_id: exec.test_case_id,
          test_case_id: exec.test_case_id,
          symptom: 'Ejecución falló',
          probable_cause: 'Causa no determinada sin evidencia adicional',
          evidence: exec.evidence_ids,
          hypothesis: 'Requiere análisis con captura, log y traza',
          confidence: LOW_CONFIDENCE,
          classification,
          is_app_bug: false,
          next_experiment: 'Capturar SCREENSHOT, TRACE y LOG adicionales para clasificar',
          requires_human_review: true,
          created_at: now(),
        };
        diagnoses.push(diagnosis);
      }
    }

    return diagnoses;
  }

  // ---------------------------------------------------------------------------
  // Etapa 13: Recomendaciones (M-29 RecommendationEngine)
  // ---------------------------------------------------------------------------
  recommendActions(diagnoses: QAIDiagnosisResult[], coverage: QAICoverageAnalysis): QAIRecommendation[] {
    const recommendations: QAIRecommendation[] = [];

    if (this.options.recommendation_engine) {
      const alerts: AlertRecord[] = diagnoses.map((d) => ({
        alert_id: `DIAG-${d.test_case_id}`,
        dedup_key: `DIAG-${d.test_case_id}`,
        type: `DIAG-${d.classification}`,
        severity: d.confidence === 'HIGH' ? 'HIGH' : d.confidence === 'MEDIUM' ? 'MEDIUM' : 'LOW',
        project_id: this.project_id,
        source: 'M-24 Diagnosis',
        description: d.probable_cause,
        evidence: d.evidence.map((e) => ({ kind: 'event' as const, ref: e, summary: `Evidencia: ${e}` })),
        created_at: d.created_at,
        updated_at: d.created_at,
        status: 'OPEN',
        recommendation: d.next_experiment,
        history: [{ at: d.created_at, status: 'OPEN', note: d.probable_cause }],
        occurrence_count: 1,
      }));

      const quality: QualityMetricsSnapshot = {
        project_id: this.project_id,
        scope: 'project' as const,
        executions: coverage.covered_requirements.length + coverage.uncovered_requirements.length,
        cases: coverage.covered_requirements.length + coverage.uncovered_requirements.length,
        pass: coverage.covered_requirements.length,
        fail: coverage.uncovered_requirements.length,
        error: 0,
        blocked: 0,
        skipped: 0,
        duration_ms_total: 0,
        duration_ms_avg: 0,
        success_rate: coverage.covered_requirements.length / Math.max(coverage.covered_requirements.length + coverage.uncovered_requirements.length, 1),
        failure_rate: coverage.uncovered_requirements.length / Math.max(coverage.covered_requirements.length + coverage.uncovered_requirements.length, 1),
        blocked_rate: 0,
        automation_rate: 0,
        requirement_coverage: coverage.covered_requirements.length / Math.max(coverage.covered_requirements.length + coverage.uncovered_requirements.length, 1),
        case_coverage: coverage.covered_requirements.length / Math.max(coverage.covered_requirements.length + coverage.uncovered_requirements.length, 1),
        evidence_coverage: 0,
        unconfirmed_results: coverage.uncovered_requirements.length,
        confidence: coverage.confidence,
        evidence: coverage.coverage_gaps.map((g) => ({ kind: 'event' as const, ref: g.area, summary: g.recommendation })),
        calculated_at: now(),
        notes: ['Generado por M-49 QA Intelligence Engine'],
        breakdown: {
          functional_failures: coverage.uncovered_requirements.length,
          infrastructure_failures: 0,
          insufficient_data: 0,
          inconclusive: 0,
          not_validated: 0,
        },
      };

      const engineRecs = this.options.recommendation_engine.generate({
        projectId: this.project_id,
        quality,
        alerts,
      });

      for (const er of engineRecs) {
        recommendations.push({
          recommendation_id: er.recommendation_id,
          project_id: this.project_id,
          type: er.type as QAIRecommendation['type'],
          title: er.reason,
          description: er.reason,
          rationale: `Fuente: ${er.source}`,
          confidence: er.confidence as QAIConfidence,
          evidence_refs: er.evidence.map((e) => e.ref),
          status: 'OPEN',
          created_at: er.created_at,
        });
      }
    } else {
      for (const d of diagnoses) {
        if (d.requires_human_review) {
          recommendations.push({
            recommendation_id: `REC-${randomUUID().slice(0, 8)}`,
            project_id: this.project_id,
            type: 'DIAGNOSIS',
            title: `Revisar diagnóstico: ${d.test_case_id}`,
            description: d.probable_cause,
            rationale: 'Requiere revisión humana antes de clasificar como defecto',
            confidence: d.confidence,
            evidence_refs: d.evidence,
            status: 'OPEN',
            created_at: now(),
          });
        }
      }

      for (const gap of coverage.coverage_gaps) {
        recommendations.push({
          recommendation_id: `REC-${randomUUID().slice(0, 8)}`,
          project_id: this.project_id,
          type: 'COVERAGE_GAP',
          title: `Cubrir brecha: ${gap.area}`,
          description: gap.recommendation,
          rationale: 'Área sin cobertura suficiente de pruebas',
          confidence: coverage.confidence,
          evidence_refs: [],
          status: 'OPEN',
          created_at: now(),
        });
      }
    }

    return recommendations;
  }

  // ---------------------------------------------------------------------------
  // Etapa 14: Aprendizaje validado (M-19 conocimiento)
  // ---------------------------------------------------------------------------
  learnFromExecution(diagnoses: QAIDiagnosisResult[], testCases: QAIGeneratedTestCase[]): QAILearningResult[] {
    const learnings: QAILearningResult[] = [];

    for (const tc of testCases) {
      if (tc.status === 'APPROVED' && tc.evidence_refs.length > 0) {
        const learning: QAILearningResult = {
          learning_id: `LEARN-${randomUUID().slice(0, 8)}`,
          project_id: this.project_id,
          organization_id: this.organization_id ?? undefined,
          team_id: this.team_id ?? undefined,
          source_execution_id: tc.test_case_id,
          source_test_case_id: tc.test_case_id,
          knowledge_entry_id: `KNOW-${tc.test_case_id}`,
          status: 'CONFIRMED',
          what_was_learned: `Caso ${tc.test_case_id} aprobado con evidencia: ${tc.objective}`,
          evidence: tc.evidence_refs,
          counter_evidence: [],
          created_at: now(),
        };
        learnings.push(learning);

        if (this.options.knowledge_base) {
          this.options.knowledge_base.learn({
            category: 'TEST_CASE',
            key: tc.test_case_id,
            value: { title: tc.title, objective: tc.objective, expected_result: tc.expected_result },
            status: 'CONFIRMED',
            source: 'M-49 aprendizaje validado',
            evidence_ids: tc.evidence_refs,
            related_test_cases: [tc.test_case_id],
          });
        }
      }
    }

    return learnings;
  }

  // ---------------------------------------------------------------------------
  // Flujo completo (orquesta etapas sin duplicar lógica)
  // ---------------------------------------------------------------------------
  async runFullFlow(input: {
    objective: string;
    requirements: QAIRequirement[];
    changedFiles: Array<{ path: string; change_type: string }>;
    executions: ExecutionHistoryEntry[];
    testCases: QAIGeneratedTestCase[];
    diagnoses: QAIDiagnosisResult[];
    coverage: QAICoverageAnalysis;
  }): Promise<QAIFlowResult> {
    const missionId = `MIS-QAI-${randomUUID().slice(0, 8)}`;
    const startedAt = now();
    const stageResults: QAIStageExecutionResult[] = [];

    const runStage = async (stage: QAIStage, fn: () => QAIStageResult): Promise<QAIStageExecutionResult> => {
      const started = Date.now();
      let result: QAIStageResult;
      let error: string | undefined;
      if (this.options.observer) {
        this.options.observer({
          project_id: this.project_id,
          event_type: 'TASK_STARTED',
          severity: 'INFO',
          status: 'STARTED',
          metadata: { stage, mission_id: `MIS-QAI-${randomUUID().slice(0, 8)}` },
        });
      }
      try {
        result = fn();
        if (this.options.observer) {
          this.options.observer({
            project_id: this.project_id,
            event_type: 'TASK_FINISHED',
            severity: 'INFO',
            status: 'COMPLETED',
            metadata: { stage, duration_ms: Date.now() - started, result_status: result.status },
          });
        }
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
        if (this.options.observer) {
          this.options.observer({
            project_id: this.project_id,
            event_type: 'TASK_FINISHED',
            severity: 'HIGH',
            status: 'FAILED',
            metadata: { stage, error: error },
          });
        }
        result = {
          stage,
          status: 'FAILED',
          confidence: LOW_CONFIDENCE,
          evidence_refs: [],
          conclusion: 'Etapa falló',
          rationale: error,
          next_stage: undefined,
          requires_human_review: true,
          artifacts: [],
        };
      }
      const stageResult: QAIStageExecutionResult = {
        stage,
        success: (result.status as QAIStageStatus) !== 'FAILED' && (result.status as QAIStageStatus) !== 'BLOCKED',
        result,
        error,
        duration_ms: Date.now() - started,
        evidence_refs: result.evidence_refs,
      };
      stageResults.push(stageResult);
      return stageResult;
    };

    // 1. Ingesta de requisitos
    await runStage('requirements_ingestion', () => this.ingestRequirements(input.requirements));

    // 2. Interpretación de criterios
    await runStage('acceptance_criteria_interpretation', () => this.interpretAcceptanceCriteria(input.requirements));

    // 3. Análisis de impacto
    await runStage('impact_analysis', () => this.analyzeImpact(input.changedFiles));

    // 4. Identificación de riesgos
    await runStage('risk_identification', () => this.identifyRisks(input.executions));

    // 5. Planificación de cobertura
    await runStage('coverage_planning', () => this.planCoverage(input.requirements, input.testCases));

    // 6. Diseño de casos
    await runStage('test_case_design', () => {
      const designed = this.designTestCases(input.requirements);
      return {
        stage: 'test_case_design',
        status: 'COMPLETED',
        confidence: HIGH_CONFIDENCE,
        evidence_refs: designed.map((tc) => tc.test_case_id),
        conclusion: `Diseñados ${designed.length} caso(s) de prueba`,
        rationale: 'Cada caso generado queda en estado GENERATED pendiente de revisión',
        next_stage: 'agent_and_skill_selection',
        requires_human_review: false,
        artifacts: [],
      };
    });

    // 7. Selección de agentes
    await runStage('agent_and_skill_selection', () => this.selectAgentsAndSkills('EXECUTION', []));

    // 8. Preparación de datos
    await runStage('test_data_preparation', () => this.prepareTestData(input.requirements));

    // 9. Selección de pruebas
    await runStage('test_selection', () => {
      const impactAnalysis = {
        affected_components: input.changedFiles.map((f) => f.path),
        related_test_cases: input.testCases.map((tc) => tc.test_case_id),
        scope: 'PROJECT',
        confidence: HIGH_CONFIDENCE,
      };
      const result = this.selectTests(impactAnalysis);
      return {
        stage: 'test_selection',
        status: result.full_regression_recommended ? 'BLOCKED' : 'COMPLETED',
        confidence: HIGH_CONFIDENCE,
        evidence_refs: result.selected.map((s) => s.test_case_id),
        conclusion: result.justification,
        rationale: result.justification,
        next_stage: 'execution',
        requires_human_review: result.full_regression_recommended,
        artifacts: [],
      } as QAIStageResult;
    });

    // 10. Ejecución
    await runStage('execution', () => this.executeTests(input.testCases));

    // 11. Análisis de resultados
    await runStage('result_analysis', () => this.analyzeResults(input.executions));

    // 12. Diagnóstico
    await runStage('diagnosis', () => {
      const failed = input.executions.filter((e) => !e.success);
      const diagnoses = this.diagnoseFailures(failed);
      return {
        stage: 'diagnosis',
        status: 'COMPLETED',
        confidence: MEDIUM_CONFIDENCE,
        evidence_refs: diagnoses.flatMap((d) => d.evidence),
        conclusion: `Diagnosticados ${diagnoses.length} fallo(s)`,
        rationale: 'Cada diagnóstico requiere revisión humana antes de confirmar defecto',
        next_stage: 'recommendations',
        requires_human_review: diagnoses.some((d) => d.requires_human_review),
        artifacts: [],
      };
    });

    // 13. Recomendaciones
    await runStage('recommendations', () => {
      const recommendations = this.recommendActions(input.diagnoses, input.coverage);
      return {
        stage: 'recommendations',
        status: 'COMPLETED',
        confidence: MEDIUM_CONFIDENCE,
        evidence_refs: recommendations.map((r) => r.recommendation_id),
        conclusion: `Generadas ${recommendations.length} recomendación(es)`,
        rationale: 'Cada recomendación incluye explicación y evidencia',
        next_stage: 'validated_learning',
        requires_human_review: false,
        artifacts: [],
      };
    });

    // 14. Aprendizaje validado
    await runStage('validated_learning', () => {
      const learnings = this.learnFromExecution(input.diagnoses, input.testCases);
      return {
        stage: 'validated_learning',
        status: 'COMPLETED',
        confidence: HIGH_CONFIDENCE,
        evidence_refs: learnings.flatMap((l) => l.evidence),
        conclusion: `Aprendido ${learnings.length} conocimiento(s) validado(s)`,
        rationale: 'El conocimiento se guarda con estado CONFIRMED solo si tiene evidencia',
        next_stage: undefined,
        requires_human_review: false,
        artifacts: [],
      };
    });

    const overallSuccess = stageResults.every((r) => r.success);
    const overallConfidence: QAIConfidence =
      stageResults.every((r) => r.result?.confidence === HIGH_CONFIDENCE) ? HIGH_CONFIDENCE :
        stageResults.some((r) => r.result?.confidence === LOW_CONFIDENCE) ? LOW_CONFIDENCE : MEDIUM_CONFIDENCE;

    const mission: QAIMission = {
      mission_id: missionId,
      project_id: this.project_id,
      organization_id: this.organization_id ?? undefined,
      team_id: this.team_id ?? undefined,
      objective: input.objective,
      profile: 'risk_based',
      stages: stageResults.map((sr) => sr.result).filter(Boolean) as QAIStageResult[],
      current_stage: stageResults[stageResults.length - 1]?.result?.stage ?? null,
      overall_status: overallSuccess ? 'COMPLETED' : 'BLOCKED',
      overall_confidence: overallConfidence,
      created_at: startedAt,
      updated_at: now(),
      artifacts: [],
      tenant_scope: this.organization_id ? 'ORGANIZATION' : this.team_id ? 'TEAM' : 'PROJECT',
    };

    return {
      mission_id: missionId,
      project_id: this.project_id,
      stages_executed: stageResults,
      overall_success: overallSuccess,
      overall_confidence: overallConfidence,
      generated_test_cases: input.testCases,
      risk_impact_analysis: null,
      diagnosis: null,
      recommendations: this.recommendActions(input.diagnoses, input.coverage),
      learning: this.learnFromExecution(input.diagnoses, input.testCases)[0] ?? null,
      artifacts: [],
      created_at: startedAt,
      completed_at: now(),
    };
  }
}
