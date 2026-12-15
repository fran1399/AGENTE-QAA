// M-23 — Historial, Métricas y Flakiness.
//
// Verifica el motor de métricas con observaciones controladas y locales:
// sin servicios externos, sin credenciales y sin reloj dependence. La
// persistencia de prueba vive bajo <TEMP>/opencode/ y se elimina en afterEach.
//
// Reglas aplicadas: NO EVIDENCE = NO CONFIRMED RESULT y FAIL ≠ APP_BUG.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';
import { ProjectExecutionHistory } from '../memory/history.js';
import { PersistentMemoryStore } from '../memory/store.js';
import type { MemoryRecord } from '../memory/store.js';
import { MetricsEngine } from '../metrics/metrics-engine.js';

const PROJECT_A = 'PROJ-M23-A';
const PROJECT_B = 'PROJ-M23-B';
const DAY_1 = '2026-12-01T10:00:00.000Z';
const DAY_2 = '2026-12-02T10:00:00.000Z';
const OLD_DAY = '2026-11-01T10:00:00.000Z';

function tempBase(): string {
  const candidate = process.env.TEMP ?? process.env.TMP;
  return candidate && existsSync(candidate) ? candidate : tmpdir();
}

let testRoot: string;

test.beforeEach(() => {
  testRoot = join(tempBase(), 'opencode', `m23-metrics-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

type Outcome = 'PASS' | 'FAIL' | 'ERROR' | 'BLOCKED';

interface ObservationOptions {
  projectId?: string;
  executedAt?: string;
  durationMs?: number;
  evidenceIds?: string[];
  classification?: FailureClassification;
}

const DEFAULT_CLASSIFICATION: Record<Outcome, FailureClassification | undefined> = {
  PASS: undefined,
  FAIL: FailureClassification.APP_BUG,
  ERROR: FailureClassification.TEST_INFRASTRUCTURE,
  BLOCKED: FailureClassification.BLOCKED,
};

/** Observación determinista: mismo input produce la misma entrada. */
function observation(
  testCaseId: string,
  outcome: Outcome,
  options: ObservationOptions = {}
): ExecutionHistoryEntry {
  return {
    test_case_id: testCaseId,
    executed_at: options.executedAt ?? DAY_2,
    success: outcome === 'PASS',
    duration_ms: options.durationMs ?? 100,
    failure_classification: options.classification ?? DEFAULT_CLASSIFICATION[outcome],
    evidence_ids: options.evidenceIds ?? [`EV-${testCaseId}-${outcome}`],
    context_snapshot: { project_id: options.projectId ?? PROJECT_A },
  };
}

function recordAll(history: ProjectExecutionHistory, entries: ExecutionHistoryEntry[]): void {
  for (const entry of entries) history.recordExecution(entry);
}

test.describe('M-23 — Historial, Métricas y Flakiness', () => {
  test('1. computeMetrics con 10 ejecuciones mezcladas produce conteos correctos', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-MIX', 'PASS', { evidenceIds: [`EV-PASS-${i}`] })
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        observation('TC-MIX', 'FAIL', {
          evidenceIds: [`EV-FAIL-${i}`],
          durationMs: 200,
        })
      ),
      observation('TC-MIX', 'FAIL', {
        classification: FailureClassification.TEST_DATA,
        evidenceIds: ['EV-DATA'],
        durationMs: 300,
      }),
      observation('TC-MIX', 'ERROR', { evidenceIds: ['EV-ERROR'], durationMs: 400 }),
      observation('TC-MIX', 'BLOCKED', { evidenceIds: ['EV-BLOCKED'], durationMs: 500 }),
    ]);

    const engine = new MetricsEngine(history);
    const metrics = engine.computeMetrics(PROJECT_A);

    // 5*100 + 2*200 + 300 + 400 + 500 = 2100 / 10 = 210
    expect(metrics).toEqual({
      project_id: PROJECT_A,
      total: 10,
      passed: 5,
      failed: 3,
      error: 1,
      blocked: 1,
      avg_duration_ms: 210,
      pass_rate: 0.5,
    });
    expect(metrics.failed + metrics.passed + metrics.error + metrics.blocked).toBe(metrics.total);
    expect(engine.computeMetrics().project_id).toBe('GLOBAL');
    expect(engine.computeMetrics().total).toBe(10);

    // TEST_DATA cuenta como failed, pero deja nota (no es APP_BUG confirmado).
    expect(engine.getFailureNotes()).toHaveLength(1);
    expect(engine.getFailureNotes()[0]).toContain('TEST_DATA');
    expect(engine.getFailureNotes()[0]).toContain('TC-MIX');
  });

  test('2. métricas por proyecto aisladas', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      ...Array.from({ length: 3 }, (_, i) =>
        observation('TC-A', 'PASS', { projectId: PROJECT_A, evidenceIds: [`EV-A-${i}`] })
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        observation('TC-B', 'FAIL', { projectId: PROJECT_B, evidenceIds: [`EV-B-${i}`] })
      ),
    ]);

    const engine = new MetricsEngine(history);
    expect(engine.computeMetrics(PROJECT_A)).toEqual({
      project_id: PROJECT_A,
      total: 3,
      passed: 3,
      failed: 0,
      error: 0,
      blocked: 0,
      avg_duration_ms: 100,
      pass_rate: 1,
    });
    expect(engine.computeMetrics(PROJECT_B)).toEqual({
      project_id: PROJECT_B,
      total: 2,
      passed: 0,
      failed: 2,
      error: 0,
      blocked: 0,
      avg_duration_ms: 100,
      pass_rate: 0,
    });
    expect(engine.computeMetrics().total).toBe(5);
    expect(engine.computeMetrics().failed).toBe(2);
  });

  test('3. flakiness 50/50 → INTERMITTENT, nunca APP_BUG automático', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-FLAKY', 'PASS', { evidenceIds: [`EV-FLAKY-P-${i}`] })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-FLAKY', 'FAIL', {
          classification: FailureClassification.APP_BUG,
          evidenceIds: [`EV-FLAKY-F-${i}`],
        })
      ),
    ]);

    const report = new MetricsEngine(history).classifyFlakiness('TC-FLAKY');

    expect(report.test_case_id).toBe('TC-FLAKY');
    expect(report.classification).toBe('INTERMITTENT');
    expect(report.classification).not.toBe('APP_BUG');
    expect(report.observed_pattern).toContain('NO se clasifica como APP_BUG');
    expect(report.evidence).toHaveLength(10);
    expect(report.confidence).toBeGreaterThan(0);
    expect(report.confidence).toBeLessThanOrEqual(1);
  });

  test('4. fallo de infraestructura repetido → INFRASTRUCTURE', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      ...Array.from({ length: 6 }, (_, i) =>
        observation('TC-INFRA', 'ERROR', {
          evidenceIds: [`EV-INFRA-${i}`],
          executedAt: DAY_1,
        })
      ),
    ]);

    const report = new MetricsEngine(history).classifyFlakiness('TC-INFRA');

    expect(report.classification).toBe('INFRASTRUCTURE');
    expect(report.observed_pattern).toContain('TEST_INFRASTRUCTURE');
    expect(report.observed_pattern).toContain('no defecto de la aplicación');
    expect(report.evidence).toEqual(expect.arrayContaining(['EV-INFRA-0', 'EV-INFRA-5']));
    expect(report.confidence).toBeGreaterThan(0.5);
  });

  test('5. pocas observaciones → INCONCLUSIVE', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      observation('TC-SHORT', 'PASS', { evidenceIds: ['EV-SHORT-P1'] }),
      observation('TC-SHORT', 'PASS', { evidenceIds: ['EV-SHORT-P2'] }),
      observation('TC-SHORT', 'FAIL', { evidenceIds: ['EV-SHORT-F1'] }),
    ]);

    const report = new MetricsEngine(history).classifyFlakiness('TC-SHORT');

    expect(report.classification).toBe('INCONCLUSIVE');
    expect(report.observed_pattern).toContain('se requieren 5');
    expect(report.evidence).toHaveLength(3);
    expect(report.confidence).toBeLessThanOrEqual(0.3);

    // Test case sin ejecuciones tampoco afirma nada.
    const empty = new MetricsEngine(new ProjectExecutionHistory()).classifyFlakiness('TC-NADA');
    expect(empty.classification).toBe('INCONCLUSIVE');
    expect(empty.evidence).toEqual([]);
  });

  test('6. getTrends agrupa por día con pass_rate correcto', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      observation('TC-TREND', 'PASS', { executedAt: DAY_1 }),
      observation('TC-TREND', 'PASS', { executedAt: DAY_1 }),
      observation('TC-TREND', 'FAIL', { executedAt: DAY_1 }),
      observation('TC-TREND', 'PASS', { executedAt: DAY_2 }),
      observation('TC-TREND', 'FAIL', { executedAt: DAY_2 }),
      observation('TC-OLD', 'PASS', { executedAt: OLD_DAY }),
    ]);

    const engine = new MetricsEngine(history);
    expect(engine.getTrends(PROJECT_A)).toEqual([
      { date: '2026-12-01', pass_rate: 0.667, executions: 3 },
      { date: '2026-12-02', pass_rate: 0.5, executions: 2 },
    ]);
    expect(engine.getTrends(PROJECT_A, 1)).toEqual([
      { date: '2026-12-02', pass_rate: 0.5, executions: 2 },
    ]);
    expect(engine.getTrends(PROJECT_B)).toEqual([]);
  });

  test('7. generateReport integra métricas + flakiness + trends y persiste RESULT', () => {
    const history = new ProjectExecutionHistory();
    recordAll(history, [
      ...Array.from({ length: 2 }, (_, i) =>
        observation('TC-OK', 'PASS', { executedAt: DAY_2, evidenceIds: [`EV-OK-${i}`] })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-FLAKY', 'PASS', { executedAt: DAY_2, evidenceIds: [`EV-F-P-${i}`] })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-FLAKY', 'FAIL', {
          executedAt: DAY_2,
          evidenceIds: [`EV-F-F-${i}`],
          classification: FailureClassification.APP_BUG,
        })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        observation('TC-INFRA', 'ERROR', { executedAt: DAY_1, evidenceIds: [`EV-I-${i}`] })
      ),
      observation('TC-BLOCKED', 'BLOCKED', { executedAt: DAY_1, evidenceIds: ['EV-B'] }),
    ]);

    const store = new PersistentMemoryStore(testRoot);
    const engine = new MetricsEngine(history, store);
    const report = engine.generateReport(PROJECT_A);

    expect(report.metrics).toEqual({
      project_id: PROJECT_A,
      total: 18,
      passed: 7,
      failed: 5,
      error: 5,
      blocked: 1,
      avg_duration_ms: 100,
      pass_rate: Number((7 / 18).toFixed(3)),
    });
    expect(report.flaky).toHaveLength(4);
    expect(report.flaky.find((f) => f.test_case_id === 'TC-FLAKY')?.classification).toBe(
      'INTERMITTENT'
    );
    expect(report.flaky.find((f) => f.test_case_id === 'TC-INFRA')?.classification).toBe(
      'INFRASTRUCTURE'
    );
    // FAIL ≠ APP_BUG: ninguna clasificación de flakiness equivale a un bug confirmado
    expect(report.flaky.every((f) => String(f.classification) !== 'APP_BUG')).toBe(true);
    expect(report.trends).toEqual([
      { date: '2026-12-01', pass_rate: 0, executions: 6 },
      { date: '2026-12-02', pass_rate: Number((7 / 12).toFixed(3)), executions: 12 },
    ]);

    // Persistencia real: reporte guardado como RESULT, con evidencia y
    // aislamiento por proyecto (M-10).
    const filePath = join(testRoot, PROJECT_A, 'memory.json');
    expect(existsSync(filePath)).toBe(true);
    const onDisk = JSON.parse(readFileSync(filePath, 'utf8')) as MemoryRecord[];
    expect(onDisk).toHaveLength(1);
    expect(onDisk[0].type).toBe('RESULT');
    expect(onDisk[0].content.kind).toBe('M23_METRICS_REPORT');
    expect(onDisk[0].content.metrics).toEqual(report.metrics);
    expect(onDisk[0].evidence_ids).toContain('EV-F-F-0');
    expect(onDisk[0].evidence_ids).toContain('EV-I-0');

    const recalled = new PersistentMemoryStore(testRoot).recall(PROJECT_A, { type: 'RESULT' });
    expect(recalled).toHaveLength(1);
    expect(recalled[0].id).toBe(onDisk[0].id);
    expect(store.recall(PROJECT_B)).toEqual([]);
    expect(engine.getPersistedReports(PROJECT_A)).toHaveLength(1);
  });
});
