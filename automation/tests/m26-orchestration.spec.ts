// M-22..M-25 — Orquestación entre capacidades.
import { test, expect } from '@playwright/test';
import {
  orchestrateQA,
  validateOrchestration,
  OrchestrationDependencies,
} from '../orchestration/qa-orchestrator.js';

function makeDeps(overrides: Partial<OrchestrationDependencies> = {}): OrchestrationDependencies {
  return {
    analyzeChanges: () => ({ scope: 'NARROW', confidence: 0.9, affected_components: ['login'] }),
    selectTests: () => ({
      selected: [{ test_case_id: 'TC-1', reason: 'componente login afectado' }],
      full_regression_recommended: false,
      justification: 'Test TC-1 cubre el componente modificado',
    }),
    reuseAutomation: () => ({ automation_id: 'A-1' }),
    diagnose: () => ({ category: 'INCONCLUSIVE', confidence: 0.3 }),
    ...overrides,
  };
}

test.describe('M-26 — Orquestación de capacidades', () => {
  test('flujo completo produce todas las etapas con justificación', () => {
    const result = orchestrateQA(
      {
        project_id: 'p1',
        changed_files: [{ path: 'src/components/login.tsx', change_type: 'modified' }],
        all_test_cases: ['TC-1', 'TC-2'],
      },
      makeDeps()
    );
    expect(result.steps.length).toBeGreaterThanOrEqual(9);
    expect(result.selected_tests).toEqual(['TC-1']);
    expect(result.full_regression_recommended).toBe(false);
    expect(validateOrchestration(result).valid).toBe(true);
  });

  test('scope UNKNOWN fuerza regresión completa (no selección parcial engañosa)', () => {
    const result = orchestrateQA(
      {
        project_id: 'p1',
        changed_files: [{ path: 'package.json', change_type: 'modified' }],
        all_test_cases: ['TC-1'],
      },
      makeDeps({
        analyzeChanges: () => ({ scope: 'UNKNOWN', confidence: 0.2, affected_components: [] }),
      })
    );
    expect(result.full_regression_recommended).toBe(true);
    expect(result.steps.some((s) => s.step === 'FULL_REGRESSION')).toBe(true);
    expect(result.final_recommendation).toContain('regresión completa');
  });

  test('diagnóstico APP_DEFECT con confianza alta requiere aprobación humana', () => {
    const result = orchestrateQA(
      {
        project_id: 'p1',
        changed_files: [],
        all_test_cases: ['TC-1'],
      },
      makeDeps({
        diagnose: () => ({ category: 'APP_DEFECT', confidence: 0.85 }),
      })
    );
    expect(result.requires_human_approval).toBe(true);
    expect(result.final_recommendation).toContain('aprobación humana');
  });

  test('sin automatización aprobada la etapa EXECUTE se omite', () => {
    const result = orchestrateQA(
      {
        project_id: 'p1',
        changed_files: [],
        all_test_cases: ['TC-1'],
      },
      makeDeps({ reuseAutomation: () => null })
    );
    const exec = result.steps.find((s) => s.step === 'EXECUTE_AUTOMATIONS');
    expect(exec?.status).toBe('SKIPPED');
  });

  test('trazabilidad: cada resultado tiene trace_id y timestamp', () => {
    const result = orchestrateQA(
      { project_id: 'p1', changed_files: [], all_test_cases: [] },
      makeDeps()
    );
    expect(result.trace_id).toMatch(/^ORCH-/);
    expect(new Date(result.executed_at).getTime()).toBeGreaterThan(0);
    expect(validateOrchestration(result).missing_justifications).toEqual([]);
  });
});
