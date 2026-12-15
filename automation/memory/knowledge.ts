/**
 * M-19 — Base de Conocimiento Inteligente por Proyecto.
 *
 * Alimentada por M-12 (memoria) y M-10 (contexto de proyecto).
 * Registra conocimiento funcional y técnico con procedencia y estado:
 * CONFIRMED / INFERRED / PENDING_VALIDATION.
 *
 * Evita duplicar sistemas de memoria: reutiliza PersistentMemoryStore.
 */
import { PersistentMemoryStore } from './store.js';

/** Estado de confianza del conocimiento. */
export type KnowledgeStatus = 'CONFIRMED' | 'INFERRED' | 'PENDING_VALIDATION';

/** Categorías de conocimiento. */
export type KnowledgeCategory =
  | 'STRUCTURE'
  | 'ARCHITECTURE'
  | 'SCREEN'
  | 'ROUTE'
  | 'FORM'
  | 'COMPONENT'
  | 'API_ENDPOINT'
  | 'API_CONTRACT'
  | 'BUSINESS_RULE'
  | 'FLOW'
  | 'DEPENDENCY'
  | 'REQUIREMENT'
  | 'USER_STORY'
  | 'ACCEPTANCE_CRITERION'
  | 'TEST_CASE'
  | 'DEFECT'
  | 'DECISION'
  | 'LIMITATION';

/** Entrada de conocimiento. */
export interface KnowledgeEntry {
  id: string;
  project_id: string;
  category: KnowledgeCategory;
  key: string; // identificador único dentro de la categoría
  value: Record<string, unknown>;
  status: KnowledgeStatus;
  source: string; // procedencia
  evidence_ids: string[];
  related_test_cases: string[];
  created_at: string;
  updated_at: string;
}

/** Datos para registrar conocimiento. */
export interface KnowledgeInput {
  category: KnowledgeCategory;
  key: string;
  value: Record<string, unknown>;
  status: KnowledgeStatus;
  source: string;
  evidence_ids?: string[];
  related_test_cases?: string[];
}

/** Resultado de consulta de conocimiento. */
export interface KnowledgeQueryResult {
  entries: KnowledgeEntry[];
  missing_information: string[];
  project_id: string;
}

/**
 * Base de conocimiento progresiva por proyecto.
 * Construida sobre la memoria persistente (sin sistemas paralelos).
 */
export class ProjectKnowledgeBase {
  private readonly store: PersistentMemoryStore;
  private readonly cache: Map<string, KnowledgeEntry[]> = new Map();

  constructor(store: PersistentMemoryStore) {
    this.store = store;
  }

  private key(projectId: string): string {
    return projectId;
  }

  /** Carga entradas desde memoria persistente. */
  private load(projectId: string): KnowledgeEntry[] {
    const cached = this.cache.get(this.key(projectId));
    if (cached) return cached;
    const records = this.store.recall(projectId, { type: 'CONTEXT', limit: 1000 });
    const entries = records
      .filter((r) => r.content && (r.content as Record<string, unknown>).knowledge_category)
      .map((r) => this.fromRecord(r));
    this.cache.set(this.key(projectId), entries);
    return entries;
  }

  private fromRecord(record: {
    id: string;
    project_id: string;
    content: Record<string, unknown>;
    source: string;
    evidence_ids: string[];
    created_at: string;
  }): KnowledgeEntry {
    const c = record.content;
    return {
      id: record.id,
      project_id: record.project_id,
      category: c.knowledge_category as KnowledgeCategory,
      key: c.knowledge_key as string,
      value: (c.knowledge_value as Record<string, unknown>) ?? {},
      status: c.knowledge_status as KnowledgeStatus,
      source: record.source,
      evidence_ids: record.evidence_ids,
      related_test_cases: (c.related_test_cases as string[]) ?? [],
      created_at: record.created_at,
      updated_at: record.created_at,
    };
  }

  /** Incorpora o actualiza conocimiento (sin duplicados). */
  learn(projectId: string, input: KnowledgeInput): KnowledgeEntry {
    const existing = this.load(projectId).find(
      (e) => e.category === input.category && e.key === input.key
    );

    if (existing) {
      const updated = this.store.update(projectId, existing.id, {
        content: {
          knowledge_category: input.category,
          knowledge_key: input.key,
          knowledge_value: input.value,
          knowledge_status: input.status,
          related_test_cases: input.related_test_cases ?? existing.related_test_cases,
        },
        evidence_ids: input.evidence_ids ?? existing.evidence_ids,
        source: input.source,
      });
      this.cache.delete(this.key(projectId));
      return updated ? this.fromRecord(updated) : existing;
    }

    const record = this.store.record({
      project_id: projectId,
      session_id: 'knowledge',
      type: 'CONTEXT',
      content: {
        knowledge_category: input.category,
        knowledge_key: input.key,
        knowledge_value: input.value,
        knowledge_status: input.status,
        related_test_cases: input.related_test_cases ?? [],
      },
      evidence_ids: input.evidence_ids ?? [],
      source: input.source,
      tags: ['knowledge', input.category.toLowerCase()],
    });
    this.cache.delete(this.key(projectId));
    return this.fromRecord(record);
  }

  /** Recupera conocimiento relevante para una misión QA. */
  recall(projectId: string, categories?: KnowledgeCategory[]): KnowledgeQueryResult {
    const entries = this.load(projectId).filter(
      (e) => !categories || categories.includes(e.category)
    );

    // Identificar información faltante (categorías críticas sin entradas)
    const present = new Set(entries.map((e) => e.category));
    const critical: KnowledgeCategory[] = ['STRUCTURE', 'SCREEN', 'API_ENDPOINT', 'TEST_CASE'];
    const missing = critical.filter((c) => !present.has(c));

    return { entries, missing_information: missing, project_id: projectId };
  }

  /** Obtiene conocimiento confirmado (evidencia suficiente). */
  getConfirmed(projectId: string): KnowledgeEntry[] {
    return this.load(projectId).filter((e) => e.status === 'CONFIRMED');
  }

  /** Detecta información desactualizada o contradictoria. */
  detectConflicts(projectId: string): Array<{ key: string; statuses: KnowledgeStatus[] }> {
    const grouped = new Map<string, Set<KnowledgeStatus>>();
    for (const entry of this.load(projectId)) {
      const k = `${entry.category}:${entry.key}`;
      const s = grouped.get(k) ?? new Set();
      s.add(entry.status);
      grouped.set(k, s);
    }
    const conflicts: Array<{ key: string; statuses: KnowledgeStatus[] }> = [];
    for (const [key, statuses] of grouped) {
      if (statuses.size > 1) conflicts.push({ key, statuses: Array.from(statuses) });
    }
    return conflicts;
  }

  /** Lista conocimiento pendiente de validación. */
  getPendingValidation(projectId: string): KnowledgeEntry[] {
    return this.load(projectId).filter((e) => e.status === 'PENDING_VALIDATION');
  }
}
