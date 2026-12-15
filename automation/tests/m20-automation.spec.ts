// M-20 — Automatizaciones Reutilizables.
//
// Verifica el ciclo DISCOVER → DESIGN → GENERATE → VALIDATE → EXECUTE →
// RECORD → REUSE en la porción implementada por el módulo: generación,
// validación, persistencia aislada por proyecto, aprobación, reutilización
// sin IA y detección de obsolescencia.
//
// La persistencia de prueba vive bajo <TEMP>/opencode/ y se elimina en
// afterEach. No se invocan servicios externos ni se usan credenciales.

import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AutomationGenerator } from '../automation/generator.js';
import { AutomationRegistry } from '../automation/registry.js';
import type { Automation, AutomationStep } from '../automation/automation-base.js';

const generator = new AutomationGenerator();

let testRoot: string;
let registry: AutomationRegistry;

function discoveredSteps(): AutomationStep[] {
  return [
    { step_id: 'STEP-1', action: 'navigate', value: '/demo' },
    { step_id: 'STEP-2', action: 'click', locator: '#submit' },
  ];
}

test.beforeEach(() => {
  testRoot = join(tmpdir(), 'opencode', `m20-automation-${randomUUID()}`);
  mkdirSync(testRoot, { recursive: true });
  registry = new AutomationRegistry(testRoot);
});

test.afterEach(() => {
  rmSync(testRoot, { recursive: true, force: true });
});

test.describe('M-20 — Automatizaciones Reutilizables', () => {
  test('1. generar una automatización DRAFT y validarla (pasa)', () => {
    const steps = discoveredSteps();
    const automation = generator.generate('TC-M20-001', steps, 'PROJ-M20-A');

    expect(automation.automation_id).toMatch(/^AUT-/);
    expect(automation.project_id).toBe('PROJ-M20-A');
    expect(automation.test_case_id).toBe('TC-M20-001');
    expect(automation.version).toBe(1);
    expect(automation.status).toBe('DRAFT');
    expect(automation.evidence_ids).toEqual([]);
    expect(automation.created_at).toBe(automation.updated_at);
    expect(automation.steps).toEqual(steps);
    expect(automation.steps).not.toBe(steps);

    const result = generator.validate(automation);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test('2. rechazar automatización inválida (sin pasos)', () => {
    const withoutSteps = generator.generate('TC-M20-002', [], 'PROJ-M20-A');
    const result = generator.validate(withoutSteps);

    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((error) => /steps vacío/i.test(error))).toBe(true);

    const withoutAction = generator.generate(
      'TC-M20-002B',
      [{ step_id: 'STEP-1', action: '' }],
      'PROJ-M20-A'
    );
    const secondResult = generator.validate(withoutAction);
    expect(secondResult.valid).toBe(false);
    expect(secondResult.errors.some((error) => /action/i.test(error))).toBe(true);
  });

  test('3. registrar, aprobar y reutilizar (reuse retorna la versión aprobada)', () => {
    const v1 = generator.generate('TC-M20-003', discoveredSteps(), 'PROJ-M20-A');
    registry.register(v1);
    expect(registry.get(v1.automation_id)).toEqual(v1);

    const approved = registry.approve(v1.automation_id);
    expect(approved.status).toBe('APPROVED');
    expect(registry.get(v1.automation_id)?.status).toBe('APPROVED');

    const draftOnly = generator.generate('TC-M20-003-DRAFT', discoveredSteps(), 'PROJ-M20-A');
    registry.register(draftOnly);
    expect(registry.reuse('PROJ-M20-A', 'TC-M20-003-DRAFT')).toBeNull();

    const v2Seed = generator.generate('TC-M20-003', discoveredSteps(), 'PROJ-M20-A');
    const v2: Automation = { ...v2Seed, automation_id: 'AUT-M20-V2', version: 2 };
    registry.register(v2);
    registry.approve(v2.automation_id);

    const reused = registry.reuse('PROJ-M20-A', 'TC-M20-003');
    expect(reused).not.toBeNull();
    expect(reused?.automation_id).toBe('AUT-M20-V2');
    expect(reused?.version).toBe(2);
    expect(reused?.status).toBe('APPROVED');
    expect(reused?.steps).toEqual(v2.steps);

    // Persistencia real: otra instancia del registro lee la misma versión.
    const reloaded = new AutomationRegistry(testRoot);
    expect(reloaded.reuse('PROJ-M20-A', 'TC-M20-003')?.version).toBe(2);
  });

  test('4. aislamiento entre proyectos (registro en proyecto A no visible en B)', () => {
    const inA = generator.generate('TC-M20-004', discoveredSteps(), 'PROJ-M20-A');
    registry.register(inA);
    registry.approve(inA.automation_id);

    expect(registry.getProjectDirectory('PROJ-M20-A')).not.toBe(
      registry.getProjectDirectory('PROJ-M20-B')
    );
    expect(existsSync(join(registry.getProjectDirectory('PROJ-M20-A'), 'automations.json'))).toBe(
      true
    );
    expect(existsSync(join(registry.getProjectDirectory('PROJ-M20-B'), 'automations.json'))).toBe(
      false
    );

    expect(registry.list('PROJ-M20-A').map((item) => item.automation_id)).toEqual([
      inA.automation_id,
    ]);
    expect(registry.list('PROJ-M20-B')).toEqual([]);
    expect(registry.reuse('PROJ-M20-B', 'TC-M20-004')).toBeNull();

    const inB = generator.generate('TC-M20-004', discoveredSteps(), 'PROJ-M20-B');
    registry.register(inB);
    registry.approve(inB.automation_id);

    expect(registry.list('PROJ-M20-B').map((item) => item.automation_id)).toEqual([
      inB.automation_id,
    ]);
    expect(registry.reuse('PROJ-M20-A', 'TC-M20-004')?.automation_id).toBe(inA.automation_id);
    expect(registry.reuse('PROJ-M20-B', 'TC-M20-004')?.automation_id).toBe(inB.automation_id);
  });

  test('5. detección de automatizaciones obsoletas', () => {
    const affected = generator.generate('TC-M20-005', discoveredSteps(), 'PROJ-M20-A');
    const unaffected = generator.generate('TC-M20-006', discoveredSteps(), 'PROJ-M20-A');
    const otherProject = generator.generate('TC-M20-005', discoveredSteps(), 'PROJ-M20-B');

    for (const automation of [affected, unaffected, otherProject]) {
      registry.register(automation);
      registry.approve(automation.automation_id);
    }

    const marked = registry.detectObsolete('PROJ-M20-A', ['TC-M20-005']);
    expect(marked.map((item) => item.automation_id)).toEqual([affected.automation_id]);
    expect(registry.get(affected.automation_id)?.status).toBe('OBSOLETE');
    expect(registry.get(unaffected.automation_id)?.status).toBe('APPROVED');
    expect(registry.get(otherProject.automation_id)?.status).toBe('APPROVED');
    expect(registry.reuse('PROJ-M20-A', 'TC-M20-005')).toBeNull();
    expect(registry.detectObsolete('PROJ-M20-A', ['TC-M20-005'])).toEqual([]);

    const manual = generator.generate('TC-M20-007', discoveredSteps(), 'PROJ-M20-A');
    registry.register(manual);
    expect(registry.markObsolete(manual.automation_id).status).toBe('OBSOLETE');
    expect(registry.get(manual.automation_id)?.status).toBe('OBSOLETE');
    expect(() => registry.approve(manual.automation_id)).toThrow(/No se puede aprobar/);
  });
});
