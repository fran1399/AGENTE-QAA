// M-24 — Diagnóstico Inteligente de Fallos (motor determinista, evidence-first).
//
// El motor NO ejecuta tests, NO crea incidencias y NO inventa datos: sólo
// interpreta evidencia ya capturada. Un FAIL por sí solo jamás se confirma
// como APP_BUG; se requieren captura + traza + log, reproducibilidad y un
// cambio reciente para proponer APP_DEFECT.

import { FailureClassification } from '../memory/memory-base.js';
import type { ExecutionHistoryEntry } from '../memory/memory-base.js';
import type {
  DiagnosisCategory,
  DiagnosisInput,
  DiagnosisResult,
  FailureEvidence,
} from './diagnosis-base.js';

const INFRASTRUCTURE_PATTERN =
  /(timeout|timed\s*out|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|network|dns|connection\s+refused|socket\s+hang\s+up)/i;

const AUTH_PATTERN =
  /(401|403|unauthorized|forbidden|not\s+authorized|access\s+denied|sin\s+permisos|permiso\s+denegado)/i;

const TEST_DATA_PATTERN =
  /\b(test[\s_-]?data|testdata|fixture[s]?|dataset|data|invalid\s+data|missing\s+data|datos\s+inválidos|datos\s+iniciales)\b/i;

/** Toda acción propuesta que crea o modifica una incidencia externa necesita humano. */
const APPROVAL_NOTE =
  'No crear ni modificar incidencias externas sin aprobación humana: el diagnóstico es sólo lectura y no abre tickets por sí mismo.';

const NO_EVIDENCE_NOTE =
  'NO EVIDENCE = NO CONFIRMED RESULT: no se aportaron evidencia, historial, cambios recientes ni mensaje de error verificables.';

