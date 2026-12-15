// M-24 — Diagnóstico Inteligente de Fallos.
//
// Verifica el motor determinista de diagnosis con observaciones controladas
// locales (sin servicios externos ni credenciales). Regla aplicada en todo el
// archivo: NO EVIDENCE = NO CONFIRMED RESULT; FAIL ≠ APP_BUG.

import { test, expect } from '@playwright/test';
import { FailureDiagnoser } from '../diagnosis/failure-diagnoser.js';
import type { DiagnosisInput, FailureEvidence } from '../diagnosis/diagnosis-base.js';
import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';

const PROJECT_A = 'PROJ-M24-A';
const PROJECT_B = 'PROJ-M24-B';
const TEST_CASE = 'TC-M24-CHECKOUT';

function evidence(id: string, type: FailureEvidence['type'], summary: string): FailureEvidence {
  return { id, type, summary };
}

function entry(
  projectId: string,
  success: boolean,
  executedAt: string,
  evidenceIds: string[],
  testCaseId: string = TEST_CASE
): ExecutionHistoryEntry {
  return {
    test_case_id: testCaseId,
    executed_at: executedAt,
    success,
    duration_ms: 100,
    evidence_ids: evidenceIds,
    context_snapshot: { project_id: projectId },
  };
}

function input(overrides: Partial<DiagnosisInput> = {}): DiagnosisInput {
  return {
    test_case_id: TEST_CASE,
    project_id: PROJECT_A,
    expected: 'El checkout muestra el total correcto',
    observed: 'El checkout muestra un total incorrecto',
    evidence: [],
    history: [],
    recent_changes: [],
    ...overrides,
  };
}

