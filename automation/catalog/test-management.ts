/**
 * M-42.3 - Gestion visual de suites y casos de prueba por proyecto.
 *
 * No duplica el runner M-27 ni el modelo de ejecuciones M-30: persiste la
 * definicion visual (suite/caso) en el data root del proyecto y materializa,
 * al ejecutar, el manifest compatible con el runner existente
 * ({ suite_id, app, platform, adapter, requirements.need, test_cases[{ test_case_id,
 * title, spec, test_name, expected_result }] }).
 *
 * Un caso solo es EJECUTABLE si referencia un spec real del repositorio y el
 * titulo exacto de un test de Playwright (`spec` + `test_name`). Los casos sin
 * ese binding son documentales/manuales: se gestionan, pero la ejecucion los
 * excluye o los rechaza, nunca los simula.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import { CatalogError, type EnvironmentRecord, type VisualCatalogService } from './visual-catalog.js';

export type TestManagementStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type TestCasePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type TestCaseType = 'FUNCTIONAL' | 'E2E' | 'API' | 'VISUAL' | 'ACCESSIBILITY' | 'SMOKE' | 'REGRESSION' | 'MANUAL' | 'EXPLORATORY' | 'PERFORMANCE' | 'SECURITY';

export const TEST_CASE_PRIORITIES: TestCasePriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const TEST_CASE_TYPES: TestCaseType[] = ['FUNCTIONAL', 'E2E', 'API', 'VISUAL', 'ACCESSIBILITY', 'SMOKE', 'REGRESSION', 'MANUAL', 'EXPLORATORY', 'PERFORMANCE', 'SECURITY'];

export interface TestSuiteRecord {
  suite_id: string;
  project_id: string;
  name: string;
  description: string;
  application_id: string;
  environment_id: string;
  status: TestManagementStatus;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export interface TestCaseStep {
  order: number;
  description: string;
  expected_result?: string;
}

export interface TestCaseRecord {
  test_case_id: string;
  project_id: string;
  suite_id: string;
  name: string;
  description: string;
  objective: string;
  preconditions: string;
  steps: TestCaseStep[];
  expected_result: string;
  priority: TestCasePriority;
  type: TestCaseType;
  tags: string[];
  status: TestManagementStatus;
  /** Binding ejecutable con M-27 (vacio = caso documental/manual). */
  spec: string;
  test_name: string;
  /** M-44: responsable asignado (subject) o vacio. */
  assigned_to: string;
  /** M-44: casos de los que este depende (mismo proyecto); metadato de planificacion. */
  depends_on: string[];
  order: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