export class FailureDiagnoser {
  /**
   * Diagnostica un fallo usando únicamente los datos controlados recibidos.
   * El historial se reduce al proyecto del input (aislamiento M-10).
   */
  diagnose(input: DiagnosisInput): DiagnosisResult {
    const scopedHistory = this.scopeHistory(input);
    const evidence = input.evidence;
    const types = new Set<FailureEvidence['type']>(evidence.map((item) => item.type));
    const errorMessage = input.error_message ?? '';
    const used = (extra: string[] = []): string[] =>
      this.evidenceUsed(input, scopedHistory, extra);

    const hasAnyEvidence =
      evidence.length > 0 ||
      scopedHistory.length > 0 ||
      input.recent_changes.length > 0 ||
      errorMessage.trim().length > 0;

    if (!hasAnyEvidence) {
      return this.build(
        'INCONCLUSIVE',
        0.2,
        NO_EVIDENCE_NOTE,
        used(),
        ['No existe material suficiente para distinguir un defecto de aplicación de un problema de datos, entorno o automatización.'],
        ['Solicitar captura, log y traza del fallo antes de clasificarlo.', 'No abrir incidencias: el diagnóstico no puede confirmar nada sin evidencia.']
      );
    }

    // 1. Infraestructura: precedencia sobre datos, intermitencia y defecto.
    if (INFRASTRUCTURE_PATTERN.test(errorMessage)) {
      const strong = types.has('LOG') || types.has('TRACE');
      return this.build(
        'INFRASTRUCTURE',
        strong ? 0.9 : 0.6,
        strong
          ? 'El mensaje de error describe un fallo de red/timeout y existe LOG o TRACE que lo corrobora; el patrón apunta a infraestructura, no a la aplicación.'
          : 'El mensaje de error describe un fallo de red/timeout, pero no hay LOG ni TRACE que lo corroboren; la conclusión es provisional.',
        used(strong ? [] : ['ERROR_MESSAGE']),
        ['Caída o lentitud del servicio remoto.', 'Resolución DNS o conectividad interrumpida.'],
        ['Verificar disponibilidad del endpoint y reintentar en entorno controlado.', 'Adjuntar LOG/TRACE completo para elevar la confianza.']
      );
    }

    // 2. Autenticación / permisos.
    if (AUTH_PATTERN.test(errorMessage)) {
      return this.build(
        'AUTH_PERMISSION',
        0.9,
        'El mensaje contiene 401/403 o unauthorized/forbidden: la condición necesaria (credenciales o permisos válidos) no está disponible; FAIL ≠ APP_BUG.',
        used(['ERROR_MESSAGE']),
        ['Credenciales ausentes, expiradas o inválidas.', 'Permisos insuficientes para el recurso solicitado.'],
        ['Verificar credenciales vigentes con el dueño del entorno (nunca inventarlas).', 'Corregir permisos y repetir el caso antes de clasificarlo como defecto.']
      );
    }

    // 3. Datos de prueba inválidos, inexistentes oAgotados.
    if (this.hasTestDataSignal(input, errorMessage)) {
      return this.build(
        'TEST_DATA',
        0.8,
        'La evidencia o el mensaje señalan datos/fixture inválidos: el resultado está condicionado por los datos de prueba, no por un defecto de la aplicación.',
        used(),
        ['Fixture ausente o mal formado.', 'Datos expirados, consumidos o no válidos para el caso.'],
        ['Validar y regenerar los datos de prueba con valores autorizados.', 'Volver a ejecutar con datos controlados antes de abrir una incidencia.']
      );
    }

    // 4. Patrón intermitente: se evalúa ANTES que APP_DEFECT para no culpar a la app.
    if (this.isIntermittent(scopedHistory)) {
      return this.build(
        'INTERMITTENT',
        0.75,
        'El historial muestra éxitos y fallos alternados con una tasa intermedia: es un patrón intermitente, por lo que NO se clasifica como APP_BUG.',
        used(),
        ['Inestabilidad de entorno o de sincronización.', 'Condición de carrera en la automatización.'],
        ['Monitorizar el caso y repetir ejecuciones controladas.', 'Revisar esperas explícitas y estados previos del entorno.']
      );
    }

    // 5. Defecto de aplicación: exige evidencia fuerte + reproducibilidad + cambio.
    if (
      types.has('SCREENSHOT') &&
      types.has('TRACE') &&
      types.has('LOG') &&
      this.isReproducible(scopedHistory) &&
      input.recent_changes.length > 0
    ) {
      const causes = [
        ...input.recent_changes.map((change) => `Cambio reciente sospechoso: ${change}`),
        'Posible regresión introducida por el cambio reciente.',
      ];
      return this.build(
        'APP_DEFECT',
        0.8,
        `Con SCREENSHOT, TRACE y LOG, ${scopedHistory.length} ejecución(es) fallida(s) consecutiva(s) (tasa de éxito 0) y un cambio reciente, el fallo es reproducible y la hipótesis de defecto de aplicación es la mejor sustentada; sigue siendo una conclusión de confianza MEDIA-ALTA, no una incidencia creada.`,
        used([...input.recent_changes]),
        causes,
        ['Reproducir manualmente con la captura y la traza adjuntas.', 'Proponer una incidencia en el sistema externo; requiere aprobación humana.']
      );
    }

    // 6. Por defecto: no hay base suficiente para afirmar una causa.
    return this.build(
      'INCONCLUSIVE',
      0.35,
      'Hay algún indicio, pero la evidencia no permite distinguir entre defecto, datos, entorno o automatización; FAIL ≠ APP_BUG y no se confirma ninguna causa.',
      used(),
      ['Causa no determinada con la evidencia disponible.'],
      ['Capturar SCREENSHOT, TRACE y LOG adicionales.', 'No abrir incidencia hasta contar con evidencia suficiente.']
    );
  }

