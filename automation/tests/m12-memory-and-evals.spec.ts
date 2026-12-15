// M-12 / M-18 / M-19 — Memoria persistente, EVALS y base de conocimiento.
//
// Verifica los módulos implementados en automation/memory/ con observaciones
// controladas locales (sin servicios externos ni credenciales). La persistencia
// de prueba vive bajo <TEMP>/opencode/ y se elimina en afterEach.
//
// Regla aplicada en todo el archivo: NO EVIDENCE = NO CONFIRMED RESULT.
// Un FAIL no se clasifica automáticamente como APP_BUG.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PersistentMemoryStore } from '../memory/store.js';
import type { MemoryRecord } from '../memory/store.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { AgentEvaluationSystem, compareEvaluations } from '../memory/evals.js';
import type { EvalScenario } from '../memory/evals.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { analyzeFlakiness } from '../memory/flakiness.js';
import { prioritizeTests } from '../memory/prioritization.js';
import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';

const PROJECT_A = 'PROJ-M12-A';
const PROJECT_B = 'PROJ-M12-B';

/** Base temporal requerida por el entorno: C:\Users\Frann\AppData\Local\Temp\opencode */
function tempBase(): string {
  const candidate = process.env.TEMP ?? process.env.TMP;
  return candidate && existsSync(candidate) ? candidate : tmpdir();
}

let testRoot: string;