/** M-44: plan de prueba que organiza suites (sin duplicarlas). */
export interface TestPlanRecord {
  plan_id: string;
  project_id: string;
  name: string;
  description: string;
  objective: string;
  suite_ids: string[];
  status: TestManagementStatus;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

/** M-44: plantilla reutilizable de caso (blueprint); aplicar crea un caso real. */
export interface TestTemplateRecord {
  template_id: string;
  project_id: string;
  name: string;
  description: string;
  blueprint: {
    name: string;
    objective: string;
    preconditions: string;
    steps: TestCaseStep[];
    expected_result: string;
    priority: TestCasePriority;
    type: TestCaseType;
    tags: string[];
    spec: string;
    test_name: string;
  };
  status: TestManagementStatus;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export type TestDataKind = 'FIXTURE' | 'CSV' | 'API' | 'MANUAL' | 'SET';
export const TEST_DATA_KINDS: TestDataKind[] = ['FIXTURE', 'CSV', 'API', 'MANUAL', 'SET'];

/** M-44: conjunto de datos de prueba (solo esquema; nunca valores secretos). */
export interface TestDataSetRecord {
  dataset_id: string;
  project_id: string;
  name: string;
  kind: TestDataKind;
  description: string;
  fields: string[];
  restrictions: string;
  status: TestManagementStatus;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export type DefectStatus = 'OPEN' | 'IN_TRIAGE' | 'RESOLVED' | 'CLOSED';
export const DEFECT_STATUSES: DefectStatus[] = ['OPEN', 'IN_TRIAGE', 'RESOLVED', 'CLOSED'];
export const DEFECT_SEVERITIES: TestCasePriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/** M-44: defecto en triage creado desde una ejecucion real (FAIL != APP_BUG confirmado). */
export interface DefectRecord {
  defect_id: string;
  project_id: string;
  title: string;
  description: string;
  severity: TestCasePriority;
  status: DefectStatus;
  execution_id: string;
  test_case_id: string;
  suite_id: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export type CommentTargetType = 'CASE' | 'EXECUTION' | 'SUITE';

/** M-44: comentario de equipo sobre un caso, suite o ejecucion. */
export interface CommentRecord {
  comment_id: string;
  project_id: string;
  target_type: CommentTargetType;
  target_id: string;
  body: string;
  author: string;
  created_at: string;
}

export interface TestSuiteInput {
  suite_id?: string;
  name: string;
  description?: string;
  application_id?: string | null;
  environment_id?: string | null;
}

export interface TestCaseInput {
  test_case_id?: string;
  suite_id: string;
  name: string;
  description?: string;
  objective?: string;
  preconditions?: string;
  steps: unknown;
  expected_result?: string;
  priority?: string;
  type?: string;
  tags?: string[] | string;
  spec?: string;
  test_name?: string;
  /** M-44 */
  assigned_to?: string;
  depends_on?: string[] | string;
  /** M-44: solo al crear (borrador INACTIVE para propuestas generadas). */
  status?: string;
}

interface TestManagementState {
  schema_version: 1;
  project_id: string;
  suites: TestSuiteRecord[];
  cases: TestCaseRecord[];
  /** M-44 (aditivo; ausente en archivos M-42.3 -> se normaliza a []). */
  plans: TestPlanRecord[];
  templates: TestTemplateRecord[];
  datasets: TestDataSetRecord[];
  defects: DefectRecord[];
  comments: CommentRecord[];
  updated_at: string;
}

export class TestManagementError extends Error {
  constructor(readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT', message: string, readonly status: number, readonly details?: unknown) {
    super(message);
    this.name = 'TestManagementError';
  }
}

const SECRET_KEY = /token|secret|password|credential|api[_-]?key|private[_-]?key/i;
const TC_ID_PATTERN = /^TC-[\w.-]+$/;
const SUITE_ID_PATTERN = /^SUITE-[A-Za-z0-9._-]+$/;

function assertNoSecrets(input: Record<string, unknown>): void {
  for (const key of Object.keys(input)) {
    if (SECRET_KEY.test(key)) throw new TestManagementError('VALIDATION_ERROR', 'No enviar secretos a la gestion de casos', 400, { field: key });
  }
}

function cleanText(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new TestManagementError('VALIDATION_ERROR', `${field} es obligatorio`, 400, { field });
    return '';
  }
  if (typeof value !== 'string') throw new TestManagementError('VALIDATION_ERROR', `${field} debe ser string`, 400, { field });
  const trimmed = value.trim();
  if (required && trimmed.length === 0) throw new TestManagementError('VALIDATION_ERROR', `${field} es obligatorio`, 400, { field });
  if (value.length > max) throw new TestManagementError('VALIDATION_ERROR', `${field} supera ${max} caracteres`, 400, { field });
  return trimmed;
}

function normalizeSteps(raw: unknown): TestCaseStep[] {
  let items: unknown[] = [];
  if (typeof raw === 'string') items = raw.split(/\r?\n/);
  else if (Array.isArray(raw)) items = raw;
  else throw new TestManagementError('VALIDATION_ERROR', 'steps es obligatorio (lista o texto, un paso por linea)', 400, { field: 'steps' });
  const steps: TestCaseStep[] = [];
  for (const item of items) {
    let description = '';
    let expected: string | undefined;
    if (typeof item === 'string') {
      description = item.trim();
    } else if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      description = String(record.description ?? record.action ?? record.text ?? record.title ?? '').trim();
      const expectedRaw = record.expected_result ?? record.expected;
      if (typeof expectedRaw === 'string' && expectedRaw.trim()) expected = expectedRaw.trim();
    }
    if (!description) continue;
    if (description.length > 1000) throw new TestManagementError('VALIDATION_ERROR', 'Cada paso supera 1000 caracteres', 400, { field: 'steps' });
    steps.push({ order: steps.length + 1, description, ...(expected ? { expected_result: expected } : {}) });
  }
  if (steps.length === 0) throw new TestManagementError('VALIDATION_ERROR', 'steps requiere al menos un paso con texto', 400, { field: 'steps' });
  if (steps.length > 100) throw new TestManagementError('VALIDATION_ERROR', 'steps supera 100 pasos', 400, { field: 'steps' });
  return steps;
}

function normalizeTags(raw: string[] | string | undefined): string[] {
  if (raw === undefined) return [];
  const parts = typeof raw === 'string' ? raw.split(',') : raw;
  const tags = [...new Set(parts.map((t) => String(t).trim()).filter(Boolean))];
  if (tags.length > 30) throw new TestManagementError('VALIDATION_ERROR', 'tags supera 30 etiquetas', 400, { field: 'tags' });
  for (const tag of tags) {
    if (tag.length > 50) throw new TestManagementError('VALIDATION_ERROR', 'Cada etiqueta supera 50 caracteres', 400, { field: 'tags' });
  }
  return tags;
}

function normalizeIdList(raw: string[] | string | undefined): string[] {
  if (raw === undefined) return [];
  const parts = typeof raw === 'string' ? raw.split(',') : raw;
  return [...new Set(parts.map((p) => String(p).trim()).filter(Boolean))];
}

function validateSpecPath(spec: string): string {
  if (!spec) return '';
  if (isAbsolute(spec) || /^[A-Za-z]:[\\/]/.test(spec) || spec.startsWith('\\\\')) {
    throw new TestManagementError('VALIDATION_ERROR', 'spec debe ser una ruta relativa dentro del repositorio', 400, { field: 'spec' });
  }
  const normalized = spec.replace(/\\/g, '/');
  if (normalized.split('/').includes('..')) {
    throw new TestManagementError('VALIDATION_ERROR', 'spec no puede contener ".."', 400, { field: 'spec' });
  }
  return normalized;
}

export interface RunnerManifestCase {
  test_case_id: string;
  title: string;
  spec: string;
  test_name: string;
  expected_result: string;
}

export interface RunnerManifest {
  suite_id: string;
  app: string;
  platform: 'web';
  adapter: 'playwright';
  description: string;
  requirements: {
    task: string;
    scope: string;
    platform: 'web';
    need: Record<string, unknown>;
  };
  test_cases: RunnerManifestCase[];
}

export class TestManagementService {
  private readonly file: string;
  private readonly now: () => string;

  constructor(private readonly options: {
    rootDir: string;
    projectId: string;
    now?: () => string;
    repoRoot?: string;
    catalog?: Pick<VisualCatalogService, 'getApplication' | 'getEnvironment'>;
  }) {
    const dir = resolve(options.rootDir);
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'test-management.json');
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): TestManagementState {
    const empty = (): TestManagementState => ({
      schema_version: 1, project_id: this.options.projectId,
      suites: [], cases: [], plans: [], templates: [], datasets: [], defects: [], comments: [],
      updated_at: this.now(),
    });
    if (!existsSync(this.file)) return empty();
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<TestManagementState>;
      const cases = (Array.isArray(parsed.cases) ? parsed.cases : []).map((c) => ({
        ...c,
        assigned_to: typeof c.assigned_to === 'string' ? c.assigned_to : '',
        depends_on: Array.isArray(c.depends_on) ? c.depends_on : [],
      }));
      return {
        schema_version: 1,
        project_id: this.options.projectId,
        suites: Array.isArray(parsed.suites) ? parsed.suites : [],
        cases,
        plans: Array.isArray(parsed.plans) ? parsed.plans : [],
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
        datasets: Array.isArray(parsed.datasets) ? parsed.datasets : [],
        defects: Array.isArray(parsed.defects) ? parsed.defects : [],
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
        updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : this.now(),
      };
    } catch {
      writeFileSync(`${this.file}.corrupt-${Date.now()}`, readFileSync(this.file));
      return empty();
    }
  }

  private write(state: TestManagementState): void {
    state.updated_at = this.now();
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    try { renameSync(temp, this.file); } catch { writeFileSync(this.file, readFileSync(temp)); }
  }

  // -------------------------------------------------------------------------
  // Suites
  // -------------------------------------------------------------------------

