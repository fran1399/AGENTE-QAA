// M-27 — Integración Operativa E2E M-22..M-25
//
// Demuestra el flujo completo con motores internos REALES (sin mocks de motores).
// Persistencia en directorio temporal aislado por test.
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  QAComposition,
  composeAndRun,
  LocalDeterministicExecutor,
  type ComposeConfig,
  type TestExecutionOutcome,
} from '../orchestration/compose.js';
import { resolveChangedFiles } from '../orchestration/git-changes.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { FailureClassification } from '../memory/memory-base.js';

function makeTemp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `agente-qaa-${prefix}-`));
}

function seedKnowledge(rootDir: string, projectId: string): void {
  // Seed knowledge in the same layout compose uses: <root>/memory
  const store = new PersistentMemoryStore(join(rootDir, 'memory'));
  const kb = new ProjectKnowledgeBase(store);
  kb.learn(projectId, {
    category: 'COMPONENT',
    key: 'login',
    value: { path: 'src/components/login.tsx' },
    status: 'CONFIRMED',
    source: 'test-seed',
    evidence_ids: ['seed-ev-1'],
    related_test_cases: ['TC-LOGIN'],
  });
  kb.learn(projectId, {
    category: 'COMPONENT',
    key: 'checkout',
    value: { path: 'src/components/checkout.tsx' },
    status: 'CONFIRMED',
    source: 'test-seed',
    evidence_ids: ['seed-ev-2'],
    related_test_cases: ['TC-CHECKOUT'],
  });
  kb.learn(projectId, {
    category: 'SCREEN',
    key: 'home',
    value: { path: 'src/screens/home.tsx' },
    status: 'CONFIRMED',
    source: 'test-seed',
    evidence_ids: ['seed-ev-3'],
    related_test_cases: ['TC-HOME'],
  });
}

function baseConfig(rootDir: string, projectId = 'proj-e2e'): ComposeConfig {
  return {
    project_id: projectId,
    root_dir: rootDir,
    all_test_cases: ['TC-LOGIN', 'TC-CHECKOUT', 'TC-HOME'],
    changed_files: [{ path: 'src/components/login.tsx', change_type: 'modified' }],
    recent_changes: ['src/components/login.tsx'],
  };
}

