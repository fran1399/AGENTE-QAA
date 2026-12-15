/**
 * M-12 / M-18 / M-21 — Memoria Inteligente y Motor de Inteligencia QA.
 *
 * Exporta todas las clases y funciones del módulo de memoria:
 * - Historial de ejecuciones por proyecto (M-10 integration)
 * - Sistema EVALS de evaluación de agentes (M-18)
 * - Detección de flakiness y zonas de riesgo
 * - Priorización inteligente con justificación
 * - Persistencia entre ejecuciones
 */
export * from './memory-base.js';
export * from './evals.js';
export * from './history.js';
export * from './flakiness.js';
export * from './risk.js';
export * from './prioritization.js';
export * from './store.js';
export * from './knowledge.js';

import type { MemoryContext, ExecutionHistoryEntry, AgentEvals as BaseAgentEvals } from './memory-base.js';

/** Contexto completo de memoria para un proyecto. */
export interface FullMemoryContext extends MemoryContext {
  executionHistory: ExecutionHistoryEntry[];
  agentEvaluations: Map<string, BaseAgentEvals>;
  riskZones: import('./risk.js').RiskZone[];
  testPriorities: import('./prioritization.js').TestPriorityScore[];
}