test.describe('M-24 — Diagnóstico Inteligente de Fallos', () => {
  test('1. sin evidencia → INCONCLUSIVE, confianza < 0.4, INSUFFICIENT_EVIDENCE', () => {
    const result = new FailureDiagnoser().diagnose(input());

    expect(result.category).toBe('INCONCLUSIVE');
    expect(result.classification).toBe(FailureClassification.INSUFFICIENT_EVIDENCE);
    expect(result.confidence).toBeLessThan(0.4);
    expect(result.explanation).toMatch(/NO EVIDENCE = NO CONFIRMED RESULT/);
    expect(result.evidence_used).toEqual([]);
    expect(result.classification).not.toBe(FailureClassification.APP_BUG);
  });

  test('2. error timeout + LOG → INFRASTRUCTURE con confianza alta', () => {
    const result = new FailureDiagnoser().diagnose(
      input({
        error_message: 'Error: timeout de red al conectar con el servicio',
        evidence: [evidence('EV-M24-LOG', 'LOG', 'Timeout tras 30000 ms')],
      })
    );

    expect(result.category).toBe('INFRASTRUCTURE');
    expect(result.classification).toBe(FailureClassification.TEST_INFRASTRUCTURE);
    expect(result.confidence).toBeGreaterThanOrEqual(0.8);
    expect(result.evidence_used).toContain('EV-M24-LOG');
    expect(result.explanation.length).toBeGreaterThan(0);
    expect(result.classification).not.toBe(FailureClassification.APP_BUG);
  });

  test('3. HTTP 401 unauthorized → AUTH_PERMISSION, sin APP_BUG', () => {
    const result = new FailureDiagnoser().diagnose(
      input({
        error_message: 'HTTP 401 unauthorized: token inválido',
        evidence: [evidence('EV-M24-401', 'LOG', 'Respuesta 401 del servidor')],
      })
    );

    expect(result.category).toBe('AUTH_PERMISSION');
    expect(result.confidence).toBeGreaterThanOrEqual(0.8);
    expect(result.classification).not.toBe(FailureClassification.APP_BUG);
    expect(result.explanation).toMatch(/401|permisos|credenciales/i);
    expect(result.evidence_used).toContain('EV-M24-401');
  });

  test('4. historial intermitente → INTERMITTENT y NO APP_BUG', () => {
    const result = new FailureDiagnoser().diagnose(
      input({
        evidence: [evidence('EV-M24-HIST', 'HISTORY', 'Éxitos y fallos alternados')],
        history: [
          entry(PROJECT_A, false, '2026-01-01T00:00:00Z', ['EV-M24-F1']),
          entry(PROJECT_A, true, '2026-01-01T00:01:00Z', ['EV-M24-S1']),
          entry(PROJECT_A, false, '2026-01-01T00:02:00Z', ['EV-M24-F2']),
          entry(PROJECT_A, true, '2026-01-01T00:03:00Z', ['EV-M24-S2']),
        ],
      })
    );

    expect(result.category).toBe('INTERMITTENT');
    expect(result.classification).not.toBe(FailureClassification.APP_BUG);
    expect(result.explanation).toMatch(/intermitente/i);
    expect(result.evidence_used).toContain('EV-M24-HIST');
  });

  test('5. screenshot+trace+log + reproducible + cambio reciente → APP_DEFECT justificado', () => {
    const result = new FailureDiagnoser().diagnose(
      input({
        error_message: 'AssertionError: expected total 100 but received 90',
        evidence: [
          evidence('EV-M24-SHOT', 'SCREENSHOT', 'Pantalla del checkout con total 90'),
          evidence('EV-M24-TRACE', 'TRACE', 'Traza de la petición de precio'),
          evidence('EV-M24-LOG', 'LOG', 'Log sin errores de red'),
        ],
        history: [
          entry(PROJECT_A, false, '2026-01-02T00:00:00Z', ['EV-M24-R1']),
          entry(PROJECT_A, false, '2026-01-02T00:01:00Z', ['EV-M24-R2']),
          entry(PROJECT_A, false, '2026-01-02T00:02:00Z', ['EV-M24-R3']),
        ],
        recent_changes: ['Commit abc123 modificó el calculador de descuentos'],
      })
    );

    expect(result.category).toBe('APP_DEFECT');
    expect(result.classification).toBe(FailureClassification.APP_BUG);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.confidence).toBeLessThan(1);
    expect(result.explanation.length).toBeGreaterThan(0);
    expect(result.explanation).toMatch(/reproducible|cambio reciente/i);
    expect(result.evidence_used).toEqual(
      expect.arrayContaining(['EV-M24-SHOT', 'EV-M24-TRACE', 'EV-M24-LOG'])
    );
    expect(result.possible_causes.join(' ')).toMatch(/abc123/);
  });

  test('6. datos de prueba inválidos → TEST_DATA', () => {
    const result = new FailureDiagnoser().diagnose(
      input({
        error_message: 'Invalid fixture: test data missing for user',
        evidence: [
          evidence('EV-M24-DATA', 'CONTEXT', 'TEST_DATA: fixture de usuario ausente'),
        ],
      })
    );

    expect(result.category).toBe('TEST_DATA');
    expect(result.classification).toBe(FailureClassification.TEST_DATA);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.explanation).toMatch(/datos|fixture/i);
    expect(result.evidence_used).toContain('EV-M24-DATA');
    expect(result.classification).not.toBe(FailureClassification.APP_BUG);
  });

  test('7. diagnose nunca pide aprobación; crear incidencia sí la requiere', () => {
    const diagnoser = new FailureDiagnoser();
    const result = diagnoser.diagnose(
      input({
        evidence: [evidence('EV-M24-LOG7', 'LOG', 'Log del fallo')],
        error_message: 'HTTP 403 forbidden',
      })
    );

    expect(result.requires_human_approval).toBe(false);
    expect(result.next_steps.some((step) => /incidencia/i.test(step) && /aprobaci[oó]n/i.test(step))).toBe(true);
    expect(diagnoser.requiresApprovalForAction('Crear incidencia en Jira')).toBe(true);
    expect(diagnoser.requiresApprovalForAction('Actualizar el ticket externo')).toBe(true);
    expect(diagnoser.requiresApprovalForAction('Diagnosticar el fallo con la evidencia')).toBe(false);

    // classify es consistente con la categoría devuelta.
    expect(diagnoser.classify(result)).toBe(result.classification);
  });

  test('8. aislamiento: el diagnóstico de A no usa historial ni evidencia de B', () => {
    const historyA = [
      entry(PROJECT_A, false, '2026-01-03T00:00:00Z', ['EV-M24-A1']),
      entry(PROJECT_A, false, '2026-01-03T00:01:00Z', ['EV-M24-A2']),
    ];
    const historyB = [
      entry(PROJECT_B, false, '2026-01-03T00:02:00Z', ['EV-M24-B1']),
      entry(PROJECT_B, true, '2026-01-03T00:03:00Z', ['EV-M24-B2']),
      entry(PROJECT_B, false, '2026-01-03T00:04:00Z', ['EV-M24-B3']),
      entry(PROJECT_B, true, '2026-01-03T00:05:00Z', ['EV-M24-B4']),
    ];

    const result = new FailureDiagnoser().diagnose(
      input({
        evidence: [
          evidence('EV-M24-SHOT8', 'SCREENSHOT', 'Captura reproducible'),
          evidence('EV-M24-TRACE8', 'TRACE', 'Traza del fallo'),
          evidence('EV-M24-LOG8', 'LOG', 'Log del fallo'),
        ],
        history: [...historyA, ...historyB],
        recent_changes: ['Cambio reciente en el proyecto A'],
      })
    );

    // Si se usara el historial intermitente de B, la categoría sería INTERMITTENT.
    expect(result.category).toBe('APP_DEFECT');
    expect(result.classification).toBe(FailureClassification.APP_BUG);
    expect(result.evidence_used).toEqual(expect.arrayContaining(['EV-M24-A1', 'EV-M24-A2']));
    expect(result.evidence_used).not.toEqual(expect.arrayContaining(['EV-M24-B1']));
    expect(result.evidence_used).not.toContain('EV-M24-B2');
    expect(result.evidence_used).not.toContain('EV-M24-B3');
    expect(result.evidence_used).not.toContain('EV-M24-B4');
  });
});
