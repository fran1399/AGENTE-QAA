// M-20 — Registro persistente de Automatizaciones Reutilizables.
//
// Persistencia en JSON con un directorio por proyecto (aislamiento M-10):
//   <root>/<project-segment>/automations.json
//
// Expone registro, consulta, aprobación, obsolescencia y reutilización de la
// última versión APPROVED. No depende de IA ni de servicios externos: una vez
// aprobada, el runner puede ejecutar la automatización repetidamente.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Automation } from './automation-base.js';

const STORE_FILE = 'automations.json';
const SCHEMA_VERSION = 1;
const DEFAULT_ROOT = 'automation/.automations';

interface AutomationStore {
  schema_version: number;
  project_id: string;
  automations: Automation[];
  updated_at: string;
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}

function defaultRoot(): string {
  return resolve(repoRoot(), DEFAULT_ROOT);
}

function now(): string {
  return new Date().toISOString();
}

/** Copia profunda simple: evita que el llamador mute el estado persistido. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Segmento de directorio derivado del project_id. Se añade un hash corto para
 * que dos IDs distintos nunca colisionen tras la sanitización (M-10).
 */
function projectSegment(projectId: string): string {
  const base =
    projectId.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 80) ||
    'project';
  const hash = createHash('sha256').update(projectId).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}

export class AutomationRegistry {
  private readonly rootDir: string;

  constructor(rootDir: string = defaultRoot()) {
    if (!isNonEmpty(rootDir)) {
      throw new Error('AutomationRegistry requiere un directorio raíz válido');
    }
    this.rootDir = resolve(rootDir);
  }

  /** Directorio aislado donde se persisten las automatizaciones del proyecto. */
  getProjectDirectory(projectId: string): string {
    if (!isNonEmpty(projectId)) {
      throw new Error('project_id es obligatorio');
    }
    return join(this.rootDir, projectSegment(projectId));
  }

  private storePath(projectId: string): string {
    return join(this.getProjectDirectory(projectId), STORE_FILE);
  }

  private emptyStore(projectId: string): AutomationStore {
    return {
      schema_version: SCHEMA_VERSION,
      project_id: projectId,
      automations: [],
      updated_at: now(),
    };
  }

