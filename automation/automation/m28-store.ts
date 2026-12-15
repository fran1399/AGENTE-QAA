// M-28 — Project-isolated store for automation intelligence artifacts.
//
// Stores opportunities, designs, artifacts, validations, executions,
// maintenance records and recommendations. JSON persistence per project,
// following the same isolation pattern as M-20/M-21 stores.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AutomationArtifact,
  AutomationDesign,
  AutomationExecutionRecord,
  AutomationMaintenance,
  AutomationOpportunity,
  AutomationRecommendation,
  AutomationValidation,
  M28ProjectState,
} from './m28-contracts.js';

const STORE_FILE = 'm28-automation-intelligence.json';
const SCHEMA_VERSION = 1;
const DEFAULT_ROOT = 'automation/.automation-intelligence';

interface StoreFile extends M28ProjectState {
  schema_version: number;
  project_id: string;
  updated_at: string;
}

function repoRoot(): string {
  return resolve(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
}
function defaultRoot(): string { return resolve(repoRoot(), DEFAULT_ROOT); }
function now(): string { return new Date().toISOString(); }
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
function isNonEmpty(v: unknown): v is string { return typeof v === 'string' && v.trim().length > 0; }
function projectSegment(projectId: string): string {
  const base = projectId.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 80) || 'project';
  const hash = createHash('sha256').update(projectId).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}

function empty(projectId: string): StoreFile {
  return {
    schema_version: SCHEMA_VERSION,
    project_id: projectId,
    opportunities: [],
    designs: [],
    artifacts: [],
    validations: [],
    executions: [],
    maintenance: [],
    recommendations: [],
    updated_at: now(),
  };
}

export class M28AutomationStore {
  private readonly rootDir: string;
  constructor(rootDir: string = defaultRoot()) {
    if (!isNonEmpty(rootDir)) throw new Error('M28AutomationStore requiere rootDir válido');
    this.rootDir = resolve(rootDir);
  }

  getProjectDirectory(projectId: string): string {
    if (!isNonEmpty(projectId)) throw new Error('project_id es obligatorio');
    return join(this.rootDir, projectSegment(projectId));
  }
  private storePath(projectId: string): string { return join(this.getProjectDirectory(projectId), STORE_FILE); }

  private read(projectId: string): StoreFile {
    const path = this.storePath(projectId);
    if (!existsSync(path)) return empty(projectId);
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(path, 'utf8')); }
    catch (e) { throw new Error(`No se pudo leer store M-28 (${path}): ${e instanceof Error ? e.message : String(e)}`); }
    if (!parsed || typeof parsed !== 'object') throw new Error(`Store M-28 inválido (${path})`);
    const p = parsed as Partial<StoreFile>;
    return {
      ...empty(projectId),
      ...p,
      project_id: projectId,
      opportunities: Array.isArray(p.opportunities) ? p.opportunities : [],
      designs: Array.isArray(p.designs) ? p.designs : [],
      artifacts: Array.isArray(p.artifacts) ? p.artifacts : [],
      validations: Array.isArray(p.validations) ? p.validations : [],
      executions: Array.isArray(p.executions) ? p.executions : [],
      maintenance: Array.isArray(p.maintenance) ? p.maintenance : [],
      recommendations: Array.isArray(p.recommendations) ? p.recommendations : [],
    };
  }

  private write(projectId: string, store: StoreFile): void {
    const dir = this.getProjectDirectory(projectId);
    mkdirSync(dir, { recursive: true });
    store.schema_version = SCHEMA_VERSION;
    store.project_id = projectId;
    store.updated_at = now();
    writeFileSync(this.storePath(projectId), JSON.stringify(store, null, 2), 'utf8');
  }

  getState(projectId: string): M28ProjectState {
    const s = this.read(projectId);
    return clone({
      opportunities: s.opportunities, designs: s.designs, artifacts: s.artifacts,
      validations: s.validations, executions: s.executions, maintenance: s.maintenance,
      recommendations: s.recommendations,
    });
  }

  saveOpportunity(projectId: string, item: AutomationOpportunity): AutomationOpportunity {
    const s = this.read(projectId);
    const idx = s.opportunities.findIndex((o) => o.opportunity_id === item.opportunity_id);
    if (idx >= 0) s.opportunities[idx] = clone(item); else s.opportunities.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveDesign(projectId: string, item: AutomationDesign): AutomationDesign {
    const s = this.read(projectId);
    const idx = s.designs.findIndex((o) => o.design_id === item.design_id);
    if (idx >= 0) s.designs[idx] = clone(item); else s.designs.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveArtifact(projectId: string, item: AutomationArtifact): AutomationArtifact {
    const s = this.read(projectId);
    const idx = s.artifacts.findIndex((o) => o.automation_id === item.automation_id && o.version === item.version);
    if (idx >= 0) s.artifacts[idx] = clone(item); else s.artifacts.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveValidation(projectId: string, item: AutomationValidation): AutomationValidation {
    const s = this.read(projectId);
    const idx = s.validations.findIndex((o) => o.validation_id === item.validation_id);
    if (idx >= 0) s.validations[idx] = clone(item); else s.validations.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveExecution(projectId: string, item: AutomationExecutionRecord): AutomationExecutionRecord {
    const s = this.read(projectId);
    const idx = s.executions.findIndex((o) => o.execution_id === item.execution_id);
    if (idx >= 0) s.executions[idx] = clone(item); else s.executions.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveMaintenance(projectId: string, item: AutomationMaintenance): AutomationMaintenance {
    const s = this.read(projectId);
    const idx = s.maintenance.findIndex((o) => o.maintenance_id === item.maintenance_id);
    if (idx >= 0) s.maintenance[idx] = clone(item); else s.maintenance.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }
  saveRecommendation(projectId: string, item: AutomationRecommendation): AutomationRecommendation {
    const s = this.read(projectId);
    const idx = s.recommendations.findIndex((o) => o.recommendation_id === item.recommendation_id);
    if (idx >= 0) s.recommendations[idx] = clone(item); else s.recommendations.push(clone(item));
    this.write(projectId, s);
    return clone(item);
  }

  listOpportunities(projectId: string): AutomationOpportunity[] { return clone(this.read(projectId).opportunities); }
  listDesigns(projectId: string): AutomationDesign[] { return clone(this.read(projectId).designs); }
  listArtifacts(projectId: string): AutomationArtifact[] { return clone(this.read(projectId).artifacts); }
  listValidations(projectId: string): AutomationValidation[] { return clone(this.read(projectId).validations); }
  listExecutions(projectId: string): AutomationExecutionRecord[] { return clone(this.read(projectId).executions); }
  listMaintenance(projectId: string): AutomationMaintenance[] { return clone(this.read(projectId).maintenance); }
  listRecommendations(projectId: string): AutomationRecommendation[] { return clone(this.read(projectId).recommendations); }

  getArtifact(projectId: string, automationId: string, version?: number): AutomationArtifact | null {
    const items = this.read(projectId).artifacts.filter((a) => a.automation_id === automationId);
    if (items.length === 0) return null;
    if (version !== undefined) return clone(items.find((a) => a.version === version) ?? null);
    items.sort((a, b) => b.version - a.version || b.updated_at.localeCompare(a.updated_at));
    return clone(items[0]);
  }

  /** Finds latest artifact by test_case_id (any state, caller decides). */
  findByTestCase(projectId: string, testCaseId: string): AutomationArtifact[] {
    return clone(this.read(projectId).artifacts.filter((a) => a.test_case_ids.includes(testCaseId)));
  }
}