test.beforeEach(() => {
  testRoot = join(tempBase(), 'opencode', `m12-memory-evals-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

interface ObservationOptions {
  evidence_ids?: string[];
  classification?: FailureClassification;
  offsetMs?: number;
  projectId?: string;
}

/** Observación controlada derivada de datos locales, nunca de azar. */
function observation(
  testCaseId: string,
  success: boolean,
  options: ObservationOptions = {}
): ExecutionHistoryEntry {
  return {
    test_case_id: testCaseId,
    executed_at: new Date(Date.now() + (options.offsetMs ?? 0)).toISOString(),
    success,
    duration_ms: 100,
    failure_classification: options.classification,
    evidence_ids: options.evidence_ids ?? [],
    context_snapshot: { project_id: options.projectId ?? PROJECT_A },
  };
}

function scenario(
  scenarioId: string,
  observations: ExecutionHistoryEntry[]
): EvalScenario {
  return {
    scenario_id: scenarioId,
    kind: 'NORMAL',
    expected: { success_threshold: 1 },
    observations,
  };
}

test.describe('M-12 / M-18 / M-19 — memoria, EVALS y conocimiento', () => {
  // ---------------------------------------------------------------- M-12
  test('1. persistencia real en disco entre dos instancias del store', () => {
    const store1 = new PersistentMemoryStore(testRoot);
    const saved = store1.record({
      project_id: PROJECT_A,
      session_id: 'SESSION-PERSIST',
      type: 'RESULT',
      content: { test_case_id: 'TC-PERSIST', result: 'PASS' },
      evidence_ids: ['EV-PERSIST-1'],
      source: 'controlled-observation',
      tags: ['m12', 'persistence'],
    });

    // Evidencia física de persistencia: archivo JSON por proyecto.
    const filePath = join(testRoot, PROJECT_A, 'memory.json');
    expect(existsSync(filePath)).toBe(true);
    const onDisk = JSON.parse(readFileSync(filePath, 'utf8')) as MemoryRecord[];
    expect(onDisk).toHaveLength(1);
    expect(onDisk[0].id).toBe(saved.id);
    expect(onDisk[0].content).toEqual(saved.content);

    // Una instancia nueva (simula otro proceso) lee exactamente el mismo dato.
    const store2 = new PersistentMemoryStore(testRoot);
    const recalled = store2.recall(PROJECT_A);
    expect(recalled).toHaveLength(1);
    expect(recalled[0].id).toBe(saved.id);
    expect(recalled[0].evidence_ids).toEqual(['EV-PERSIST-1']);
    expect(recalled[0].content.test_case_id).toBe('TC-PERSIST');
    expect(recalled[0].created_at).toBe(saved.created_at);
  });

  test('2. aislamiento entre proyectos (listProjects y recall)', () => {
    const store = new PersistentMemoryStore(testRoot);
    store.record({
      project_id: PROJECT_A,
      session_id: 'S-A',
      type: 'CONTEXT',
      content: { marker: 'SOLO-A' },
      evidence_ids: [],
      source: 'controlled-observation',
      tags: ['m12'],
    });
    store.record({
      project_id: PROJECT_B,
      session_id: 'S-B',
      type: 'CONTEXT',
      content: { marker: 'SOLO-B' },
      evidence_ids: [],
      source: 'controlled-observation',
      tags: ['m12'],
    });

    expect(store.listProjects().sort()).toEqual([PROJECT_A, PROJECT_B]);

    const fromA = store.recall(PROJECT_A);
    const fromB = store.recall(PROJECT_B);
    expect(fromA).toHaveLength(1);
    expect(fromB).toHaveLength(1);
    expect(fromA[0].content.marker).toBe('SOLO-A');
    expect(fromB[0].content.marker).toBe('SOLO-B');
    expect(fromA.some((r) => r.content.marker === 'SOLO-B')).toBe(false);
    expect(fromB.some((r) => r.content.marker === 'SOLO-A')).toBe(false);
    expect(store.count(PROJECT_A)).toBe(1);
    expect(store.count(PROJECT_B)).toBe(1);

    // Sistema de archivos: directorios separados por proyecto.
    expect(existsSync(join(testRoot, PROJECT_A, 'memory.json'))).toBe(true);
    expect(existsSync(join(testRoot, PROJECT_B, 'memory.json'))).toBe(true);
  });

  test('3. recordError conserva la clasificación (FAIL ≠ APP_BUG)', () => {
    const store = new PersistentMemoryStore(testRoot);
    const recorded = store.recordError(
      PROJECT_A,
      'SESSION-ERR',
      'TC-ERR-DATA',
      FailureClassification.TEST_DATA,
      ['EV-ERR-1'],
      'test-executor'
    );

    expect(recorded.type).toBe('ERROR');
    expect(recorded.content.classification).toBe(FailureClassification.TEST_DATA);
    expect(recorded.content.classification).not.toBe(FailureClassification.APP_BUG);
    expect(recorded.tags).toEqual(expect.arrayContaining(['failure', 'test_data']));

    const errors = store.recall(PROJECT_A, { type: 'ERROR' });
    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe(recorded.id);
    expect(errors[0].content.test_case_id).toBe('TC-ERR-DATA');
    expect(errors[0].content.classification).toBe(FailureClassification.TEST_DATA);
    expect(errors[0].evidence_ids).toEqual(['EV-ERR-1']);

    // Recuperación tras reinicio del store.
    expect(new PersistentMemoryStore(testRoot).recall(PROJECT_A, { type: 'ERROR' })).toHaveLength(1);
  });

  test('4. update() modifica sin duplicar; count() se mantiene', () => {
    const store = new PersistentMemoryStore(testRoot);
    const original = store.record({
      project_id: PROJECT_A,
      session_id: 'S-UPD',
      type: 'DECISION',
      content: { status: 'DRAFT' },
      evidence_ids: ['EV-UPD'],
      source: 'controlled-observation',
      tags: ['m12'],
    });
    expect(store.count(PROJECT_A)).toBe(1);

    const updated = store.update(PROJECT_A, original.id, {
      content: { status: 'CONFIRMED' },
    });
    expect(updated).not.toBeNull();
    expect(updated?.id).toBe(original.id);
    expect(updated?.content.status).toBe('CONFIRMED');
    expect(store.count(PROJECT_A)).toBe(1);

    const records = store.recall(PROJECT_A);
    expect(records).toHaveLength(1);
    expect(records[0].content.status).toBe('CONFIRMED');

    // Actualizar un id inexistente no crea registros.
    expect(store.update(PROJECT_A, 'MEM-INEXISTENTE', { content: {} })).toBeNull();
    expect(store.count(PROJECT_A)).toBe(1);
  });

  test('5. historial: success rate y fallos recurrentes con 3 observaciones', () => {
    const history = new ProjectExecutionHistory();
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation('checkout/submit-fails', false, {
          classification: FailureClassification.APP_BUG,
          evidence_ids: [`EV-FAIL-${i}`],
          offsetMs: i,
        })
      );
    }
    history.recordExecution(
      observation('checkout/submit-fails', true, { evidence_ids: ['EV-OK'], offsetMs: 3 })
    );

    expect(history.getHistoryByProject(PROJECT_A)).toHaveLength(4);
    expect(history.getSuccessRate('checkout/submit-fails')).toBeCloseTo(0.25, 3);
    expect(history.getFailedExecutions('checkout/submit-fails')).toHaveLength(3);
    expect(history.getSuccessfulExecutions('checkout/submit-fails')).toHaveLength(1);

    const recurrent = history.identifyRecurrentFailures(3);
    expect(recurrent).toHaveLength(1);
    expect(recurrent[0].test_case_id).toBe('checkout/submit-fails');
    expect(recurrent[0].classification).toBe(FailureClassification.APP_BUG);
    expect(recurrent[0].times_observed).toBe(3);
    expect(recurrent[0].success_rate).toBeCloseTo(0.25, 3);
    expect(typeof recurrent[0].last_observed).toBe('string');
  });

  // ---------------------------------------------------------------- M-18
  test('6. evaluateScenario: 5 observaciones correctas → precision=1 y MEDIUM; 10 → HIGH', () => {
    const evals = new AgentEvaluationSystem();
    const good = Array.from({ length: 5 }, (_, i) =>
      observation('scenario/ok', true, { evidence_ids: [`EV-${i}`], offsetMs: i })
    );

    const medium = evals.evaluateScenario('agent-precision', scenario('SCN-5', good));
    expect(medium.metrics.observations).toBe(5);
    expect(medium.metrics.precision).toBe(1);
    expect(medium.metrics.evidence_sufficiency).toBe(1);
    expect(medium.metrics.instruction_compliance).toBe(1);
    expect(medium.confidence).toBe('MEDIUM');
    expect(medium.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'STRENGTH' })])
    );

    const high = evals.evaluateScenario(
      'agent-precision',
      scenario(
        'SCN-10',
        Array.from({ length: 10 }, (_, i) =>
          observation('scenario/ok', true, { evidence_ids: [`EV10-${i}`], offsetMs: i })
        )
      )
    );
    expect(high.metrics.observations).toBe(10);
    expect(high.metrics.precision).toBe(1);
    expect(high.confidence).toBe('HIGH');
    expect(evals.getReports().map((r) => r.scenario_id)).toEqual(['SCN-5', 'SCN-10']);
  });

  test('7. evaluateScenario sin evidencia → MISSING_INFO y evidence_sufficiency=0', () => {
    const evals = new AgentEvaluationSystem();
    const withoutEvidence = Array.from({ length: 5 }, (_, i) =>
      observation('scenario/no-evidence', true, { evidence_ids: [], offsetMs: i })
    );

    const report = evals.evaluateScenario(
      'agent-no-evidence',
      scenario('SCN-NO-EVIDENCE', withoutEvidence)
    );

    expect(report.metrics.precision).toBe(1);
    expect(report.metrics.evidence_sufficiency).toBe(0);
    expect(report.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'MISSING_INFO',
          detail: expect.stringContaining('NO EVIDENCE = NO CONFIRMED RESULT'),
        }),
      ])
    );
    expect(report.confidence).toBe('MEDIUM');
  });

  test('8. compareEvaluations detecta regresión (baseline mejor, candidate peor)', () => {
    const evals = new AgentEvaluationSystem();

    const baseline = evals.evaluateScenario(
      'agent-regression',
      scenario(
        'SCN-BASELINE',
        Array.from({ length: 5 }, (_, i) =>
          observation('regression/tc', true, { evidence_ids: [`EV-B-${i}`], offsetMs: i })
        )
      )
    );

    const candidate = evals.evaluateScenario(
      'agent-regression',
      scenario(
        'SCN-CANDIDATE',
        [
          ...Array.from({ length: 2 }, (_, i) =>
            observation('regression/tc', true, { evidence_ids: [], offsetMs: i })
          ),
          ...Array.from({ length: 3 }, (_, i) =>
            observation('regression/tc', false, {
              classification: FailureClassification.TEST_DATA,
              evidence_ids: [],
              offsetMs: i + 2,
            })
          ),
        ]
      )
    );

    expect(baseline.metrics.precision).toBe(1);
    expect(baseline.metrics.evidence_sufficiency).toBe(1);
    expect(candidate.metrics.precision).toBeCloseTo(0.4, 3);
    expect(candidate.metrics.evidence_sufficiency).toBe(0);

    const comparison = compareEvaluations(baseline, candidate);
    expect(comparison.improved).toBe(false);
    expect(comparison.regressions.length).toBeGreaterThanOrEqual(2);
    expect(comparison.regressions.some((r) => r.startsWith('Precisión:'))).toBe(true);
    expect(comparison.regressions.some((r) => r.startsWith('Evidencia:'))).toBe(true);
  });

  test('9. evaluateAgentAfterExecution acumula métricas y recurrent_failures', () => {
    const evals = new AgentEvaluationSystem();
    const agentId = 'agent-accum';

    const first = evals.evaluateAgentAfterExecution(agentId, 'flow/step', true, undefined);
    expect(first.evaluation_count).toBe(1);

    let metrics = first;
    for (let i = 0; i < 3; i++) {
      metrics = evals.evaluateAgentAfterExecution(
        agentId,
        'flow/step',
        false,
        FailureClassification.TEST_INFRASTRUCTURE
      );
    }

    expect(metrics.agent_id).toBe(agentId);
    expect(metrics.evaluation_count).toBe(4);
    expect(metrics.recurrent_failures).toHaveLength(1);
    expect(metrics.recurrent_failures[0]).toMatchObject({
      test_case_id: 'flow/step',
      classification: FailureClassification.TEST_INFRASTRUCTURE,
      times_observed: 3,
    });
    expect(metrics.reliability_score).toBeCloseTo(0.7, 3);
    expect(metrics.flakiness_rate).toBeCloseTo(0.75, 3);
    expect(metrics.recommendations.map((r) => r.type)).toEqual(
      expect.arrayContaining(['MONITOR', 'REFACTORY'])
    );
    expect(evals.getAgentMetrics(agentId)?.evaluation_count).toBe(4);
  });

  // ---------------------------------------------------------------- M-19
  test('10. learn()+recall() recupera CONFIRMED; misma key no duplica', () => {
    const store = new PersistentMemoryStore(testRoot);
    const knowledge = new ProjectKnowledgeBase(store);

    knowledge.learn(PROJECT_A, {
      category: 'SCREEN',
      key: 'login-screen',
      value: { title: 'Login v1' },
      status: 'CONFIRMED',
      source: 'controlled-observation',
      evidence_ids: ['EV-KNOW-1'],
    });

    const first = knowledge.recall(PROJECT_A, ['SCREEN']);
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0].status).toBe('CONFIRMED');
    expect(first.entries[0].key).toBe('login-screen');
    expect(first.entries[0].value.title).toBe('Login v1');
    expect(first.missing_information).toContain('STRUCTURE');

    expect(knowledge.getConfirmed(PROJECT_A)).toHaveLength(1);

    // Misma categoría + key con otro valor: actualiza, no inserta.
    knowledge.learn(PROJECT_A, {
      category: 'SCREEN',
      key: 'login-screen',
      value: { title: 'Login v2' },
      status: 'CONFIRMED',
      source: 'controlled-observation-2',
      evidence_ids: ['EV-KNOW-2'],
    });

    const after = knowledge.recall(PROJECT_A, ['SCREEN']);
    expect(after.entries).toHaveLength(1);
    expect(after.entries[0].id).toBe(first.entries[0].id);
    expect(after.entries[0].value.title).toBe('Login v2');
    expect(after.entries[0].evidence_ids).toEqual(['EV-KNOW-2']);
    expect(store.count(PROJECT_A)).toBe(1);
    expect(knowledge.detectConflicts(PROJECT_A)).toEqual([]);
  });

  test('11. getPendingValidation devuelve sólo entradas PENDING_VALIDATION', () => {
    const store = new PersistentMemoryStore(testRoot);
    const knowledge = new ProjectKnowledgeBase(store);

    knowledge.learn(PROJECT_A, {
      category: 'ROUTE',
      key: 'route-confirmed',
      value: { path: '/dashboard' },
      status: 'CONFIRMED',
      source: 'controlled-observation',
      evidence_ids: ['EV-R1'],
    });
    knowledge.learn(PROJECT_A, {
      category: 'ROUTE',
      key: 'route-pending',
      value: { path: '/pending' },
      status: 'PENDING_VALIDATION',
      source: 'controlled-observation',
      evidence_ids: [],
    });

    const pending = knowledge.getPendingValidation(PROJECT_A);
    expect(pending).toHaveLength(1);
    expect(pending[0].key).toBe('route-pending');
    expect(pending[0].status).toBe('PENDING_VALIDATION');
    expect(pending[0].evidence_ids).toEqual([]);
    expect(knowledge.recall(PROJECT_A).entries).toHaveLength(2);
    expect(store.count(PROJECT_A)).toBe(2);

    // Persistencia de la base de conocimiento sobre el mismo store.
    const reloaded = new ProjectKnowledgeBase(new PersistentMemoryStore(testRoot));
    expect(reloaded.getPendingValidation(PROJECT_A).map((e) => e.key)).toEqual(['route-pending']);
  });

  // -------------------------------------------------- M-12 flakiness/prio
  test('12. analyzeFlakiness con 3 fallos y 2 éxitos → UNSTABLE, rate>0', () => {
    const history = new ProjectExecutionHistory();
    const testCaseId = 'flaky/login';
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation(testCaseId, false, {
          classification: FailureClassification.TEST_INFRASTRUCTURE,
          evidence_ids: [`EV-FLAKY-F-${i}`],
          offsetMs: i,
        })
      );
    }
    for (let i = 0; i < 2; i++) {
      history.recordExecution(
        observation(testCaseId, true, {
          evidence_ids: [`EV-FLAKY-S-${i}`],
          offsetMs: i + 3,
        })
      );
    }

    const analysis = analyzeFlakiness(history, testCaseId);
    expect(analysis.observation_count).toBe(5);
    expect(analysis.success_runs).toBe(2);
    expect(analysis.failure_runs).toBe(3);
    expect(analysis.flakiness_rate).toBeGreaterThan(0);
    expect(analysis.flakiness_rate).toBeCloseTo(0.6, 3);
    expect(['UNSTABLE', 'HIGHLY_UNSTABLE']).toContain(analysis.stability_class);
    expect(analysis.classification).toBe(FailureClassification.TEST_INFRASTRUCTURE);
    expect(analysis.recommended_action).toBe('MONITOR');
    expect(analysis.last_success).not.toBeNull();
    expect(analysis.last_failure).not.toBeNull();
  });

  test('13. prioritizeTests prioriza APP_BUG sobre test siempre exitoso con justificación', () => {
    const history = new ProjectExecutionHistory();
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation('bug/checkout', false, {
          classification: FailureClassification.APP_BUG,
          evidence_ids: [`EV-BUG-${i}`],
          offsetMs: i,
        })
      );
    }
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation('stable/search', true, {
          evidence_ids: [`EV-STABLE-${i}`],
          offsetMs: i,
        })
      );
    }

    const scores = prioritizeTests(history);
    expect(scores).toHaveLength(2);

    const bug = scores.find((s) => s.test_case_id === 'bug/checkout');
    const stable = scores.find((s) => s.test_case_id === 'stable/search');
    expect(bug).toBeDefined();
    expect(stable).toBeDefined();
    expect(bug!.final_score).toBeGreaterThan(stable!.final_score);
    expect(bug!.recommended_action).toBe('EXECUTE_FIRST');
    expect(bug!.justification.trim().length).toBeGreaterThan(0);
    expect(bug!.justification).toContain('APP_BUG');
    expect(stable!.justification.trim().length).toBeGreaterThan(0);
    expect(scores[0].test_case_id).toBe('bug/checkout');
  });
});
