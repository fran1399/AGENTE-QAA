/**
 * M-12 — Almacén persistente de memoria QA.
 *
 * Persiste información entre ejecuciones usando el sistema de archivos,
 * con aislamiento estricto por proyecto (hereda principio de M-10).
 * Registra decisiones, resultados, aprendizajes y errores con procedencia
 * y trazabilidad.
 *
 * NO EVIDENCE = NO CONFIRMED RESULT: toda entrada lleva evidence ids.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FailureClassification } from './memory-base.js';

/** Registro de memoria persistente. */
export interface MemoryRecord {
  id: string;
  project_id: string;
  session_id: string;
  type: 'DECISION' | 'RESULT' | 'LEARNING' | 'ERROR' | 'CONTEXT';
  content: Record<string, unknown>;
  evidence_ids: string[];
  source: string; // procedencia
  created_at: string;
  tags: string[];
}

/** Filtro de búsqueda en memoria. */
export interface MemoryQuery {
  type?: MemoryRecord['type'];
  tags?: string[];
  since?: string;
  limit?: number;
}

/**
 * Almacén de memoria basado en archivos JSON por proyecto.
 * Cada proyecto tiene su propio directorio (aislamiento M-10).
 */
export class PersistentMemoryStore {
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  private projectDir(projectId: string): string {
    const safe = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(this.rootDir, safe);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private filePath(projectId: string): string {
    return path.join(this.projectDir(projectId), 'memory.json');
  }

  /** Carga todos los registros de un proyecto. */
  private load(projectId: string): MemoryRecord[] {
    const file = this.filePath(projectId);
    if (!fs.existsSync(file)) return [];
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as MemoryRecord[];
    } catch {
      return [];
    }
  }

  /** Persiste todos los registros de un proyecto (escritura atómica). */
  private save(projectId: string, records: MemoryRecord[]): void {
    const file = this.filePath(projectId);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(records, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  /** Registra una entrada de memoria. */
  record(record: Omit<MemoryRecord, 'id' | 'created_at'>): MemoryRecord {
    const records = this.load(record.project_id);
    const complete: MemoryRecord = {
      ...record,
      id: `MEM-${Date.now()}-${records.length}`,
      created_at: new Date().toISOString(),
    };
    records.push(complete);
    this.save(record.project_id, records);
    return complete;
  }

  /** Recupera memoria relevante de un proyecto (aislamiento garantizado). */
  recall(projectId: string, query: MemoryQuery = {}): MemoryRecord[] {
    let records = this.load(projectId);
    if (query.type) records = records.filter((r) => r.type === query.type);
    if (query.since) records = records.filter((r) => r.created_at >= query.since!);
    if (query.tags && query.tags.length > 0) {
      records = records.filter((r) => query.tags!.some((t) => r.tags.includes(t)));
    }
    records.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return query.limit ? records.slice(0, query.limit) : records;
  }

  /** Actualiza un registro existente sin duplicarlo. */
  update(projectId: string, id: string, patch: Partial<MemoryRecord>): MemoryRecord | null {
    const records = this.load(projectId);
    const index = records.findIndex((r) => r.id === id);
    if (index < 0) return null;
    records[index] = { ...records[index], ...patch, id };
    this.save(projectId, records);
    return records[index];
  }

  /** Elimina un registro. */
  remove(projectId: string, id: string): boolean {
    const records = this.load(projectId);
    const filtered = records.filter((r) => r.id !== id);
    if (filtered.length === records.length) return false;
    this.save(projectId, filtered);
    return true;
  }

  /** Lista proyectos con memoria almacenada. */
  listProjects(): string[] {
    if (!fs.existsSync(this.rootDir)) return [];
    return fs.readdirSync(this.rootDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  }

  /** Cuenta registros por proyecto. */
  count(projectId: string): number {
    return this.load(projectId).length;
  }

  /** Registra un error con clasificación (FAIL ≠ APP_BUG). */
  recordError(
    projectId: string,
    sessionId: string,
    testCaseId: string,
    classification: FailureClassification,
    evidenceIds: string[],
    source: string
  ): MemoryRecord {
    return this.record({
      project_id: projectId,
      session_id: sessionId,
      type: 'ERROR',
      content: { test_case_id: testCaseId, classification },
      evidence_ids: evidenceIds,
      source,
      tags: ['failure', classification.toLowerCase()],
    });
  }
}
