// M-26 — E2E operativo sobre motores reales.
//
// No usa mocks: el orquestador autónomo delega en handlers reales y la tarea de
// EXECUTION ejecuta `composeAndRun` (M-22..M-27) con un executor determinista
// local que produce artefactos reales en disco. Persistencia, memoria,
// trazabilidad y EVALS son las implementaciones reales del repositorio.
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AutonomousMissionOrchestrator } from '../orchestration/autonomous-orchestrator.js';
import { createEcosystemTaskExecutor } from '../orchestration/ecosystem-executor.js';
import {
  LocalDeterministicExecutor,
  composeAndRun,
  type ComposeConfig,
  type E2EResult,
} from '../orchestration/compose.js';
import { PersistentMemoryStore } from '../memory/store.js';
import { ProjectKnowledgeBase } from '../memory/knowledge.js';
import { DEFAULT_BUDGET, type MissionInput } from '../orchestration/mission-contracts.js';

const tempDirs: string[] = [];

function makeTemp(prefix = 'm26-e2e'): string {
  const dir = mkdtempSync(join(tmpdir(), `agente-qaa-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

test.afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function baseInput(overrides: Partial<MissionInput> = {}): MissionInput {
  return {
    project_id: 'proj-m26-e2e',
    objective: 'Smoke E2E real con evidencia verificable',
    context: { all_test_cases: ['TC-M26-E2E'], requires_test_data: false },
    budget: { ...DEFAULT_BUDGET },
    ...overrides,
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/**
 * Compose real con conocimiento sembrado (Test Data explícito) para que el
 * analizador de impacto seleccione el caso relacionado con el archivo cambiado.
 * No reemplaza motores: sólo prepara datos de entrada y llama a composeAndRun.
 */
function seededCompose(testCaseId: string): (config: ComposeConfig) => Promise<E2EResult> {
  return async (config) => {
    const store = new PersistentMemoryStore(join(config.root_dir, 'memory'));
    const kb = new ProjectKnowledgeBase(store);
    kb.learn(config.project_id, {
      category: 'COMPONENT',
      key: 'login',
      value: { path: 'src/components/login.tsx' },
      status: 'CONFIRMED',
      source: 'm26-e2e-seed',
      evidence_ids: ['seed-ev-m26'],
      related_test_cases: [testCaseId],
    });
    return composeAndRun(config);
  };
}

const CHANGED_FILES = [{ path: 'src/components/login.tsx', change_type: 'modified' as const }];

test.describe('M-26 — E2E con QAComposition real', () => {
  test('E2E-1. misión completa con plan estándar, composición real y evidencia en disco', async () => {
    const root = makeTemp();
    const ecosystemExecutor = createEcosystemTaskExecutor({
      root_dir: root,
      all_test_cases: ['TC-M26-E2E'],
      changed_files: CHANGED_FILES,
      test_executor: new LocalDeterministicExecutor(),
      compose: seededCompose('TC-M26-E2E'),
    });
    const orchestrator = new AutonomousMissionOrchestrator({
      rootDir: root,
      repoRoot: process.cwd(),
      executor: ecosystemExecutor,
    });
    const mission = orchestrator.createMission(baseInput());
    const result = await orchestrator.runMission(mission);

    expect(result.status).toBe('COMPLETED');
    expect(result.completed_tasks).toHaveLength(8);
    expect(result.confidence).toBe('HIGH');
    expect(result.evidence.length).toBeGreaterThan(8);
    for (const evidence of result.evidence) {
      expect(existsSync(evidence.path_or_reference), `evidencia inexistente: ${evidence.path_or_reference}`).toBe(true);
    }

    const summaryPath = result.evidence.find((e) => e.path_or_reference.endsWith('execution_summary.json'))?.path_or_reference;
    expect(summaryPath).toBeTruthy();
    const summary = readJson<{
      executions: Array<{ test_case_id: string; status: string }>;
      trace_chain_complete: boolean;
    }>(summaryPath as string);
    expect(summary.executions).toEqual([
      expect.objectContaining({ test_case_id: 'TC-M26-E2E', status: 'PASS' }),
    ]);
    expect(summary.trace_chain_complete).toBe(true);

    const verdictPath = result.evidence.find((e) => e.path_or_reference.endsWith('reviewer_verdict.json'))?.path_or_reference;
    expect(verdictPath).toBeTruthy();
    const verdict = readJson<{ verdict: string; evidence_checked: number }>(verdictPath as string);
    expect(verdict.verdict).toBe('ACCEPT');
    expect(verdict.evidence_checked).toBeGreaterThan(0);

    const chain = orchestrator.trace.getChain(`M26-REQ-${mission.mission_id}`, 'forward');
    expect(chain.complete).toBe(true);
    expect(chain.gaps).toHaveLength(0);
    expect(orchestrator.trace.getTestsForRequirement(`M26-REQ-${mission.mission_id}`)).toHaveLength(8);

    const recovered = orchestrator.recoverMission(mission.mission_id);
    expect(recovered?.status).toBe('COMPLETED');
    expect(result.eval_summary.evaluated_agents).toBe(7);
    expect(result.eval_summary.observations).toBeGreaterThanOrEqual(8);
  });

  test('E2E-2. FAIL controlado: diagnóstico y revisión reales sin confirmar APP_BUG', async () => {
    const root = makeTemp();
    const ecosystemExecutor = createEcosystemTaskExecutor({
      root_dir: root,
      all_test_cases: ['TC-M26-FAIL'],
      changed_files: CHANGED_FILES,
      test_executor: new LocalDeterministicExecutor({
        'TC-M26-FAIL': {
          status: 'FAIL',
          expected: 'Comportamiento conforme',
          observed: 'Fallo controlado observado',
        },
      }),
      compose: seededCompose('TC-M26-FAIL'),
    });
    const orchestrator = new AutonomousMissionOrchestrator({
      rootDir: root,
      repoRoot: process.cwd(),
      executor: ecosystemExecutor,
    });
    const mission = orchestrator.createMission(
      baseInput({
        project_id: 'proj-m26-e2e-fail',
        objective: 'Ejecución E2E con FAIL controlado',
        context: { all_test_cases: ['TC-M26-FAIL'], requires_test_data: false },
        budget: { ...DEFAULT_BUDGET, max_retries_per_task: 0 },
        tasks: [
          { task_id: 't-1', objective: 'Ejecutar caso con fallo', work_type: 'EXECUTION' },
          { task_id: 't-2', objective: 'Diagnosticar el fallo', work_type: 'DIAGNOSIS', depends_on: ['t-1'] },
          { task_id: 't-3', objective: 'Revisar el resultado', work_type: 'REVIEW', depends_on: ['t-2'] },
        ],
      })
    );
    const result = await orchestrator.runMission(mission);

    expect(result.status).toBe('FAILED');
    expect(result.failed_tasks).toEqual(['t-1']);
    expect(result.completed_tasks).toEqual(expect.arrayContaining(['t-2', 't-3']));
    for (const evidence of result.evidence) {
      expect(existsSync(evidence.path_or_reference)).toBe(true);
    }

    const recovered = orchestrator.recoverMission(mission.mission_id);
    expect(recovered).not.toBeNull();
    // Con LOG como única evidencia el diagnóstico es INSUFFICIENT_EVIDENCE:
    // FAIL no se promueve automáticamente a APP_BUG.
    expect(recovered?.results['t-1'].failure_classification).toBe('INSUFFICIENT_EVIDENCE');

    const verdictPath = result.evidence.find((e) => e.path_or_reference.endsWith('reviewer_verdict.json'))?.path_or_reference;
    expect(verdictPath).toBeTruthy();
    expect(readJson<{ verdict: string }>(verdictPath as string).verdict).toBe('REJECT');

    const classificationPath = result.evidence
      .find((e) => e.path_or_reference.endsWith('failure_classification.json'))?.path_or_reference;
    expect(classificationPath).toBeTruthy();
    const classification = readJson<{ confirmed_bug: boolean; records: Array<{ failure_classification: string }> }>(
      classificationPath as string
    );
    expect(classification.confirmed_bug).toBe(false);
    expect(classification.records[0].failure_classification).toBe('INSUFFICIENT_EVIDENCE');

    const chain = orchestrator.trace.getChain(`M26-REQ-${mission.mission_id}`, 'forward');
    expect(chain.nodes.some((n) => n.type === 'INCIDENT')).toBe(false);
    // El RESULT existe porque hay evidencia del FAIL; FAIL no se promueve a bug.
    expect(orchestrator.trace.getNode(`M26-RES-${mission.mission_id}-t-1-1`)?.type).toBe('RESULT');
  });
});