test.describe('M-27 — Integración E2E M-22..M-25', () => {
  test('1. flujo completo ejecuta las 10 etapas con motores reales y trazabilidad', async () => {
    const root = makeTemp('e2e-full');
    try {
      seedKnowledge(root, 'proj-e2e');
      const result = await composeAndRun(baseConfig(root));

      const stepNames = result.steps.map((s) => s.step);
      // Las 10 etapas requeridas deben estar presentes (puede haber etapas adicionales diferenciadas)
      for (const required of [
        'DETECT_CHANGES',
        'IDENTIFY_AFFECTED',
        'CONSULT_KNOWLEDGE_HISTORY',
        'EVALUATE_RISK',
        'SELECT_TESTS',
        'EXECUTE_AUTOMATIONS',
        'RECORD_RESULTS_EVIDENCE',
        'DIAGNOSE_FAILURES',
        'UPDATE_METRICS_HISTORY',
        'RECOMMEND_ACTIONS',
      ]) {
        expect(stepNames, `falta etapa ${required}`).toContain(required);
      }
      // Cada etapa tiene justificación
      for (const s of result.steps) {
        expect(s.justification?.trim().length, `etapa ${s.step} sin justificación`).toBeGreaterThan(0);
        expect(['COMPLETED', 'SKIPPED', 'BLOCKED', 'FAILED']).toContain(s.status);
      }

      expect(result.selected_tests).toContain('TC-LOGIN');
      expect(result.executions.length).toBeGreaterThan(0);
      expect(result.diagnoses.length).toBe(result.executions.length);
      expect(result.metrics.total).toBe(result.executions.length);
      expect(result.trace_node_ids.length).toBeGreaterThan(0);
      expect(result.trace_id).toMatch(/^ORCH-/);
      expect(result.orchestration.steps.length).toBeGreaterThanOrEqual(9);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('2. usa implementaciones reales: persistencia y recuperación verificables', async () => {
    const root = makeTemp('e2e-persist');
    try {
      seedKnowledge(root, 'proj-e2e');
      const result = await composeAndRun(baseConfig(root));

      // Evidencia en disco
      expect(existsSync(result.persistence.evidence_dir)).toBe(true);
      // Memoria persistida
      const memoryStore = new PersistentMemoryStore(result.persistence.memory_root);
      const recalled = memoryStore.recall('proj-e2e', { type: 'RESULT' });
      expect(recalled.length).toBeGreaterThan(0);
      expect(recalled[0].evidence_ids.length).toBeGreaterThan(0);

      // Trazabilidad persistida: archivo por proyecto (segmento con hash)
      const traceEntries = existsSync(result.persistence.trace_root)
        ? readdirSync(result.persistence.trace_root)
        : [];
      const hasTraceFile = traceEntries.some((entry) =>
        existsSync(join(result.persistence.trace_root, entry, 'traceability.json'))
      );
      expect(hasTraceFile).toBe(true);

      // Automatizaciones: directorio existe (registry real)
      expect(existsSync(result.persistence.automation_root)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('3. trazabilidad vincula selección, ejecución, evidencia y diagnóstico', async () => {
    const root = makeTemp('e2e-trace');
    try {
      seedKnowledge(root, 'proj-e2e');
      const result = await composeAndRun(baseConfig(root));

      // Cadena de trazabilidad creada
      expect(result.trace_node_ids.length).toBeGreaterThanOrEqual(6);
      // Cada ejecución tiene diagnóstico con evidencia usada o explicación
      for (const d of result.diagnoses) {
        expect(d.explanation.length).toBeGreaterThan(0);
        expect(d.confidence).toBeGreaterThanOrEqual(0);
        expect(d.confidence).toBeLessThanOrEqual(1);
      }
      // NO EVIDENCE = NO CONFIRMED RESULT: las ejecuciones tienen evidencia
      for (const ex of result.executions) {
        expect(ex.evidence.length).toBeGreaterThan(0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('4. aislamiento entre proyectos', async () => {
    const root = makeTemp('e2e-isolation');
    try {
      seedKnowledge(root, 'proj-A');
      seedKnowledge(root, 'proj-B');
      // Cambiar conocimiento de B para que sea distinto
      const storeB = new PersistentMemoryStore(join(root, 'memory'));
      const kbB = new ProjectKnowledgeBase(storeB);
      kbB.learn('proj-B', {
        category: 'COMPONENT',
        key: 'checkout',
        value: { path: 'src/components/checkout.tsx' },
        status: 'CONFIRMED',
        source: 'test-seed',
        evidence_ids: ['seed-b'],
        related_test_cases: ['TC-CHECKOUT'],
      });

      const resA = await composeAndRun({
        ...baseConfig(root, 'proj-A'),
        changed_files: [{ path: 'src/components/login.tsx', change_type: 'modified' }],
      });
      const resB = await composeAndRun({
        ...baseConfig(root, 'proj-B'),
        changed_files: [{ path: 'src/components/checkout.tsx', change_type: 'modified' }],
      });

      expect(resA.project_id).toBe('proj-A');
      expect(resB.project_id).toBe('proj-B');
      expect(resA.selected_tests).toContain('TC-LOGIN');
      expect(resB.selected_tests).toContain('TC-CHECKOUT');
      // Memoria aislada
      const memory = new PersistentMemoryStore(join(root, 'memory'));
      const recA = memory.recall('proj-A', { type: 'RESULT' });
      const recB = memory.recall('proj-B', { type: 'RESULT' });
      expect(recA.every((r) => r.project_id === 'proj-A')).toBe(true);
      expect(recB.every((r) => r.project_id === 'proj-B')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('5. maneja errores, dependencias no disponibles y resultados parciales/inconclusos', async () => {
    const root = makeTemp('e2e-errors');
    try {
      seedKnowledge(root, 'proj-e2e');
      const executor = new LocalDeterministicExecutor({
        'TC-LOGIN': { status: 'ERROR', error_message: 'ECONNREFUSED localhost:3000', evidence: [{ type: 'LOG', id: 'EV-ERR-1', summary: 'timeout de red' }] },
        'TC-CHECKOUT': { status: 'FAIL', expected: 'checkout ok', observed: 'checkout falló', evidence: [] }, // sin evidencia -> inconcluso
      });
      // Forzar selección que incluya ambos
      const result = await composeAndRun({
        ...baseConfig(root),
        changed_files: [
          { path: 'src/components/login.tsx', change_type: 'modified' },
          { path: 'src/components/checkout.tsx', change_type: 'modified' },
        ],
        executor,
      });

      expect(result.executions.some((e) => e.status === 'ERROR' || e.status === 'BLOCKED')).toBe(true);
      // Sin evidencia -> inconcluso (NO EVIDENCE = NO CONFIRMED RESULT)
      const checkout = result.executions.find((e) => e.test_case_id === 'TC-CHECKOUT');
      expect(checkout).toBeDefined();
      expect(checkout!.inconclusive).toBe(true);
      expect(checkout!.evidence.length).toBe(0);

      const checkoutDiag = result.diagnoses.find((d) => d.test_case_id === 'TC-CHECKOUT');
      expect(checkoutDiag).toBeDefined();
      expect(checkoutDiag!.classification).toBe(FailureClassification.INSUFFICIENT_EVIDENCE);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('6. no produce falsos APP_BUG ante falla intermitente/infra', async () => {
    const root = makeTemp('e2e-nobug');
    try {
      seedKnowledge(root, 'proj-e2e');
      // Sembrar historial intermitente para TC-LOGIN
      const executor = new LocalDeterministicExecutor({
        'TC-LOGIN': {
          status: 'FAIL',
          expected: 'ok',
          observed: 'falló intermitentemente',
          evidence: [{ type: 'LOG', id: 'EV-I-1', summary: 'log intermitente' }],
          error_message: 'intermittent failure',
        },
      });
      const composition = new QAComposition({
        ...baseConfig(root),
        changed_files: [{ path: 'src/components/login.tsx', change_type: 'modified' }],
        executor,
      });
      // Historial previo: alternancia pass/fail (patrón intermitente real)
      for (let i = 0; i < 6; i++) {
        composition.history.recordExecution({
          test_case_id: 'TC-LOGIN',
          executed_at: new Date(Date.now() - i * 3600000).toISOString(),
          success: i % 2 === 0,
          duration_ms: 100,
          failure_classification: i % 2 === 0 ? undefined : FailureClassification.APP_BUG,
          evidence_ids: [`H-EV-${i}`],
          context_snapshot: { project_id: 'proj-e2e' },
        });
      }
      const result = await composition.run();

      const diag = result.diagnoses.find((d) => d.test_case_id === 'TC-LOGIN');
      expect(diag).toBeDefined();
      // No debe clasificarse como APP_DEFECT confirmado automáticamente solo por falla; intermitente -> INTERMITTENT
      expect(diag!.category).not.toBe('APP_DEFECT');
      expect(['INTERMITTENT', 'INCONCLUSIVE', 'TEST_DATA', 'INFRASTRUCTURE', 'CONFIGURATION', 'AUTH_PERMISSION', 'AUTOMATION_ERROR']).toContain(diag!.category);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('7. conserva aprobación humana para acciones externas y reporta integraciones sin simular', async () => {
    const root = makeTemp('e2e-approval');
    try {
      seedKnowledge(root, 'proj-e2e');
      const executor = new LocalDeterministicExecutor({
        'TC-LOGIN': {
          status: 'FAIL',
          expected: 'login exitoso',
          observed: 'error de aplicación reproducible',
          evidence: [
            { type: 'SCREENSHOT', id: 'EV-S-1', summary: 'pantalla de error' },
            { type: 'LOG', id: 'EV-L-1', summary: 'stack trace' },
            { type: 'TRACE', id: 'EV-T-1', summary: 'trace' },
          ],
          error_message: 'AssertionError: botón no encontrado',
        },
      });
      const result = await composeAndRun({
        ...baseConfig(root),
        executor,
        integration_configs: {}, // sin credenciales
      });

      // Integraciones no deben aparecer como operativas/verificadas sin evidencia real
      for (const st of result.integration_statuses) {
        expect(['NOT_CONFIGURED', 'CONFIGURED', 'AUTHENTICATED']).toContain(st.state);
      }
      // Si hay diagnóstico APP_DEFECT con confianza alta, requiere aprobación humana
      const appDefect = result.diagnoses.find((d) => d.category === 'APP_DEFECT');
      if (appDefect && appDefect.confidence >= 0.7) {
        expect(result.requires_human_approval).toBe(true);
        expect(result.final_recommendation.toLowerCase()).toContain('aprobación humana');
      }
      // Ningún diagnóstico crea incidencia externa automáticamente - solo recomienda
      for (const d of result.diagnoses) {
        expect(d.requires_human_approval).toBe(false); // diagnóstico en sí no requiere; acción externa sí se señala en resultado global
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('8. interfaz git: entrada manual compatible y git read-only no inventa cambios', async () => {
    const root = makeTemp('e2e-git');
    try {
      seedKnowledge(root, 'proj-e2e');
      // Manual
      const manual = resolveChangedFiles({ changed_files: [{ path: 'src/a.ts', change_type: 'modified' }] });
      expect(manual.source).toBe('manual');
      expect(manual.changed_files).toHaveLength(1);

      // Git en directorio no-git o sin cambios: no debe inventar
      const gitRes = resolveChangedFiles({ git: { cwd: root } });
      expect(['git', 'unavailable']).toContain(gitRes.source);
      // Si unavailable, tiene warning
      if (gitRes.source === 'unavailable') {
        expect(gitRes.warnings.length).toBeGreaterThan(0);
      }

      // E2E con git pointing to actual repo should work (read-only)
      const repoRoot = process.cwd();
      const e2e = await composeAndRun({
        ...baseConfig(root),
        changed_files: undefined,
        git: { cwd: repoRoot, base: 'HEAD~1', head: 'HEAD' },
      });
      expect(['git', 'unavailable', 'manual']).toContain(e2e.change_source);
      // Si git unavailable, el flujo sigue conservador
      expect(e2e.steps.find((s) => s.step === 'DETECT_CHANGES')).toBeDefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