  /** Mapea la categoría diagnóstica a la clasificación QA canónica. */
  classify(result: DiagnosisResult): FailureClassification {
    const category = result.category;
    if (category === 'APP_DEFECT') {
      const hasEvidence = Array.isArray(result.evidence_used) && result.evidence_used.length > 0;
      return hasEvidence ? FailureClassification.APP_BUG : FailureClassification.INSUFFICIENT_EVIDENCE;
    }
    switch (category) {
      case 'TEST_DATA':
        return FailureClassification.TEST_DATA;
      case 'INFRASTRUCTURE':
      case 'AUTOMATION_ERROR':
      case 'INTERMITTENT':
        return FailureClassification.TEST_INFRASTRUCTURE;
      case 'AUTH_PERMISSION':
      case 'CONFIGURATION':
        return FailureClassification.BLOCKED;
      case 'INCONCLUSIVE':
      default:
        return FailureClassification.INSUFFICIENT_EVIDENCE;
    }
  }

  /**
   * Evalúa una ACCIÓN propuesta, no un diagnóstico. Sólo las acciones que
   * crean o modifican una incidencia externa requieren aprobación humana.
   */
  requiresApprovalForAction(action: string): boolean {
    const createsOrModifies = /(crear|crea|creaci[oó]n|modificar|modifica|actualizar|actualiza|editar|abrir|cerrar|create|update|modify|open|close)/i;
    const incident = /(incidencia|incidencias|issue|ticket|jira|external\s+incident)/i;
    return (createsOrModifies.test(action) && incident.test(action)) ||
      (incident.test(action) && createsOrModifies.test(action));
  }

  /** Filtra el historial al proyecto del input: nunca se usa historia de otro proyecto. */
  private scopeHistory(input: DiagnosisInput): ExecutionHistoryEntry[] {
    return input.history.filter((entry) => {
      const project = entry.context_snapshot?.project_id;
      if (typeof project === 'string' && project.trim().length > 0) {
        return project === input.project_id;
      }
      return true;
    });
  }

  private evidenceUsed(
    input: DiagnosisInput,
    scopedHistory: ExecutionHistoryEntry[],
    extra: string[]
  ): string[] {
    const ids = input.evidence.map((item) => item.id);
    for (const entry of scopedHistory) {
      ids.push(...entry.evidence_ids);
    }
    ids.push(...extra);
    return [...new Set(ids.filter((id) => id.trim().length > 0))];
  }

  private hasTestDataSignal(input: DiagnosisInput, errorMessage: string): boolean {
    if (TEST_DATA_PATTERN.test(errorMessage)) return true;
    if (TEST_DATA_PATTERN.test(input.observed)) return true;
    return input.evidence.some((item) =>
      TEST_DATA_PATTERN.test(`${item.id} ${item.summary} ${item.type}`)
    );
  }

  /** Alternancia success/failure con tasa de éxito entre 0.2 y 0.8. */
  private isIntermittent(history: ExecutionHistoryEntry[]): boolean {
    if (history.length < 3) return false;
    const ordered = [...history].sort((a, b) => a.executed_at.localeCompare(b.executed_at));
    const successes = ordered.filter((entry) => entry.success === true).length;
    const rate = successes / ordered.length;
    if (rate < 0.2 || rate > 0.8) return false;
    let transitions = 0;
    for (let index = 1; index < ordered.length; index += 1) {
      if (ordered[index].success !== ordered[index - 1].success) transitions += 1;
    }
    return transitions / (ordered.length - 1) >= 0.66;
  }

  /** Reproducible: todas las ejecuciones del ámbito fallaron (tasa de éxito 0). */
  private isReproducible(history: ExecutionHistoryEntry[]): boolean {
    return history.length > 0 && history.every((entry) => entry.success === false);
  }

  private build(
    category: DiagnosisCategory,
    confidence: number,
    explanation: string,
    evidenceUsed: string[],
    possibleCauses: string[],
    nextSteps: string[]
  ): DiagnosisResult {
    const result: DiagnosisResult = {
      category,
      classification: FailureClassification.INSUFFICIENT_EVIDENCE,
      confidence,
      explanation,
      evidence_used: evidenceUsed,
      possible_causes: possibleCauses,
      next_steps: [...nextSteps, APPROVAL_NOTE],
      requires_human_approval: false,
    };
    result.classification = this.classify(result);
    return result;
  }
}
