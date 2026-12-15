// M-20 — Generación y validación de Automatizaciones Reutilizables.
//
// GENERATE transforma los pasos descubiertos/diseñados en una Automation en
// estado DRAFT. VALIDATE comprueba la integridad del modelo antes de que el
// registro permita aprobarla y ejecutarla sin intervención de IA.

import { randomUUID } from 'node:crypto';
import type {
  Automation,
  AutomationStep,
  AutomationValidationResult,
} from './automation-base.js';

function isNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const VALID_STATUSES = ['DRAFT', 'VALIDATED', 'APPROVED', 'OBSOLETE'] as const;

export class AutomationGenerator {
  /**
   * GENERATE: crea una automatización DRAFT a partir de los pasos provistos
   * por las fases DISCOVER/DESIGN. No inventa valores de negocio ni pasos:
   * conserva lo descubierto y solo asigna metadatos del ciclo de vida.
   */
  generate(testCaseId: string, discoveredSteps: AutomationStep[], projectId: string): Automation {
    if (!isNonEmpty(testCaseId)) {
      throw new Error('testCaseId es obligatorio');
    }
    if (!isNonEmpty(projectId)) {
      throw new Error('projectId es obligatorio');
    }
    if (!Array.isArray(discoveredSteps)) {
      throw new Error('discoveredSteps debe ser un arreglo');
    }

    const timestamp = new Date().toISOString();
    return {
      automation_id: `AUT-${randomUUID()}`,
      project_id: projectId,
      test_case_id: testCaseId,
      version: 1,
      // Copia superficial de cada paso: el generador no muta lo descubierto.
      steps: discoveredSteps.map((step) => ({ ...step })),
      status: 'DRAFT',
      created_at: timestamp,
      updated_at: timestamp,
      evidence_ids: [],
    };
  }

  /**
   * VALIDATE: verifica que los pasos tengan `action` y que no haya pasos
   * vacíos, además de la integridad básica del modelo. Nunca modifica la
   * automatización; devuelve todos los errores encontrados.
   */
  validate(automation: Automation): AutomationValidationResult {
    const errors: string[] = [];

    if (!automation || typeof automation !== 'object') {
      return { valid: false, errors: ['La automatización no es un objeto válido'] };
    }

    if (!isNonEmpty(automation.automation_id)) {
      errors.push('automation_id es obligatorio');
    }
    if (!isNonEmpty(automation.project_id)) {
      errors.push('project_id es obligatorio');
    }
    if (!isNonEmpty(automation.test_case_id)) {
      errors.push('test_case_id es obligatorio');
    }
    if (!Number.isInteger(automation.version) || automation.version < 1) {
      errors.push('version debe ser un entero mayor o igual a 1');
    }
    if (!VALID_STATUSES.includes(automation.status)) {
      errors.push(`status inválido: ${String(automation.status)}`);
    }
    if (!isNonEmpty(automation.created_at) || Number.isNaN(Date.parse(automation.created_at))) {
      errors.push('created_at debe ser una fecha ISO válida');
    }
    if (!isNonEmpty(automation.updated_at) || Number.isNaN(Date.parse(automation.updated_at))) {
      errors.push('updated_at debe ser una fecha ISO válida');
    }

    if (!Array.isArray(automation.evidence_ids)) {
      errors.push('evidence_ids debe ser un arreglo');
    } else {
      automation.evidence_ids.forEach((id, index) => {
        if (!isNonEmpty(id)) {
          errors.push(`evidence_ids[${index}] debe ser un identificador no vacío`);
        }
      });
    }

    if (!Array.isArray(automation.steps)) {
      errors.push('steps debe ser un arreglo');
    } else if (automation.steps.length === 0) {
      errors.push('La automatización no tiene pasos (steps vacío)');
    } else {
      automation.steps.forEach((step, index) => {
        const label = `Paso ${index + 1}`;
        if (step === null || typeof step !== 'object') {
          errors.push(`${label} vacío`);
          return;
        }
        if (!isNonEmpty(step.step_id)) {
          errors.push(`${label}: step_id es obligatorio`);
        }
        if (!isNonEmpty(step.action)) {
          errors.push(`${label}: action es obligatorio`);
        }
        if (step.locator !== undefined && !isNonEmpty(step.locator)) {
          errors.push(`${label}: locator, si se provee, debe ser no vacío`);
        }
        if (step.value !== undefined && typeof step.value !== 'string') {
          errors.push(`${label}: value debe ser un string`);
        }
      });
    }

    return { valid: errors.length === 0, errors };
  }
}