  list(): {
    project_id: string;
    suites: TestSuiteRecord[];
    cases: TestCaseRecord[];
    plans: TestPlanRecord[];
    templates: TestTemplateRecord[];
    datasets: TestDataSetRecord[];
    defects: DefectRecord[];
    comments: CommentRecord[];
  } {
    const state = this.read();
    const suites = state.suites.slice().sort((a, b) => a.name.localeCompare(b.name));
    const cases = state.cases.slice().sort((a, b) => a.suite_id.localeCompare(b.suite_id) || a.order - b.order);
    return {
      project_id: state.project_id,
      suites,
      cases,
      plans: state.plans.slice().sort((a, b) => a.name.localeCompare(b.name)),
      templates: state.templates.slice().sort((a, b) => a.name.localeCompare(b.name)),
      datasets: state.datasets.slice().sort((a, b) => a.name.localeCompare(b.name)),
      defects: state.defects.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)),
      comments: state.comments.slice().sort((a, b) => a.created_at.localeCompare(b.created_at)),
    };
  }

  listSuites(): TestSuiteRecord[] {
    return this.list().suites;
  }

  listCases(suiteId?: string): TestCaseRecord[] {
    const cases = this.read().cases;
    const filtered = suiteId ? cases.filter((c) => c.suite_id === suiteId) : cases;
    return filtered.slice().sort((a, b) => a.suite_id.localeCompare(b.suite_id) || a.order - b.order);
  }

  getSuite(suiteId: string): TestSuiteRecord {
    const found = this.read().suites.find((s) => s.suite_id === suiteId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Suite no encontrada: ${suiteId}`, 404);
    return found;
  }

  private assertAssociation(applicationId: string, environmentId: string): void {
    if (!this.options.catalog) {
      if (environmentId && !applicationId) {
        throw new TestManagementError('VALIDATION_ERROR', 'environment_id requiere application_id', 400, { field: 'environment_id' });
      }
      return;
    }
    if (environmentId && !applicationId) {
      throw new TestManagementError('VALIDATION_ERROR', 'environment_id requiere application_id', 400, { field: 'environment_id' });
    }
    if (applicationId) this.options.catalog.getApplication(applicationId);
    if (environmentId) {
      const env: EnvironmentRecord = this.options.catalog.getEnvironment(environmentId);
      if (env.application_id !== applicationId) {
        throw new TestManagementError('CONFLICT', 'El entorno no pertenece a la aplicacion indicada', 409, { field: 'environment_id' });
      }
    }
  }

  upsertSuite(input: TestSuiteInput, actor: string): TestSuiteRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const name = cleanText(input.name, 'name', 200, true);
    if (name.length < 2) throw new TestManagementError('VALIDATION_ERROR', 'name requiere al menos 2 caracteres', 400, { field: 'name' });
    const state = this.read();
    const existing = input.suite_id ? state.suites.find((s) => s.suite_id === input.suite_id) : undefined;
    if (input.suite_id && !existing) throw new TestManagementError('NOT_FOUND', `Suite no encontrada: ${input.suite_id}`, 404);
    if (state.suites.some((s) => s.status !== 'ARCHIVED' && s.name.toLowerCase() === name.toLowerCase() && s.suite_id !== existing?.suite_id)) {
      throw new TestManagementError('CONFLICT', 'Ya existe una suite activa con ese nombre', 409, { field: 'name' });
    }
    const applicationId = input.application_id === undefined ? existing?.application_id ?? '' : input.application_id ?? '';
    const environmentId = input.environment_id === undefined ? existing?.environment_id ?? '' : input.environment_id ?? '';
    this.assertAssociation(applicationId, environmentId);
    if (existing) {
      existing.name = name;
      if (input.description !== undefined) existing.description = cleanText(input.description, 'description', 2000);
      existing.application_id = applicationId;
      existing.environment_id = environmentId;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: TestSuiteRecord = {
      suite_id: `SUITE-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      name,
      description: cleanText(input.description ?? '', 'description', 2000),
      application_id: applicationId,
      environment_id: environmentId,
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.suites.push(record);
    this.write(state);
    return record;
  }

  setSuiteStatus(suiteId: string, status: TestManagementStatus, actor: string): TestSuiteRecord {
    const state = this.read();
    const suite = state.suites.find((s) => s.suite_id === suiteId);
    if (!suite) throw new TestManagementError('NOT_FOUND', `Suite no encontrada: ${suiteId}`, 404);
    suite.status = status;
    suite.updated_at = this.now();
    suite.updated_by = actor;
    this.write(state);
    return suite;
  }

  // -------------------------------------------------------------------------
  // Casos
  // -------------------------------------------------------------------------

  getCase(testCaseId: string): TestCaseRecord {
    const found = this.read().cases.find((c) => c.test_case_id === testCaseId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Caso no encontrado: ${testCaseId}`, 404);
    return found;
  }

  private nextOrder(state: TestManagementState, suiteId: string): number {
    const orders = state.cases.filter((c) => c.suite_id === suiteId).map((c) => c.order);
    return orders.length ? Math.max(...orders) + 1 : 1;
  }

  private newCaseId(state: TestManagementState): string {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = `TC-M423-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
      if (!state.cases.some((c) => c.test_case_id === candidate)) return candidate;
    }
    throw new TestManagementError('CONFLICT', 'No se pudo generar un test_case_id unico', 409);
  }

  upsertCase(input: TestCaseInput, actor: string): TestCaseRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const name = cleanText(input.name, 'name', 200, true);
    if (name.length < 2) throw new TestManagementError('VALIDATION_ERROR', 'name requiere al menos 2 caracteres', 400, { field: 'name' });
    const suiteId = cleanText(input.suite_id, 'suite_id', 200, true);
    const priorityRaw = (input.priority ?? 'MEDIUM').toUpperCase();
    if (!TEST_CASE_PRIORITIES.includes(priorityRaw as TestCasePriority)) {
      throw new TestManagementError('VALIDATION_ERROR', `priority invalida: ${input.priority}`, 400, { field: 'priority' });
    }
    const typeRaw = (input.type ?? 'FUNCTIONAL').toUpperCase();
    if (!TEST_CASE_TYPES.includes(typeRaw as TestCaseType)) {
      throw new TestManagementError('VALIDATION_ERROR', `type invalido: ${input.type}`, 400, { field: 'type' });
    }
    const spec = validateSpecPath(cleanText(input.spec ?? '', 'spec', 1000));
    const testName = cleanText(input.test_name ?? '', 'test_name', 400);
    if (Boolean(spec) !== Boolean(testName)) {
      throw new TestManagementError('VALIDATION_ERROR', 'spec y test_name deben indicarse juntos para un caso ejecutable', 400, { field: 'spec' });
    }
    if (spec && this.options.repoRoot) {
      const absolute = resolve(this.options.repoRoot, spec);
      if (!existsSync(absolute)) {
        throw new TestManagementError('VALIDATION_ERROR', `spec no existe en el repositorio: ${spec}`, 400, { field: 'spec' });
      }
    }
    const steps = normalizeSteps(input.steps);
    const state = this.read();
    const suite = state.suites.find((s) => s.suite_id === suiteId);
    if (!suite) throw new TestManagementError('NOT_FOUND', `Suite no encontrada: ${suiteId}`, 404);
    if (suite.status !== 'ACTIVE') {
      throw new TestManagementError('CONFLICT', `No se pueden crear/editar casos en una suite ${suite.status}: ${suiteId}`, 409, { field: 'suite_id' });
    }
    const existing = input.test_case_id ? state.cases.find((c) => c.test_case_id === input.test_case_id) : undefined;
    if (input.test_case_id && !existing) throw new TestManagementError('NOT_FOUND', `Caso no encontrado: ${input.test_case_id}`, 404);
    if (!existing && input.test_case_id) {
      if (!TC_ID_PATTERN.test(input.test_case_id)) {
        throw new TestManagementError('VALIDATION_ERROR', 'test_case_id debe cumplir ^TC-[\\w.-]+$', 400, { field: 'test_case_id' });
      }
      if (state.cases.some((c) => c.test_case_id === input.test_case_id)) {
        throw new TestManagementError('CONFLICT', `test_case_id duplicado: ${input.test_case_id}`, 409, { field: 'test_case_id' });
      }
    }
    // M-44: dependencias y asignado (validados contra el estado ya cargado).
    const dependsOn = input.depends_on === undefined
      ? existing?.depends_on ?? []
      : normalizeIdList(input.depends_on);
    for (const depId of dependsOn) {
      if (existing && depId === existing.test_case_id) {
        throw new TestManagementError('VALIDATION_ERROR', 'Un caso no puede depender de si mismo', 400, { field: 'depends_on' });
      }
      if (!TC_ID_PATTERN.test(depId)) {
        throw new TestManagementError('VALIDATION_ERROR', `depends_on invalido: ${depId}`, 400, { field: 'depends_on' });
      }
      if (!state.cases.some((c) => c.test_case_id === depId)) {
        throw new TestManagementError('NOT_FOUND', `Caso dependiente no encontrado en el proyecto: ${depId}`, 404, { field: 'depends_on' });
      }
    }
    if (existing && dependsOn.length > 0) {
      const graph = new Map(state.cases.map((c) => [c.test_case_id, c.depends_on ?? []]));
      graph.set(existing.test_case_id, dependsOn);
      const visited = new Set<string>();
      const stack = [...dependsOn];
      while (stack.length) {
        const current = stack.pop()!;
        if (current === existing.test_case_id) {
          throw new TestManagementError('CONFLICT', 'dependencia circular detectada', 409, { field: 'depends_on' });
        }
        if (visited.has(current)) continue;
        visited.add(current);
        stack.push(...(graph.get(current) ?? []));
      }
    }
    let createStatus: TestManagementStatus = 'ACTIVE';
    if (input.status !== undefined) {
      const normalized = input.status.toUpperCase();
      if (!['ACTIVE', 'INACTIVE'].includes(normalized)) {
        throw new TestManagementError('VALIDATION_ERROR', `status invalido al crear: ${input.status}`, 400, { field: 'status' });
      }
      if (existing) {
        throw new TestManagementError('VALIDATION_ERROR', 'El estado se cambia con toggle/archive, no al editar', 400, { field: 'status' });
      }
      createStatus = normalized as TestManagementStatus;
    }
    const fields = {
      name,
      assigned_to: cleanText(input.assigned_to ?? existing?.assigned_to ?? '', 'assigned_to', 200),
      depends_on: dependsOn,
      description: cleanText(input.description ?? existing?.description ?? '', 'description', 2000),
      objective: cleanText(input.objective ?? existing?.objective ?? '', 'objective', 2000),
      preconditions: cleanText(input.preconditions ?? existing?.preconditions ?? '', 'preconditions', 2000),
      steps,
      expected_result: cleanText(input.expected_result ?? existing?.expected_result ?? '', 'expected_result', 2000),
      priority: priorityRaw as TestCasePriority,
      type: typeRaw as TestCaseType,
      tags: input.tags === undefined ? existing?.tags ?? [] : normalizeTags(input.tags),
      spec,
      test_name: testName,
    };
    if (existing) {
      Object.assign(existing, fields);
      existing.suite_id = suiteId;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: TestCaseRecord = {
      test_case_id: input.test_case_id ?? this.newCaseId(state),
      project_id: this.options.projectId,
      suite_id: suiteId,
      ...fields,
      status: createStatus,
      order: this.nextOrder(state, suiteId),
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.cases.push(record);
    this.write(state);
    return record;
  }

  duplicateCase(testCaseId: string, actor: string): TestCaseRecord {
    const state = this.read();
    const source = state.cases.find((c) => c.test_case_id === testCaseId);
    if (!source) throw new TestManagementError('NOT_FOUND', `Caso no encontrado: ${testCaseId}`, 404);
    const suite = state.suites.find((s) => s.suite_id === source.suite_id);
    if (!suite || suite.status !== 'ACTIVE') {
      throw new TestManagementError('CONFLICT', 'No se puede duplicar en una suite archivada o inexistente', 409);
    }
    for (const c of state.cases) {
      if (c.suite_id === source.suite_id && c.order > source.order) c.order += 1;
    }
    const copy: TestCaseRecord = {
      ...structuredClone(source),
      test_case_id: this.newCaseId(state),
      name: `${source.name} (copia)`.slice(0, 200),
      status: 'ACTIVE',
      order: source.order + 1,
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.cases.push(copy);
    this.write(state);
    return copy;
  }

  setCaseStatus(testCaseId: string, status: TestManagementStatus, actor: string): TestCaseRecord {
    const state = this.read();
    const found = state.cases.find((c) => c.test_case_id === testCaseId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Caso no encontrado: ${testCaseId}`, 404);
    found.status = status;
    found.updated_at = this.now();
    found.updated_by = actor;
    this.write(state);
    return found;
  }

  reorderCases(suiteId: string, orderedIds: string[], actor: string): TestCaseRecord[] {
    const state = this.read();
    const suite = state.suites.find((s) => s.suite_id === suiteId);
    if (!suite) throw new TestManagementError('NOT_FOUND', `Suite no encontrada: ${suiteId}`, 404);
    const visible = state.cases.filter((c) => c.suite_id === suiteId && c.status !== 'ARCHIVED');
    const expected = new Set(visible.map((c) => c.test_case_id));
    const unique = new Set(orderedIds);
    if (orderedIds.length !== visible.length || unique.size !== orderedIds.length || orderedIds.some((id) => !expected.has(id))) {
      throw new TestManagementError('VALIDATION_ERROR', 'reorder requiere exactamente los casos no archivados de la suite, sin duplicados', 400, { field: 'test_case_ids' });
    }
    orderedIds.forEach((id, index) => {
      const found = state.cases.find((c) => c.test_case_id === id)!;
      found.order = index + 1;
      found.updated_at = this.now();
      found.updated_by = actor;
    });
    this.write(state);
    return this.listCases(suiteId);
  }

  // -------------------------------------------------------------------------
  // M-44: planes, plantillas, datos de prueba, defectos y comentarios
  // -------------------------------------------------------------------------

  upsertPlan(input: { plan_id?: string; name: string; description?: string; objective?: string; suite_ids?: string[] }, actor: string): TestPlanRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const name = cleanText(input.name, 'name', 200, true);
    if (name.length < 2) throw new TestManagementError('VALIDATION_ERROR', 'name requiere al menos 2 caracteres', 400, { field: 'name' });
    const state = this.read();
    const existing = input.plan_id ? state.plans.find((p) => p.plan_id === input.plan_id) : undefined;
    if (input.plan_id && !existing) throw new TestManagementError('NOT_FOUND', `Plan no encontrado: ${input.plan_id}`, 404);
    if (state.plans.some((p) => p.status !== 'ARCHIVED' && p.name.toLowerCase() === name.toLowerCase() && p.plan_id !== existing?.plan_id)) {
      throw new TestManagementError('CONFLICT', 'Ya existe un plan no archivado con ese nombre', 409, { field: 'name' });
    }
    const suiteIds = input.suite_ids === undefined ? existing?.suite_ids ?? [] : [...new Set(input.suite_ids)];
    for (const suiteId of suiteIds) {
      if (!state.suites.some((s) => s.suite_id === suiteId)) {
        throw new TestManagementError('NOT_FOUND', `Suite no encontrada para el plan: ${suiteId}`, 404, { field: 'suite_ids' });
      }
    }
    if (existing) {
      existing.name = name;
      if (input.description !== undefined) existing.description = cleanText(input.description, 'description', 2000);
      if (input.objective !== undefined) existing.objective = cleanText(input.objective, 'objective', 2000);
      existing.suite_ids = suiteIds;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: TestPlanRecord = {
      plan_id: `PLAN-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      name,
      description: cleanText(input.description ?? '', 'description', 2000),
      objective: cleanText(input.objective ?? '', 'objective', 2000),
      suite_ids: suiteIds,
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.plans.push(record);
    this.write(state);
    return record;
  }

  getPlan(planId: string): TestPlanRecord {
    const found = this.read().plans.find((p) => p.plan_id === planId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Plan no encontrado: ${planId}`, 404);
    return found;
  }

  setPlanStatus(planId: string, status: TestManagementStatus, actor: string): TestPlanRecord {
    const state = this.read();
    const plan = state.plans.find((p) => p.plan_id === planId);
    if (!plan) throw new TestManagementError('NOT_FOUND', `Plan no encontrado: ${planId}`, 404);
    plan.status = status;
    plan.updated_at = this.now();
    plan.updated_by = actor;
    this.write(state);
    return plan;
  }

  upsertTemplate(input: {
    template_id?: string; name: string; description?: string; objective?: string; preconditions?: string;
    steps: unknown; expected_result?: string; priority?: string; type?: string; tags?: string[] | string;
    spec?: string; test_name?: string;
  }, actor: string): TestTemplateRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const name = cleanText(input.name, 'name', 200, true);
    if (name.length < 2) throw new TestManagementError('VALIDATION_ERROR', 'name requiere al menos 2 caracteres', 400, { field: 'name' });
    const priorityRaw = (input.priority ?? 'MEDIUM').toUpperCase();
    if (!TEST_CASE_PRIORITIES.includes(priorityRaw as TestCasePriority)) {
      throw new TestManagementError('VALIDATION_ERROR', `priority invalida: ${input.priority}`, 400, { field: 'priority' });
    }
    const typeRaw = (input.type ?? 'FUNCTIONAL').toUpperCase();
    if (!TEST_CASE_TYPES.includes(typeRaw as TestCaseType)) {
      throw new TestManagementError('VALIDATION_ERROR', `type invalido: ${input.type}`, 400, { field: 'type' });
    }
    const spec = validateSpecPath(cleanText(input.spec ?? '', 'spec', 1000));
    const testName = cleanText(input.test_name ?? '', 'test_name', 400);
    if (Boolean(spec) !== Boolean(testName)) {
      throw new TestManagementError('VALIDATION_ERROR', 'spec y test_name deben indicarse juntos', 400, { field: 'spec' });
    }
    const state = this.read();
    const existing = input.template_id ? state.templates.find((t) => t.template_id === input.template_id) : undefined;
    if (input.template_id && !existing) throw new TestManagementError('NOT_FOUND', `Plantilla no encontrada: ${input.template_id}`, 404);
    if (state.templates.some((t) => t.status !== 'ARCHIVED' && t.name.toLowerCase() === name.toLowerCase() && t.template_id !== existing?.template_id)) {
      throw new TestManagementError('CONFLICT', 'Ya existe una plantilla no archivada con ese nombre', 409, { field: 'name' });
    }
    const blueprint: TestTemplateRecord['blueprint'] = {
      name,
      objective: cleanText(input.objective ?? '', 'objective', 2000),
      preconditions: cleanText(input.preconditions ?? '', 'preconditions', 2000),
      steps: normalizeSteps(input.steps),
      expected_result: cleanText(input.expected_result ?? '', 'expected_result', 2000),
      priority: priorityRaw as TestCasePriority,
      type: typeRaw as TestCaseType,
      tags: normalizeTags(input.tags),
      spec,
      test_name: testName,
    };
    if (existing) {
      existing.description = cleanText(input.description ?? existing.description, 'description', 2000);
      existing.blueprint = blueprint;
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: TestTemplateRecord = {
      template_id: `TPL-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      name,
      description: cleanText(input.description ?? '', 'description', 2000),
      blueprint,
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.templates.push(record);
    this.write(state);
    return record;
  }

  getTemplate(templateId: string): TestTemplateRecord {
    const found = this.read().templates.find((t) => t.template_id === templateId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Plantilla no encontrada: ${templateId}`, 404);
    return found;
  }

  setTemplateStatus(templateId: string, status: TestManagementStatus, actor: string): TestTemplateRecord {
    const state = this.read();
    const template = state.templates.find((t) => t.template_id === templateId);
    if (!template) throw new TestManagementError('NOT_FOUND', `Plantilla no encontrada: ${templateId}`, 404);
    template.status = status;
    template.updated_at = this.now();
    template.updated_by = actor;
    this.write(state);
    return template;
  }

  /** Aplica una plantilla creando un caso real en la suite indicada (accion explicita del usuario). */
  applyTemplate(templateId: string, input: { suite_id: string; name?: string }, actor: string): TestCaseRecord {
    const template = this.getTemplate(templateId);
    if (template.status !== 'ACTIVE') {
      throw new TestManagementError('CONFLICT', `Plantilla ${template.status}: no aplicable`, 409);
    }
    return this.upsertCase({
      suite_id: input.suite_id,
      name: input.name?.trim() ? input.name.trim() : template.blueprint.name,
      objective: template.blueprint.objective,
      preconditions: template.blueprint.preconditions,
      steps: template.blueprint.steps,
      expected_result: template.blueprint.expected_result,
      priority: template.blueprint.priority,
      type: template.blueprint.type,
      tags: template.blueprint.tags,
      spec: template.blueprint.spec,
      test_name: template.blueprint.test_name,
    }, actor);
  }

  upsertDataset(input: { dataset_id?: string; name: string; kind?: string; description?: string; fields: string[] | string; restrictions?: string }, actor: string): TestDataSetRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const name = cleanText(input.name, 'name', 200, true);
    if (name.length < 2) throw new TestManagementError('VALIDATION_ERROR', 'name requiere al menos 2 caracteres', 400, { field: 'name' });
    const kindRaw = (input.kind ?? 'FIXTURE').toUpperCase();
    if (!TEST_DATA_KINDS.includes(kindRaw as TestDataKind)) {
      throw new TestManagementError('VALIDATION_ERROR', `kind invalido: ${input.kind}`, 400, { field: 'kind' });
    }
    const fields = normalizeIdList(input.fields);
    if (fields.length === 0) throw new TestManagementError('VALIDATION_ERROR', 'fields requiere al menos un campo', 400, { field: 'fields' });
    if (fields.length > 30) throw new TestManagementError('VALIDATION_ERROR', 'fields supera 30 campos', 400, { field: 'fields' });
    for (const field of fields) {
      if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(field) || field.length > 50) {
        throw new TestManagementError('VALIDATION_ERROR', `Nombre de campo invalido: ${field}`, 400, { field: 'fields' });
      }
    }
    const state = this.read();
    const existing = input.dataset_id ? state.datasets.find((d) => d.dataset_id === input.dataset_id) : undefined;
    if (input.dataset_id && !existing) throw new TestManagementError('NOT_FOUND', `Dataset no encontrado: ${input.dataset_id}`, 404);
    if (state.datasets.some((d) => d.status !== 'ARCHIVED' && d.name.toLowerCase() === name.toLowerCase() && d.dataset_id !== existing?.dataset_id)) {
      throw new TestManagementError('CONFLICT', 'Ya existe un dataset no archivado con ese nombre', 409, { field: 'name' });
    }
    if (existing) {
      existing.name = name;
      existing.kind = kindRaw as TestDataKind;
      existing.description = cleanText(input.description ?? existing.description, 'description', 2000);
      existing.fields = fields;
      existing.restrictions = cleanText(input.restrictions ?? existing.restrictions, 'restrictions', 2000);
      existing.updated_at = this.now();
      existing.updated_by = actor;
      this.write(state);
      return existing;
    }
    const record: TestDataSetRecord = {
      dataset_id: `DATA-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      name,
      kind: kindRaw as TestDataKind,
      description: cleanText(input.description ?? '', 'description', 2000),
      fields,
      restrictions: cleanText(input.restrictions ?? '', 'restrictions', 2000),
      status: 'ACTIVE',
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.datasets.push(record);
    this.write(state);
    return record;
  }

  getDataset(datasetId: string): TestDataSetRecord {
    const found = this.read().datasets.find((d) => d.dataset_id === datasetId);
    if (!found) throw new TestManagementError('NOT_FOUND', `Dataset no encontrado: ${datasetId}`, 404);
    return found;
  }

  setDatasetStatus(datasetId: string, status: TestManagementStatus, actor: string): TestDataSetRecord {
    const state = this.read();
    const dataset = state.datasets.find((d) => d.dataset_id === datasetId);
    if (!dataset) throw new TestManagementError('NOT_FOUND', `Dataset no encontrado: ${datasetId}`, 404);
    dataset.status = status;
    dataset.updated_at = this.now();
    dataset.updated_by = actor;
    this.write(state);
    return dataset;
  }

  /** M-44: filas sinteticas deterministas por nombre de campo (sin secretos; solo vista previa). */
  previewDataset(datasetId: string): Record<string, unknown> {
    const dataset = this.getDataset(datasetId);
    const sampleFor = (field: string, i: number): string => {
      const f = field.toLowerCase();
      if (f.includes('email') || f.includes('correo')) return `user${i}@example.com`;
      if (f.includes('phone') || f.includes('telefono')) return `+1-555-010${i}`;
      if (f.includes('url') || f.includes('link')) return `https://example.com/${i}`;
      if (f.includes('date') || f.includes('fecha')) return `2026-01-0${i}`;
      if (f.includes('price') || f.includes('precio') || f.includes('amount') || f.includes('monto') || f.includes('cost')) return `${i * 10}.00`;
      if (f === 'id' || f.endsWith('_id')) return `${i}`;
      if (f.includes('count') || f.includes('qty') || f.includes('cantidad')) return `${i}`;
      if (f.includes('name') || f.includes('nombre')) return `Test User ${i}`;
      return `${field}-${i}`;
    };
    const rows = [1, 2, 3].map((i) => Object.fromEntries(dataset.fields.map((field) => [field, sampleFor(field, i)])));
    return {
      dataset_id: dataset.dataset_id,
      name: dataset.name,
      kind: dataset.kind,
      rows,
      synthetic: true,
      note: 'Datos sinteticos de ejemplo generados por nombre de campo; sin secretos y no aptos para produccion.',
    };
  }

  createDefect(input: { execution_id: string; test_case_id?: string; title: string; description?: string; severity?: string }, actor: string): DefectRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const title = cleanText(input.title, 'title', 300, true);
    const executionId = cleanText(input.execution_id, 'execution_id', 200, true);
    const severityRaw = (input.severity ?? 'MEDIUM').toUpperCase();
    if (!DEFECT_SEVERITIES.includes(severityRaw as TestCasePriority)) {
      throw new TestManagementError('VALIDATION_ERROR', `severity invalida: ${input.severity}`, 400, { field: 'severity' });
    }
    const state = this.read();
    const testCaseId = cleanText(input.test_case_id ?? '', 'test_case_id', 200);
    let suiteId = '';
    if (testCaseId) {
      const found = state.cases.find((c) => c.test_case_id === testCaseId);
      if (!found) throw new TestManagementError('NOT_FOUND', `Caso no encontrado: ${testCaseId}`, 404, { field: 'test_case_id' });
      suiteId = found.suite_id;
    }
    const record: DefectRecord = {
      defect_id: `DEF-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      title,
      description: cleanText(input.description ?? '', 'description', 2000),
      severity: severityRaw as TestCasePriority,
      status: 'OPEN',
      execution_id: executionId,
      test_case_id: testCaseId,
      suite_id: suiteId,
      created_at: this.now(),
      updated_at: this.now(),
      updated_by: actor,
    };
    state.defects.push(record);
    this.write(state);
    return record;
  }

  setDefectStatus(defectId: string, status: string, actor: string): DefectRecord {
    const normalized = status.toUpperCase();
    if (!DEFECT_STATUSES.includes(normalized as DefectStatus)) {
      throw new TestManagementError('VALIDATION_ERROR', `status de defecto invalido: ${status}`, 400, { field: 'status' });
    }
    const state = this.read();
    const defect = state.defects.find((d) => d.defect_id === defectId);
    if (!defect) throw new TestManagementError('NOT_FOUND', `Defecto no encontrado: ${defectId}`, 404);
    defect.status = normalized as DefectStatus;
    defect.updated_at = this.now();
    defect.updated_by = actor;
    this.write(state);
    return defect;
  }

  addComment(input: { target_type: string; target_id: string; body: string }, actor: string): CommentRecord {
    assertNoSecrets(input as unknown as Record<string, unknown>);
    const targetType = input.target_type.toUpperCase();
    if (!['CASE', 'EXECUTION', 'SUITE'].includes(targetType)) {
      throw new TestManagementError('VALIDATION_ERROR', `target_type invalido: ${input.target_type}`, 400, { field: 'target_type' });
    }
    const targetId = cleanText(input.target_id, 'target_id', 200, true);
    const body = cleanText(input.body, 'body', 2000, true);
    if (targetType === 'CASE') this.getCase(targetId);
    else if (targetType === 'SUITE') this.getSuite(targetId);
    else if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(targetId)) {
      throw new TestManagementError('VALIDATION_ERROR', `target_id de ejecucion invalido: ${targetId}`, 400, { field: 'target_id' });
    }
    const state = this.read();
    const record: CommentRecord = {
      comment_id: `CMT-${randomUUID().slice(0, 10).toUpperCase()}`,
      project_id: this.options.projectId,
      target_type: targetType as CommentTargetType,
      target_id: targetId,
      body,
      author: actor,
      created_at: this.now(),
    };
    state.comments.push(record);
    this.write(state);
    return record;
  }

  listComments(targetType: string, targetId: string): CommentRecord[] {
    return this.read().comments
      .filter((c) => c.target_type === targetType.toUpperCase() && c.target_id === targetId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  /** M-44: candidatos a duplicado por solape de tokens (nombre+pasos+esperado). Solo sugerencia. */
  findDuplicateCandidates(threshold = 0.7): Array<{ test_case_id_a: string; name_a: string; test_case_id_b: string; name_b: string; similarity: number }> {
    const stop = new Set(['para', 'con', 'los', 'las', 'una', 'uno', 'del', 'the', 'and', 'for', 'with', 'que', 'por', 'del']);
    const tokensOf = (c: TestCaseRecord): Set<string> => {
      const text = `${c.name} ${c.steps.map((s) => s.description).join(' ')} ${c.expected_result}`.toLowerCase();
      return new Set((text.match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 2 && !stop.has(t)));
    };
    const live = this.listCases().filter((c) => c.status !== 'ARCHIVED');
    const tokenSets = live.map((c) => ({ testCase: c, tokens: tokensOf(c) }));
    const pairs: Array<{ test_case_id_a: string; name_a: string; test_case_id_b: string; name_b: string; similarity: number }> = [];
    for (let i = 0; i < tokenSets.length; i += 1) {
      for (let j = i + 1; j < tokenSets.length; j += 1) {
        const a = tokenSets[i];
        const b = tokenSets[j];
        if (a.tokens.size === 0 || b.tokens.size === 0) continue;
        let intersection = 0;
        for (const token of a.tokens) if (b.tokens.has(token)) intersection += 1;
        const union = a.tokens.size + b.tokens.size - intersection;
        const similarity = Math.round((intersection / union) * 100) / 100;
        if (similarity >= threshold) {
          pairs.push({
            test_case_id_a: a.testCase.test_case_id, name_a: a.testCase.name,
            test_case_id_b: b.testCase.test_case_id, name_b: b.testCase.name,
            similarity,
          });
        }
      }
    }
    return pairs.sort((x, y) => y.similarity - x.similarity).slice(0, 50);
  }

  /** M-44: propuestas de escenarios negativos (borradores; no se incorporan sin accion del usuario). */
  suggestNegativeCases(testCaseId: string): Record<string, unknown> {
    const source = this.getCase(testCaseId);
    const baseSteps = source.steps.map((s) => s.description);
    const proposals: Array<Record<string, unknown>> = [
      {
        name: `${source.name} — entradas vacias`,
        rationale: 'Los pasos de origen implican entradas del usuario; vaciarlas es el negativo clasico.',
        steps: ['No completar los campos obligatorios', ...baseSteps.slice(0, 2)],
        expected_result: 'El sistema rechaza el envio con mensaje claro y sin crear datos.',
      },
      {
        name: `${source.name} — formato invalido`,
        rationale: 'Un valor con formato incorrecto debe ser rechazado sin efectos laterales.',
        steps: ['Ingresar datos con formato invalido para el tipo esperado', ...baseSteps.slice(0, 2)],
        expected_result: 'Error de validacion visible y ningun dato invalido persistido.',
      },
      {
        name: `${source.name} — sin permisos`,
        rationale: 'La accion debe protegerse por rol (viewer) ademas de por interfaz.',
        steps: ['Ejecutar la accion principal con un usuario sin permiso de escritura (viewer)'],
        expected_result: 'Acceso denegado o accion no disponible; sin efectos laterales.',
      },
    ];
    const numeric = `${source.expected_result} ${baseSteps.join(' ')}`.match(/\d+(?:[.,]\d+)?/);
    if (numeric) {
      const raw = numeric[0].replace(',', '.');
      const value = Number(raw);
      if (Number.isFinite(value)) {
        const over = Number.isInteger(value) ? String(value + 1) : String(value + 1);
        proposals.push({
          name: `${source.name} — limite ${numeric[0]} superado`,
          rationale: `El esperado menciona ${numeric[0]}; probar el borde superior (${over}).`,
          steps: [`Usar un valor mayor que ${numeric[0]} (por ejemplo ${over})`, ...baseSteps.slice(0, 2)],
          expected_result: `Rechazo o error de validacion al superar ${numeric[0]}.`,
        });
      }
    }
    return {
      source_test_case_id: source.test_case_id,
      source_name: source.name,
      proposals: proposals.map((p) => ({ ...p, priority: 'MEDIUM', type: source.type, test_case_id: source.test_case_id })),
    };
  }

  /** M-44: ordena casos respetando depends_on dentro de la seleccion (estable). */
  orderByDependencies(cases: TestCaseRecord[]): TestCaseRecord[] {
    const byId = new Map(cases.map((c) => [c.test_case_id, c]));
    const remaining = new Map(cases.map((c) => [c.test_case_id, c]));
    const ordered: TestCaseRecord[] = [];
    while (remaining.size > 0) {
      let progressed = false;
      for (const testCase of [...remaining.values()]) {
        const blockedBy = (testCase.depends_on ?? []).some((dep) => remaining.has(dep) && dep !== testCase.test_case_id);
        if (!blockedBy) {
          ordered.push(testCase);
          remaining.delete(testCase.test_case_id);
          byId.delete(testCase.test_case_id);
          progressed = true;
          break;
        }
      }
      if (!progressed) {
        // Ciclo residual (no deberia ocurrir: upsertCase lo rechaza) -> orden original.
        ordered.push(...remaining.values());
        break;
      }
    }
    return ordered;
  }

  // -------------------------------------------------------------------------
  // Ejecucion (M-42.3): seleccion ejecutable + manifest para M-27
  // -------------------------------------------------------------------------

  isExecutable(testCase: TestCaseRecord): boolean {
    return testCase.status === 'ACTIVE' && Boolean(testCase.spec) && Boolean(testCase.test_name);
  }

  selectExecutableCases(suiteId: string, requestedIds?: string[]): TestCaseRecord[] {
    const suite = this.getSuite(suiteId);
    if (suite.status !== 'ACTIVE') {
      throw new TestManagementError('CONFLICT', `Suite ${suite.status}: no ejecutable`, 409, { field: 'suite_id' });
    }
    const suiteCases = this.listCases(suiteId);
    if (!requestedIds || requestedIds.length === 0) {
      const executable = suiteCases.filter((c) => this.isExecutable(c));
      if (executable.length === 0) {
        throw new TestManagementError('CONFLICT', 'La suite no tiene casos ejecutables (ACTIVE con spec + test_name)', 409, { field: 'test_case_ids' });
      }
      return executable;
    }
    const selected: TestCaseRecord[] = [];
    const problems: string[] = [];
    for (const id of [...new Set(requestedIds)]) {
      const found = suiteCases.find((c) => c.test_case_id === id);
      if (!found) {
        problems.push(`${id}: no pertenece a la suite`);
      } else if (!this.isExecutable(found)) {
        problems.push(`${id}: no ejecutable (estado ${found.status}${found.spec || found.test_name ? '' : ', sin spec/test_name'})`);
      } else {
        selected.push(found);
      }
    }
    if (problems.length > 0) {
      throw new TestManagementError('VALIDATION_ERROR', `Casos no ejecutables: ${problems.join('; ')}`, 400, { field: 'test_case_ids' });
    }
    return selected;
  }

  buildManifest(suite: TestSuiteRecord, cases: TestCaseRecord[], options: { applicationLabel: string; targetUrl: string }): RunnerManifest {
    const target = options.targetUrl.endsWith('/') ? options.targetUrl : `${options.targetUrl}/`;
    return {
      suite_id: suite.suite_id,
      app: options.applicationLabel,
      platform: 'web',
      adapter: 'playwright',
      description: suite.description || suite.name,
      requirements: {
        task: suite.suite_id,
        scope: `Suite visual ${suite.name} (${suite.suite_id})`,
        platform: 'web',
        need: {
          runtime: { python: true, node: true, npm: true },
          node_packages: ['@playwright/test'],
          adapters: ['playwright'],
          browsers: ['chromium'],
          tools: ['node', 'npm'],
          target: { url: target, method: 'GET', ok_status_max: 499, timeout_ms: 5000 },
          requires_evidence: true,
          qa_reviewer: { required: false },
        },
      },
      test_cases: cases.map((c) => ({
        test_case_id: c.test_case_id,
        title: c.name,
        spec: c.spec,
        test_name: c.test_name,
        expected_result: c.expected_result || c.objective || c.name,
      })),
    };
  }

  /** Escribe el manifest materializado dentro del data root del proyecto. */
  writeManifest(suite: TestSuiteRecord, manifest: RunnerManifest): string {
    if (!SUITE_ID_PATTERN.test(suite.suite_id)) {
      throw new TestManagementError('VALIDATION_ERROR', `suite_id inseguro para manifest: ${suite.suite_id}`, 400);
    }
    const dir = join(resolve(this.options.rootDir), 'manifests');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${suite.suite_id}.json`);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(manifest, null, 2), 'utf8');
    try { renameSync(temp, file); } catch { writeFileSync(file, readFileSync(temp)); }
    return file;
  }
}

export { CatalogError };
