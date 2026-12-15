/**
 * M-12 — Historial de Ejecuciones por Proyecto.
 *
 * Mantiene registro completo de todas las ejecuciones de test cases,
 * con clasificación de fallos, evidencias y metadatos de contexto.
 * Permite recuperación de contexto entre sesiones y análisis de patrones.
 */
import { 
  MemoryContext, 
  MemoryResult, 
  ExecutionHistoryEntry, 
  FailureClassification,
  AgentEvals 
} from './memory-base.js';

/** 
 * Almacenamiento en memoria para historial de ejecuciones (persistiría en producción). */
export class ProjectExecutionHistory {
  private history: ExecutionHistoryEntry[] = [];
  private projectContexts: Map<string, MemoryContext> = new Map();

  /**
   * Registra una nueva ejecución de test case.
   */
  recordExecution(entry: ExecutionHistoryEntry): void {
    this.history.push(entry);
    // Mantener historial limitado
    if (this.history.length > 1000) {
      this.history = this.history.slice(-500);
    }
  }

  /**
   * Obtiene el historial de ejecuciones para un proyecto.
   */
  getHistoryByProject(projectId: string): ExecutionHistoryEntry[] {
    return this.history.filter(
      entry => entry.context_snapshot?.project_id === projectId || 
               (this.projectContexts.get(projectId)?.project_id === projectId)
    );
  }

  /**
   * Obtiene el historial global.
   */
  getGlobalHistory(): ExecutionHistoryEntry[] {
    return this.history;
  }

  /**
   * Establece el contexto de proyecto actual.
   */
  setProjectContext(context: MemoryContext): void {
    this.projectContexts.set(context.project_id || 'unknown', context);
  }

  /**
   * Obtiene el contexto de proyecto actual.
   */
  getProjectContext(projectId: string): MemoryContext | undefined {
    return this.projectContexts.get(projectId);
  }

  /**
   * Obtiene ejecuciones exitosas para un test case (útil para análisis de patrones).
   */
  getSuccessfulExecutions(testCaseId: string): ExecutionHistoryEntry[] {
    return this.history.filter(
      e => e.test_case_id === testCaseId && e.success === true
    );
  }

  /**
   * Obtiene ejecuciones fallidas para un test case.
   */
  getFailedExecutions(testCaseId: string): ExecutionHistoryEntry[] {
    return this.history.filter(
      e => e.test_case_id === testCaseId && e.success === false
    );
  }

  /**
   * Obtiene la tasa de éxito para un test case.
   */
  getSuccessRate(testCaseId: string): number {
    const total = this.history.filter(e => e.test_case_id === testCaseId).length;
    if (total === 0) return 0;
    const successful = this.history.filter(
      e => e.test_case_id === testCaseId && e.success === true
    ).length;
    return successful / total;
  }

  /**
   * Identifica fallos recurrentes (mínimo 3 observaciones).
   */
  identifyRecurrentFailures(minimumOccurrences: number = 3): Array<{
    test_case_id: string;
    classification: FailureClassification;
    times_observed: number;
    success_rate: number;
    last_observed: string;
  }> {
    const failures: Map<string, { classification: FailureClassification; count: number; lastObserved: string }> = new Map();

    for (const entry of this.history) {
      if (entry.success === false && entry.failure_classification) {
        const existing = failures.get(entry.test_case_id);
        if (existing) {
          existing.count++;
          if (entry.executed_at > existing.lastObserved) {
            existing.lastObserved = entry.executed_at;
          }
        } else {
          failures.set(entry.test_case_id, {
            classification: entry.failure_classification,
            count: 1,
            lastObserved: entry.executed_at,
          });
        }
      }
    }

    // Filtrar por mínimo de ocurrencias
    const recurrent: Array<{
      test_case_id: string;
      classification: FailureClassification;
      times_observed: number;
      success_rate: number;
      last_observed: string;
    }> = [];

    for (const [testCaseId, data] of failures) {
      if (data.count >= minimumOccurrences) {
        const successRate = this.getSuccessRate(testCaseId);
        recurrent.push({
          test_case_id: testCaseId,
          classification: data.classification,
          times_observed: data.count,
          success_rate: successRate,
          last_observed: data.lastObserved,
        });
      }
    }

    return recurrent;
  }

  /**
   * Obtiene el historial de un agente específico (si está registrado en contexto).
   */
  getAgentExecutionHistory(agentId: string, projectId?: string): ExecutionHistoryEntry[] {
    return this.history.filter(
      e => {
        const matchesProject = projectId 
          ? (e.context_snapshot?.project_id === projectId || 
             this.projectContexts.get(projectId)?.project_id === projectId)
          : true;
        // Note: agente ID no está directamente en la entrada, 
        // pero se podría agregar via context_snapshot
        return matchesProject;
      }
    );
  }
}