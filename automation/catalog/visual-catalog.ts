/**
 * M-42.1 - Catalogo visual de aplicaciones y entornos por proyecto.
 * No duplica Test Cases ni el modelo de proyectos M-10: es la configuracion
 * operativa de aplicaciones objetivo y entornos para ejecutar QA.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type CatalogStatus = 'ACTIVE' | 'ARCHIVED' | 'INACTIVE';

export interface ApplicationRecord {
  application_id: string;
  project_id: string;
  name: string;
  description: string;
  base_url: string;
  status: 'ACTIVE' | 'ARCHIVED';
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export interface EnvironmentRecord {
  environment_id: string;
  project_id: string;
  application_id: string;
  name: string;
  base_url: string;
  status: 'ACTIVE' | 'INACTIVE';
  created_at: string;
  updated_at: string;
  updated_by: string;
}

interface CatalogState {
  schema_version: 1;
  project_id: string;
  applications: ApplicationRecord[];
  environments: EnvironmentRecord[];
  updated_at: string;
}

export class CatalogError extends Error {
  constructor(readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT', message: string, readonly status: number, readonly details?: unknown) {
    super(message); this.name = 'CatalogError';
  }
}

const SECRET_KEY = /token|secret|password|credential|api[_-]?key|private[_-]?key/i;

function validateUrl(value: string, field: string): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
    url.username = ''; url.password = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    throw new CatalogError('VALIDATION_ERROR', `${field} debe ser http(s) valido y sin credenciales`, 400, { field });
  }
}

export class VisualCatalogService {
  private readonly file: string;
  private readonly now: () => string;

  constructor(private readonly options: { rootDir: string; projectId: string; now?: () => string }) {
    const dir = resolve(options.rootDir);
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'catalog.json');
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): CatalogState {
    if (!existsSync(this.file)) {
      return { schema_version: 1, project_id: this.options.projectId, applications: [], environments: [], updated_at: this.now() };
    }
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as CatalogState;
      return {
        schema_version: 1, project_id: this.options.projectId,
        applications: Array.isArray(parsed.applications) ? parsed.applications : [],
        environments: Array.isArray(parsed.environments) ? parsed.environments : [],
        updated_at: parsed.updated_at ?? this.now(),
      };
    } catch {
      writeFileSync(`${this.file}.corrupt-${Date.now()}`, readFileSync(this.file));
      return { schema_version: 1, project_id: this.options.projectId, applications: [], environments: [], updated_at: this.now() };
    }
  }

  private write(state: CatalogState): void {
    state.updated_at = this.now();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.file); } catch { writeFileSync(this.file, readFileSync(temp)); }
  }

  list(): { project_id: string; applications: ApplicationRecord[]; environments: EnvironmentRecord[] } {
    const state = this.read();
    return { project_id: state.project_id, applications: state.applications, environments: state.environments };
  }

  getApplication(id: string): ApplicationRecord {
    const found = this.read().applications.find((a) => a.application_id === id);
    if (!found) throw new CatalogError('NOT_FOUND', `Aplicacion no encontrada: ${id}`, 404);
    return found;
  }

  getEnvironment(id: string): EnvironmentRecord {
    const found = this.read().environments.find((e) => e.environment_id === id);
    if (!found) throw new CatalogError('NOT_FOUND', `Entorno no encontrado: ${id}`, 404);
    return found;
  }

  upsertApplication(input: { application_id?: string; name: string; description?: string; base_url?: string }, actor: string): ApplicationRecord {
    if (!input.name || input.name.trim().length < 2) throw new CatalogError('VALIDATION_ERROR', 'name es obligatorio', 400);
    for (const key of Object.keys(input)) if (SECRET_KEY.test(key)) throw new CatalogError('VALIDATION_ERROR', 'No enviar secretos al catalogo', 400);
    const baseUrl = validateUrl(input.base_url ?? '', 'base_url');
    const state = this.read();
    const existing = input.application_id ? state.applications.find((a) => a.application_id === input.application_id) : undefined;
    if (input.application_id && !existing) throw new CatalogError('NOT_FOUND', `Aplicacion no encontrada: ${input.application_id}`, 404);
    if (state.applications.some((a) => a.name.toLowerCase() === input.name.trim().toLowerCase() && a.application_id !== existing?.application_id)) {
      throw new CatalogError('CONFLICT', 'Ya existe una aplicacion con ese nombre', 409);
    }
    if (existing) {
      existing.name = input.name.trim();
      existing.description = input.description ?? existing.description;
      existing.base_url = baseUrl;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: ApplicationRecord = {
      application_id: `APP-${randomUUID().slice(0, 10)}`,
      project_id: this.options.projectId,
      name: input.name.trim(),
      description: input.description ?? '',
      base_url: baseUrl,
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.applications.push(record);
    this.write(state);
    return record;
  }

  archiveApplication(id: string, actor: string): ApplicationRecord {
    const state = this.read();
    const app = state.applications.find((a) => a.application_id === id);
    if (!app) throw new CatalogError('NOT_FOUND', `Aplicacion no encontrada: ${id}`, 404);
    app.status = 'ARCHIVED';
    app.updated_at = this.now();
    app.updated_by = actor;
    for (const env of state.environments) if (env.application_id === id) env.status = 'INACTIVE';
    this.write(state);
    return app;
  }

  upsertEnvironment(input: { environment_id?: string; application_id: string; name: string; base_url?: string }, actor: string): EnvironmentRecord {
    if (!input.name || input.name.trim().length < 2) throw new CatalogError('VALIDATION_ERROR', 'name es obligatorio', 400);
    const state = this.read();
    const app = state.applications.find((a) => a.application_id === input.application_id);
    if (!app) throw new CatalogError('NOT_FOUND', `Aplicacion no encontrada: ${input.application_id}`, 404);
    if (app.status !== 'ACTIVE') throw new CatalogError('CONFLICT', 'Aplicacion archivada', 409);
    const baseUrl = validateUrl(input.base_url ?? '', 'base_url');
    const existing = input.environment_id ? state.environments.find((e) => e.environment_id === input.environment_id) : undefined;
    if (input.environment_id && !existing) throw new CatalogError('NOT_FOUND', `Entorno no encontrado: ${input.environment_id}`, 404);
    if (existing) {
      existing.name = input.name.trim();
      existing.application_id = input.application_id;
      existing.base_url = baseUrl;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: EnvironmentRecord = {
      environment_id: `ENV-${randomUUID().slice(0, 10)}`,
      project_id: this.options.projectId,
      application_id: input.application_id,
      name: input.name.trim(),
      base_url: baseUrl,
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.environments.push(record);
    this.write(state);
    return record;
  }

  toggleEnvironment(id: string, active: boolean, actor: string): EnvironmentRecord {
    const state = this.read();
    const env = state.environments.find((e) => e.environment_id === id);
    if (!env) throw new CatalogError('NOT_FOUND', `Entorno no encontrado: ${id}`, 404);
    env.status = active ? 'ACTIVE' : 'INACTIVE';
    env.updated_at = this.now();
    env.updated_by = actor;
    this.write(state);
    return env;
  }
}
