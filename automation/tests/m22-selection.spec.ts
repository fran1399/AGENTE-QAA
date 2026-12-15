// M-22 — Selección Inteligente de Pruebas según cambios.
//
// Verifica el analizador de impacto y el selector con conocimiento y
// historial controlados locales (sin servicios externos ni credenciales).
// La persistencia de prueba vive bajo <TEMP>/opencode/ y se elimina en
// afterEach. Regla aplicada: NO EVIDENCE = NO CONFIRMED RESULT; una selección
// incompleta nunca se presenta como exhaustiva.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';
import { ChangeImpactAnalyzer } from '../selection/impact-analyzer.js';
import type { ChangedFile } from '../selection/selection-base.js';

const PROJECT_A = 'PROJ-M22-A';
const PROJECT_B = 'PROJ-M22-B';
const DAY_MS = 86_400_000;

/** Base temporal requerida por el entorno: C:\Users\Frann\AppData\Local\Temp\opencode */
function tempBase(): string {
  const candidate = process.env.TEMP ?? process.env.TMP;
  return candidate && existsSync(candidate) ? candidate : tmpdir();
}

let testRoot: string;

test.beforeEach(() => {
  testRoot = join(tempBase(), 'opencode', `m22-selection-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

interface ObservationOptions {
  evidence_ids?: string[];
  classification?: FailureClassification;
  offsetMs?: number;
  timestamp?: number;
  projectId?: string;
}

/** Observación controlada derivada de datos locales, nunca de azar. */
function observation(
  testCaseId: string,
  success: boolean,
  options: ObservationOptions = {}
): ExecutionHistoryEntry {
  const base = options.timestamp ?? Date.now();
  return {
    test_case_id: testCaseId,
    executed_at: new Date(base + (options.offsetMs ?? 0)).toISOString(),
    success,
    duration_ms: 100,
    failure_classification: options.classification,
    evidence_ids: options.evidence_ids ?? [],
    context_snapshot: { project_id: options.projectId ?? PROJECT_A },
  };
}

function knowledgeFor(): ProjectKnowledgeBase {
  return new ProjectKnowledgeBase(new PersistentMemoryStore(testRoot));
}

function learnComponent(
  knowledge: ProjectKnowledgeBase,
  projectId: string,
  key: string,
  relatedTestCases: string[]
): void {
  knowledge.learn(projectId, {
    category: 'COMPONENT',
    key,
    value: { name: key },
    status: 'CONFIRMED',
    source: 'controlled-observation',
    evidence_ids: [`EV-${key}`],
    related_test_cases: relatedTestCases,
  });
}

test.describe('M-22 — Selección Inteligente de Pruebas según cambios', () => {
  test('1. cambio en componente selecciona su test y excluye otro no relacionado, con razones', () => {
    const knowledge = knowledgeFor();
    learnComponent(knowledge, PROJECT_A, 'LoginForm', ['TC-LOGIN']);
    learnComponent(knowledge, PROJECT_A, 'SearchBox', ['TC-SEARCH']);

    const analyzer = new ChangeImpactAnalyzer(knowledge, new ProjectExecutionHistory());
    const change: ChangedFile = { path: 'src/components/LoginForm.tsx', change_type: 'modified' };
    const analysis = analyzer.analyzeChanges(PROJECT_A, [change]);

    // Evidencia del mapeo archivo → componente → test case.
    expect(analysis.changed_files).toEqual([change]);
    expect(analysis.affected_components).toEqual(['LoginForm']);
    expect(analysis.related_test_cases).toEqual(['TC-LOGIN']);
    expect(analysis.scope).toBe('NARROW');
    expect(analysis.confidence).toBeGreaterThanOrEqual(0.5);

    const result = analyzer.selectTests(PROJECT_A, analysis, ['TC-LOGIN', 'TC-SEARCH']);
    expect(result.selected.map((entry) => entry.test_case_id)).toEqual(['TC-LOGIN']);
    expect(result.excluded.map((entry) => entry.test_case_id)).toEqual(['TC-SEARCH']);
    expect(result.selected[0].reason).toContain('Incluido');
    expect(result.selected[0].reason).toContain('LoginForm');
    expect(result.selected[0].risk_level).toBe('UNKNOWN'); // sin historial, no se inventa riesgo
    expect(result.excluded[0].reason).toContain('Excluido');
    expect(result.excluded[0].reason).toContain('no figura');
    expect(result.full_regression_recommended).toBe(false);
    expect(result.justification.trim().length).toBeGreaterThan(0);
    expect(result.justification).toContain('NARROW');
  });

  test('2. cambio en archivo core (package.json) recomienda regresión completa', () => {
    const knowledge = knowledgeFor();
    learnComponent(knowledge, PROJECT_A, 'LoginForm', ['TC-LOGIN']);

    const analyzer = new ChangeImpactAnalyzer(knowledge, new ProjectExecutionHistory());
    const analysis = analyzer.analyzeChanges(PROJECT_A, [
      { path: 'package.json', change_type: 'modified' },
    ]);

    expect(analysis.scope).toBe('BROAD');
    expect(analysis.confidence).toBeGreaterThanOrEqual(0.5);
    expect(analysis.related_test_cases).toEqual([]);

    const result = analyzer.selectTests(PROJECT_A, analysis, ['TC-LOGIN', 'TC-SEARCH']);
    expect(result.full_regression_recommended).toBe(true);
    expect(result.selected).toEqual([]);
    expect(result.excluded).toHaveLength(2);
    expect(result.justification).toContain('package.json');
    expect(result.justification).toContain('NO exhaustiva');
  });

  test('3. sin conocimiento suficiente → UNKNOWN y regresión completa (no selección incompleta exhaustiva)', () => {
    const knowledge = knowledgeFor(); // proyecto sin conocimiento registrado

    const analyzer = new ChangeImpactAnalyzer(knowledge, new ProjectExecutionHistory());
    const analysis = analyzer.analyzeChanges(PROJECT_A, [
      { path: 'src/components/UnknownWidget.tsx', change_type: 'added' },
    ]);

    expect(analysis.scope).toBe('UNKNOWN');
    expect(analysis.confidence).toBeLessThan(0.5);
    expect(analysis.affected_components).toEqual([]);
    expect(analysis.related_test_cases).toEqual([]);

    const result = analyzer.selectTests(PROJECT_A, analysis, ['TC-X', 'TC-Y']);
    expect(result.full_regression_recommended).toBe(true);
    expect(result.selected).toEqual([]);
    expect(result.excluded).toHaveLength(2);
    expect(result.justification.trim().length).toBeGreaterThan(0);
    expect(result.justification).toContain('UNKNOWN');
    expect(result.justification).toContain('NO exhaustiva');
    expect(result.justification).toContain('regresión completa');
  });

  test('4. integración con historial: APP_BUG reciente se prioriza sobre uno estable', () => {
    const knowledge = knowledgeFor();
    learnComponent(knowledge, PROJECT_A, 'Checkout', ['bug/checkout', 'stable/checkout']);

    const history = new ProjectExecutionHistory();
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation('bug/checkout', false, {
          classification: FailureClassification.APP_BUG,
          evidence_ids: [`EV-BUG-${i}`],
          offsetMs: i,
          projectId: PROJECT_A,
        })
      );
    }
    const oldTimestamp = Date.now() - 60 * DAY_MS;
    for (let i = 0; i < 3; i++) {
      history.recordExecution(
        observation('stable/checkout', true, {
          evidence_ids: [`EV-STABLE-${i}`],
          timestamp: oldTimestamp,
          offsetMs: i,
          projectId: PROJECT_A,
        })
      );
    }

    const analyzer = new ChangeImpactAnalyzer(knowledge, history);
    const analysis = analyzer.analyzeChanges(PROJECT_A, [
      { path: 'src/components/Checkout.tsx', change_type: 'modified' },
    ]);
    expect([...analysis.related_test_cases].sort()).toEqual(['bug/checkout', 'stable/checkout']);

    // Se pasan en orden inverso para comprobar que la priorización histórica reordena.
    const result = analyzer.selectTests(PROJECT_A, analysis, ['stable/checkout', 'bug/checkout']);
    expect(result.selected.map((entry) => entry.test_case_id)).toEqual([
      'bug/checkout',
      'stable/checkout',
    ]);
    expect(result.selected[0].risk_level).toBe('HIGH');
    expect(result.selected[0].reason).toContain('APP_BUG');
    expect(result.selected[1].risk_level).toBe('MEDIUM');
    expect(result.selected[0].reason.trim().length).toBeGreaterThan(0);
    expect(result.justification.trim().length).toBeGreaterThan(0);
  });

  test('5. aislamiento entre proyectos', () => {
    const knowledge = knowledgeFor();
    learnComponent(knowledge, PROJECT_A, 'AlphaForm', ['TC-ALPHA']);
    learnComponent(knowledge, PROJECT_B, 'BetaForm', ['TC-BETA']);

    // El conocimiento está separado en disco y en las consultas.
    expect(existsSync(join(testRoot, PROJECT_A, 'memory.json'))).toBe(true);
    expect(existsSync(join(testRoot, PROJECT_B, 'memory.json'))).toBe(true);
    expect(knowledge.recall(PROJECT_A, ['COMPONENT']).entries.map((e) => e.key)).toEqual([
      'AlphaForm',
    ]);
    expect(knowledge.recall(PROJECT_B, ['COMPONENT']).entries.map((e) => e.key)).toEqual([
      'BetaForm',
    ]);

    // Cada proyecto usa su propio historial: ni el conocimiento ni el riesgo se filtran.
    const historyA = new ProjectExecutionHistory();
    historyA.recordExecution(
      observation('TC-ALPHA', false, {
        classification: FailureClassification.APP_BUG,
        evidence_ids: ['EV-A'],
        projectId: PROJECT_A,
      })
    );
    const historyB = new ProjectExecutionHistory();
    historyB.recordExecution(
      observation('TC-BETA', true, { evidence_ids: ['EV-B'], projectId: PROJECT_B })
    );

    const analyzerA = new ChangeImpactAnalyzer(knowledge, historyA);
    const analyzerB = new ChangeImpactAnalyzer(knowledge, historyB);
    const allTestCases = ['TC-ALPHA', 'TC-BETA'];

    const analysisA = analyzerA.analyzeChanges(PROJECT_A, [
      { path: 'src/components/AlphaForm.tsx', change_type: 'modified' },
    ]);
    expect(analysisA.affected_components).toEqual(['AlphaForm']);
    expect(analysisA.related_test_cases).toEqual(['TC-ALPHA']);
    const resultA = analyzerA.selectTests(PROJECT_A, analysisA, allTestCases);
    expect(resultA.selected.map((entry) => entry.test_case_id)).toEqual(['TC-ALPHA']);
    expect(resultA.excluded.map((entry) => entry.test_case_id)).toEqual(['TC-BETA']);
    expect(resultA.justification).toContain(PROJECT_A);

    const analysisB = analyzerB.analyzeChanges(PROJECT_B, [
      { path: 'src/components/BetaForm.tsx', change_type: 'modified' },
    ]);
    expect(analysisB.affected_components).toEqual(['BetaForm']);
    expect(analysisB.related_test_cases).toEqual(['TC-BETA']);
    const resultB = analyzerB.selectTests(PROJECT_B, analysisB, allTestCases);
    expect(resultB.selected.map((entry) => entry.test_case_id)).toEqual(['TC-BETA']);
    expect(resultB.excluded.map((entry) => entry.test_case_id)).toEqual(['TC-ALPHA']);
    expect(resultB.justification).toContain(PROJECT_B);
  });
});