  private readStoreFile(path: string): AutomationStore {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`No se pudo leer el registro de automatizaciones (${path}): ${detail}`);
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as AutomationStore).automations)
    ) {
      throw new Error(`Registro de automatizaciones inválido (${path})`);
    }
    return parsed as AutomationStore;
  }

  private loadStore(projectId: string): AutomationStore {
    const path = this.storePath(projectId);
    if (!existsSync(path)) {
      return this.emptyStore(projectId);
    }
    return this.readStoreFile(path);
  }

  private saveStore(projectId: string, store: AutomationStore): void {
    const dir = this.getProjectDirectory(projectId);
    mkdirSync(dir, { recursive: true });
    store.schema_version = SCHEMA_VERSION;
    store.project_id = projectId;
    store.updated_at = now();
    writeFileSync(join(dir, STORE_FILE), JSON.stringify(store, null, 2), 'utf8');
  }

  /** Todos los stores existentes, recorriendo los directorios de proyecto. */
  private allStores(): AutomationStore[] {
    if (!existsSync(this.rootDir)) {
      return [];
    }
    const stores: AutomationStore[] = [];
    for (const entry of readdirSync(this.rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const path = join(this.rootDir, entry.name, STORE_FILE);
      if (existsSync(path)) {
        stores.push(this.readStoreFile(path));
      }
    }
    return stores;
  }

  private findOwner(automationId: string): AutomationStore | null {
    for (const store of this.allStores()) {
      if (store.automations.some((a) => a.automation_id === automationId)) {
        return store;
      }
    }
    return null;
  }

  /** Registra una automatización. El ID debe ser único en todo el registro. */
  register(automation: Automation): Automation {
    if (!automation || !isNonEmpty(automation.automation_id)) {
      throw new Error('No se puede registrar una automatización sin automation_id');
    }
    if (!isNonEmpty(automation.project_id)) {
      throw new Error('No se puede registrar una automatización sin project_id');
    }
    if (!isNonEmpty(automation.test_case_id)) {
      throw new Error('No se puede registrar una automatización sin test_case_id');
    }
    if (!Array.isArray(automation.steps)) {
      throw new Error('No se puede registrar una automatización sin steps');
    }
    if (this.findOwner(automation.automation_id)) {
      throw new Error(`La automatización ya está registrada: ${automation.automation_id}`);
    }

    const stored = clone(automation);
    const store = this.loadStore(automation.project_id);
    store.automations.push(stored);
    this.saveStore(automation.project_id, store);
    return clone(stored);
  }

  /** Obtiene una automatización por ID (búsqueda global entre proyectos). */
  get(id: string): Automation | null {
    const store = this.findOwner(id);
    if (!store) {
      return null;
    }
    const found = store.automations.find((a) => a.automation_id === id);
    return found ? clone(found) : null;
  }

  /** Lista las automatizaciones de un proyecto (aislamiento M-10). */
  list(projectId: string): Automation[] {
    return this.loadStore(projectId).automations.map((a) => clone(a));
  }

  /** Aprueba una automatización DRAFT/VALIDATED para uso repetido por el runner. */
  approve(id: string): Automation {
    const store = this.findOwner(id);
    if (!store) {
      throw new Error(`Automatización no encontrada: ${id}`);
    }
    const automation = store.automations.find((a) => a.automation_id === id);
    if (!automation) {
      throw new Error(`Automatización no encontrada: ${id}`);
    }
    if (automation.status === 'APPROVED') {
      return clone(automation);
    }
    if (automation.status !== 'DRAFT' && automation.status !== 'VALIDATED') {
      throw new Error(`No se puede aprobar una automatización en estado ${automation.status}: ${id}`);
    }
    automation.status = 'APPROVED';
    automation.updated_at = now();
    this.saveStore(store.project_id, store);
    return clone(automation);
  }

  /** Marca una automatización como OBSOLETE. Idempotente. */
  markObsolete(id: string): Automation {
    const store = this.findOwner(id);
    if (!store) {
      throw new Error(`Automatización no encontrada: ${id}`);
    }
    const automation = store.automations.find((a) => a.automation_id === id);
    if (!automation) {
      throw new Error(`Automatización no encontrada: ${id}`);
    }
    if (automation.status !== 'OBSOLETE') {
      automation.status = 'OBSOLETE';
      automation.updated_at = now();
      this.saveStore(store.project_id, store);
    }
    return clone(automation);
  }

  /**
   * Marca como OBSOLETE las automatizaciones del proyecto cuyo test case
   * cambió. Solo afecta a las que aún no eran OBSOLETE.
   *
   * @returns las automatizaciones recién marcadas (vacío si no hubo cambios).
   */
  detectObsolete(projectId: string, changedTestCases: string[]): Automation[] {
    const changed = new Set(changedTestCases);
    if (changed.size === 0) {
      return [];
    }
    const store = this.loadStore(projectId);
    const marked: Automation[] = [];
    for (const automation of store.automations) {
      if (automation.status !== 'OBSOLETE' && changed.has(automation.test_case_id)) {
        automation.status = 'OBSOLETE';
        automation.updated_at = now();
        marked.push(clone(automation));
      }
    }
    if (marked.length > 0) {
      this.saveStore(projectId, store);
    }
    return marked;
  }

  /**
   * Reutilización sin IA: devuelve la última versión APPROVED del test case
   * dentro del proyecto, o `null` si no existe ninguna.
   */
  reuse(projectId: string, testCaseId: string): Automation | null {
    const candidates = this.loadStore(projectId)
      .automations.filter(
        (a) => a.test_case_id === testCaseId && a.status === 'APPROVED'
      )
      .sort(
        (a, b) =>
          b.version - a.version ||
          b.updated_at.localeCompare(a.updated_at) ||
          a.automation_id.localeCompare(b.automation_id)
      );
    return candidates.length > 0 ? clone(candidates[0]) : null;
  }
}
