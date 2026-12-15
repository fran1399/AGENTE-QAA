// M-25 — Onboarding y Administración de Integraciones (gestor).
//
// Descubre adaptadores disponibles, valida su configuración, describe su estado
// y ofrece guías de setup. NO instancia los adaptadores, NO realiza llamadas de
// red y NUNCA guarda ni devuelve valores de credenciales: process.env se usa
// M-45.2: la resolucion canonica de adaptadores es esta capa de descriptores +
// los probes de EnterpriseIntegrationService (TCP/HTTP reales); las clases en
// runner/adapters/*.ts son la libreria para skills/tests (implementacion unica
// por familia tras la consolidacion M-11/M-13), no una segunda via de conexion.
// únicamente para comprobar si la variable existe (M-10: estado por proyecto).
//
// Regla de estado: sin una prueba real ejecutada y con evidencia, el estado
// máximo es AUTHENTICATED. CONNECTED/OPERATIONAL/VERIFIED requieren
// verifyConnection(...) con una función de verificación real proporcionada por
// el llamador que devuelva éxito y evidencia (NO EVIDENCE = NO CONFIRMED RESULT).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  IntegrationCapability,
  IntegrationDescriptor,
  IntegrationState,
  IntegrationStatus,
} from './integration-base.js';

export type ElevatedIntegrationState = 'CONNECTED' | 'OPERATIONAL' | 'VERIFIED';

export interface IntegrationProbeResult {
  success: boolean;
  evidence: string[];
}

/** Prueba real: el llamador decide cómo comprobar la conexión. */
export type IntegrationProbe = () => Promise<IntegrationProbeResult>;

export interface IntegrationManagerOptions {
  /** Directorio raíz para persistencia JSON aislada por proyecto (M-10). */
  rootDir?: string;
  /** Si false, desactiva la persistencia aunque se proporcione rootDir. */
  persist?: boolean;
}

type ConfigKind = 'string' | 'number' | 'id';

interface ConfigRule {
  key: string;
  kind: ConfigKind;
  allowed?: string[];
}

interface PersistedIntegration {
  adapter_id: string;
  state: IntegrationState;
  last_checked: string;
  real_check_executed: boolean;
  evidence_count: number;
}

interface IntegrationStoreFile {
  schema_version: 1;
  project_id: string;
  integrations: Record<string, PersistedIntegration>;
  updated_at: string;
}

const STORE_FILE = 'integrations.json';
const ELEVATED_STATES: ReadonlySet<string> = new Set<ElevatedIntegrationState>([
  'CONNECTED',
  'OPERATIONAL',
  'VERIFIED',
]);

/** Copia profunda: el llamador no puede mutar descriptores ni capacidades. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isElevatedState(state: IntegrationState): state is ElevatedIntegrationState {
  return ELEVATED_STATES.has(state);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Segmento de directorio derivado del project_id (mismo patrón M-10/M-21). */
function projectSegment(projectId: string): string {
  const base =
    projectId.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 80) ||
    'project';
  const hash = createHash('sha256').update(projectId).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}

/**
 * Gestor de integraciones. Los descriptores son estáticos; el estado es
 * dinámico por (adaptador, proyecto) y se deriva de configuración + entorno.
 */
export class IntegrationManager {
  private readonly descriptors = new Map<string, IntegrationDescriptor>();
  private readonly aliases = new Map<string, string>();
  private readonly rules = new Map<string, ConfigRule[]>();
  private readonly rootDir: string | null;

  constructor(options: IntegrationManagerOptions = {}) {
    this.rootDir = options.persist === false ? null : options.rootDir ?? null;
    this.registerDescriptors();
  }

  // ---------------------------------------------------------------------------
  // API pública
  // ---------------------------------------------------------------------------

  /** Descriptores de los 5 adaptadores disponibles (copias defensivas). */
  listAvailable(): IntegrationDescriptor[] {
    return Array.from(this.descriptors.values(), (descriptor) => clone(descriptor));
  }

  /**
   * Estado de una integración para un proyecto. Nunca devuelve valores de
   * configuración ni de credenciales, solo nombres de lo que falta.
   */
  getStatus(
    adapterId: string,
    projectId: string,
    config: Record<string, unknown>
  ): IntegrationStatus {
    const descriptor = this.resolveAdapter(adapterId);
    const canonical = descriptor.adapter_id;
    const safeProjectId = isNonEmptyString(projectId) ? projectId : 'unknown-project';
    const safeConfig = config && typeof config === 'object' ? config : {};

    const issues = this.collectConfigIssues(descriptor, safeConfig);
    const missingConfig = issues.missingKeys;
    const missingCredentials = this.missingCredentials(descriptor);

    const persisted = this.loadRecord(safeProjectId, canonical);
    const canElevate =
      persisted !== null &&
      persisted.real_check_executed === true &&
      isElevatedState(persisted.state);

    let state: IntegrationState;
    let evidenceCount = 0;
    if (missingConfig.length > 0) {
      state = 'NOT_CONFIGURED';
    } else if (missingCredentials.length > 0) {
      state = 'CONFIGURED';
    } else if (canElevate && persisted) {
      state = persisted.state;
      evidenceCount = persisted.evidence_count;
    } else {
      state = 'AUTHENTICATED';
    }

    const diagnostics = this.buildDiagnostics(
      descriptor,
      state,
      missingConfig,
      missingCredentials,
      evidenceCount
    );

    const status: IntegrationStatus = {
      adapter_id: canonical,
      project_id: safeProjectId,
      state,
      missing_config: clone(missingConfig),
      missing_credentials: clone(missingCredentials),
      diagnostics,
      available_capabilities: clone(descriptor.capabilities),
      last_checked: new Date().toISOString(),
    };

    // Persistencia auditable del estado (sin secretos ni valores de config).
    this.saveRecord(safeProjectId, canonical, state, evidenceCount, canElevate);
    return status;
  }

  /** Valida la configuración requerida; no comprueba credenciales. */
  validateConfig(
    adapterId: string,
    config: Record<string, unknown>
  ): { valid: boolean; errors: string[] } {
    if (!this.aliases.has(adapterId)) {
      return { valid: false, errors: [`Adaptador desconocido: ${String(adapterId)}`] };
    }
    const descriptor = this.resolveAdapter(adapterId);
    const safeConfig = config && typeof config === 'object' ? config : {};
    const errors = this.collectConfigIssues(descriptor, safeConfig).errors;
    return { valid: errors.length === 0, errors: clone(errors) };
  }

  /** Pasos guiados y accionables para configurar un adaptador. */
  guideSetup(adapterId: string): string[] {
    const descriptor = this.resolveAdapter(adapterId);
    const steps = [
      `1. Registrar el adaptador "${descriptor.name}" (id: ${descriptor.adapter_id}, plataforma: ${descriptor.platform}).`,
      `2. Proporcionar la configuración requerida por proyecto: ${descriptor.required_config.join(', ')}.`,
      `3. Definir en el entorno del runner las variables de credenciales: ${descriptor.credential_env_vars.join(', ')}. No guardar sus valores en el repositorio.`,
      `4. Validar con validateConfig('${descriptor.adapter_id}', config) antes de consultar getStatus.`,
      `5. getStatus alcanza como máximo AUTHENTICATED sin una prueba real; usar verifyConnection con evidencia para CONNECTED/OPERATIONAL/VERIFIED.`,
      `6. Mantener el estado aislado por project_id (M-10); no reutilizar configuración ni credenciales entre proyectos.`,
    ];

    const writeCapabilities = descriptor.capabilities.filter((cap) => !cap.read_only);
    if (writeCapabilities.length > 0) {
      steps.push(
        `7. Las operaciones de escritura (${writeCapabilities.map((cap) => cap.id).join(', ')}) requieren aprobación humana explícita (human_approval_required).`
      );
    }
    return steps;
  }

  /** Capacidades declaradas de un adaptador (copia defensiva). */
  getCapabilities(adapterId: string): IntegrationCapability[] {
    return clone(this.resolveAdapter(adapterId).capabilities);
  }

  /**
   * Ejecuta una prueba real (proporcionada por el llamador) y solo eleva el
   * estado cuando success === true y hay evidencia. Sin prueba, el estado sigue siendo
   * AUTHENTICATED. Nunca asume conexión.
   */
  async verifyConnection(
    adapterId: string,
    projectId: string,
    config: Record<string, unknown>,
    probe: IntegrationProbe | undefined,
    targetState: ElevatedIntegrationState = 'CONNECTED'
  ): Promise<IntegrationStatus> {
    const descriptor = this.resolveAdapter(adapterId);
    const canonical = descriptor.adapter_id;
    const base = this.getStatus(canonical, projectId, config);

    if (base.state !== 'AUTHENTICATED' && !isElevatedState(base.state)) {
      return this.withDiagnostic(
        base,
        'No se ejecutó prueba real: faltan configuración o credenciales.'
      );
    }

    if (typeof probe !== 'function') {
      return this.withDiagnostic(
        base,
        'No se ejecutó prueba real: se requiere una función de verificación; el estado máximo es AUTHENTICATED.'
      );
    }

    let result: IntegrationProbeResult;
    try {
      result = await probe();
    } catch {
      this.clearPersistedState(base.project_id, canonical);
      return this.withDiagnostic(
        base,
        'La prueba real lanzó un error; el estado máximo es AUTHENTICATED (NO EVIDENCE = NO CONFIRMED RESULT).'
      );
    }

    const evidenceCount = Array.isArray(result?.evidence) ? result.evidence.length : 0;
    if (result?.success !== true || evidenceCount === 0) {
      this.clearPersistedState(base.project_id, canonical);
      return this.withDiagnostic(
        base,
        'Prueba real sin evidencia suficiente; el estado máximo es AUTHENTICATED (NO EVIDENCE = NO CONFIRMED RESULT).'
      );
    }

    const status: IntegrationStatus = {
      ...base,
      state: targetState,
      last_checked: new Date().toISOString(),
      diagnostics: [
        ...base.diagnostics.filter((line) => !line.startsWith('Estado AUTHENTICATED:')),
        `Verificación real ejecutada con ${evidenceCount} evidencia(s); estado elevado a ${targetState}.`,
      ],
    };
    this.saveRecord(base.project_id, canonical, targetState, evidenceCount, true);
    return status;
  }

  /** Directorio de estado de un proyecto (solo si la persistencia está activa). */
  getProjectDirectory(projectId: string): string {
    if (!this.rootDir) {
      throw new Error('La persistencia no está habilitada para este IntegrationManager');
    }
    return join(this.rootDir, projectSegment(projectId));
  }

  // ---------------------------------------------------------------------------
  // Descriptores (configuración y credenciales REALES de los adaptadores)
  // ---------------------------------------------------------------------------

  private registerDescriptors(): void {
    const read = (id: string, description: string): IntegrationCapability => ({
      id,
      description,
      read_only: true,
      human_approval_required: false,
    });
    const write = (id: string, description: string): IntegrationCapability => ({
      id,
      description,
      read_only: false,
      human_approval_required: true,
    });

    this.addDescriptor(
      {
        adapter_id: 'figma',
        name: 'Figma Adapter',
        platform: 'figma',
        required_config: ['file_key'],
        credential_env_vars: ['FIGMA_API_TOKEN'],
        capabilities: [
          read('figma.read_designs', 'Consultar diseños y páginas de un archivo Figma'),
          read('figma.read_components', 'Leer componentes y sus propiedades visuales'),
        ],
        dependencies: ['adapter-base (M-11)'],
      },
      [{ key: 'file_key', kind: 'string' }],
      ['ADAPTER-FIGMA-001']
    );

    this.addDescriptor(
      {
        adapter_id: 'database',
        name: 'Database Adapter',
        platform: 'database',
        required_config: ['engine', 'host', 'port', 'database', 'username'],
        credential_env_vars: ['DATABASE_URL'],
        capabilities: [
          read('database.read_query', 'Ejecutar consultas SELECT de solo lectura'),
          read('database.read_schema', 'Consultar metadatos del esquema'),
        ],
        dependencies: ['adapter-base (M-11)'],
      },
      [
        { key: 'engine', kind: 'string', allowed: ['postgresql', 'mysql', 'sqlite', 'mssql'] },
        { key: 'host', kind: 'string' },
        { key: 'port', kind: 'number' },
        { key: 'database', kind: 'string' },
        { key: 'username', kind: 'string' },
      ],
      ['ADAPTER-DATABASE-001']
    );

    this.addDescriptor(
      {
        adapter_id: 'cloudwatch',
        name: 'CloudWatch Adapter',
        platform: 'cloudwatch',
        required_config: ['region', 'log_group'],
        credential_env_vars: ['CLOUDWATCH_ACCESS_KEY', 'CLOUDWATCH_SECRET_KEY'],
        capabilities: [
          read('cloudwatch.query_logs', 'Consultar logs con filtros de nivel, tiempo y patrón'),
          read('cloudwatch.correlate_execution', 'Correlacionar logs con ejecuciones de Test Cases'),
          read('cloudwatch.detect_patterns', 'Detectar patrones recurrentes de errores'),
        ],
        dependencies: ['adapter-base (M-11)'],
      },
      [
        { key: 'region', kind: 'string' },
        { key: 'log_group', kind: 'string' },
      ],
      ['ADAPTER-CLOUDWATCH-001']
    );

    this.addDescriptor(
      {
        adapter_id: 'gitlab',
        name: 'GitLab Adapter',
        platform: 'gitlab',
        required_config: ['project_id'],
        credential_env_vars: ['GITLAB_API_TOKEN'],
        capabilities: [
          read('gitlab.read_projects', 'Listar proyectos y grupos'),
          read('gitlab.read_pipelines', 'Consultar pipelines y su estado'),
          read('gitlab.read_commits', 'Leer commits y merge requests'),
        ],
        dependencies: ['adapter-base (M-11)'],
      },
      [{ key: 'project_id', kind: 'id' }],
      ['ADAPTER-GITLAB-001']
    );

    this.addDescriptor(
      {
        adapter_id: 'jira-xray',
        name: 'Jira/Xray Adapter',
        platform: 'jira',
        required_config: ['project_key'],
        credential_env_vars: ['JIRA_API_TOKEN', 'JIRA_SERVER_URL'],
        capabilities: [
          read('jira.read_projects', 'Leer proyectos Jira'),
          read('jira.read_issues', 'Consultar incidencias por JQL o clave'),
          read('jira.read_test_cases', 'Leer Test Sets y Test Cases de Xray'),
          read('jira.read_test_results', 'Obtener resultados de ejecución Xray'),
          write('jira.create_issue', 'Crear incidencias en Jira'),
          write('jira.update_issue', 'Actualizar incidencias existentes'),
          write('jira.transition_issue', 'Transicionar el estado de una incidencia'),
          write('jira.add_comment', 'Agregar comentarios con evidencia'),
          write('jira.add_attachment', 'Adjuntar evidencia a una incidencia'),
          write('jira.sync_results', 'Sincronizar resultados de ejecución en Xray'),
        ],
        dependencies: ['adapter-base (M-11)', 'mcp (opcional)'],
      },
      [{ key: 'project_key', kind: 'string' }],
      ['ADAPTER-JIRA-XRAY-001', 'jira']
    );
  }

  private addDescriptor(
    descriptor: IntegrationDescriptor,
    rules: ConfigRule[],
    aliases: string[]
  ): void {
    this.descriptors.set(descriptor.adapter_id, descriptor);
    this.rules.set(descriptor.adapter_id, rules);
    this.aliases.set(descriptor.adapter_id, descriptor.adapter_id);
    for (const alias of aliases) {
      this.aliases.set(alias, descriptor.adapter_id);
    }
  }

  private resolveAdapter(adapterId: string): IntegrationDescriptor {
    const canonical = this.aliases.get(adapterId);
    if (!canonical) {
      throw new Error(`Adaptador desconocido: ${String(adapterId)}`);
    }
    const descriptor = this.descriptors.get(canonical);
    if (!descriptor) {
      throw new Error(`Descriptor no registrado: ${canonical}`);
    }
    return descriptor;
  }

  // ---------------------------------------------------------------------------
  // Validación y estado
  // ---------------------------------------------------------------------------

  private configValuePresent(value: unknown, rule: ConfigRule): boolean {
    if (rule.kind === 'number') {
      return typeof value === 'number' && Number.isFinite(value) && value > 0;
    }
    if (rule.kind === 'id') {
      return (
        (typeof value === 'string' && value.trim().length > 0) ||
        (typeof value === 'number' && Number.isFinite(value) && value > 0)
      );
    }
    return isNonEmptyString(value);
  }

  private collectConfigIssues(
    descriptor: IntegrationDescriptor,
    config: Record<string, unknown>
  ): { missingKeys: string[]; errors: string[] } {
    const missingKeys: string[] = [];
    const errors: string[] = [];
    const rules = this.rules.get(descriptor.adapter_id) ?? [];

    for (const rule of rules) {
      const value = config[rule.key];
      if (!this.configValuePresent(value, rule)) {
        missingKeys.push(rule.key);
        errors.push(
          `Configuración requerida ausente o inválida: ${rule.key} (adaptador ${descriptor.adapter_id})`
        );
        continue;
      }
      if (rule.allowed && !rule.allowed.includes(String(value))) {
        missingKeys.push(rule.key);
        errors.push(
          `Configuración inválida: ${rule.key} debe ser uno de ${rule.allowed.join(', ')}`
        );
      }
    }
    return { missingKeys, errors };
  }

  /** Comprueba existencia de variables de entorno sin leer/guardar sus valores. */
  private missingCredentials(descriptor: IntegrationDescriptor): string[] {
    return descriptor.credential_env_vars.filter((name) => {
      const value = process.env[name];
      return typeof value !== 'string' || value.trim().length === 0;
    });
  }

  private buildDiagnostics(
    descriptor: IntegrationDescriptor,
    state: IntegrationState,
    missingConfig: string[],
    missingCredentials: string[],
    evidenceCount: number
  ): string[] {
    const diagnostics: string[] = [];
    if (missingConfig.length > 0) {
      diagnostics.push(
        `Configuración incompleta para "${descriptor.name}": falta(n) ${missingConfig.join(', ')}. Proporcione estos valores por proyecto (M-10).`
      );
    }
    if (missingCredentials.length > 0) {
      diagnostics.push(
        `Credenciales ausentes para "${descriptor.name}": defina ${missingCredentials.join(', ')} en el entorno del runner. Los valores nunca se guardan ni se devuelven.`
      );
    }

    switch (state) {
      case 'NOT_CONFIGURED':
        diagnostics.push('Estado NOT_CONFIGURED: complete la configuración requerida antes de continuar.');
        break;
      case 'CONFIGURED':
        diagnostics.push('Estado CONFIGURED: complete las credenciales para alcanzar AUTHENTICATED.');
        break;
      case 'AUTHENTICATED':
        diagnostics.push(
          'Estado AUTHENTICATED: no se ejecutó ninguna prueba real; el estado máximo es AUTHENTICATED (NO EVIDENCE = NO CONFIRMED RESULT).'
        );
        diagnostics.push(
          'Ejecute verifyConnection con una prueba real y evidencia para CONNECTED/OPERATIONAL/VERIFIED.'
        );
        break;
      default:
        diagnostics.push(
          `Verificación real ejecutada con ${evidenceCount} evidencia(s); estado ${state} derivado de una prueba, no asumido.`
        );
        break;
    }
    return diagnostics;
  }

  private withDiagnostic(status: IntegrationStatus, diagnostic: string): IntegrationStatus {
    return {
      ...status,
      diagnostics: [...status.diagnostics, diagnostic],
    };
  }

  // ---------------------------------------------------------------------------
  // Persistencia JSON aislada por proyecto (M-10). Solo estado, sin secretos.
  // ---------------------------------------------------------------------------

  private storePath(projectId: string): string {
    return join(this.getProjectDirectory(projectId), STORE_FILE);
  }

  private loadRecord(projectId: string, adapterId: string): PersistedIntegration | null {
    if (!this.rootDir) {
      return null;
    }
    try {
      const file = this.storePath(projectId);
      if (!existsSync(file)) {
        return null;
      }
      const store = JSON.parse(readFileSync(file, 'utf8')) as IntegrationStoreFile;
      if (store.schema_version !== 1 || store.project_id !== projectId) {
        return null;
      }
      const record = store.integrations?.[adapterId];
      if (!record || record.adapter_id !== adapterId) {
        return null;
      }
      return record;
    } catch {
      return null;
    }
  }

  private saveRecord(
    projectId: string,
    adapterId: string,
    state: IntegrationState,
    evidenceCount: number,
    realCheckExecuted: boolean
  ): void {
    if (!this.rootDir) {
      return;
    }
    const file = this.storePath(projectId);
    const previous = this.loadRecord(projectId, adapterId);
    const store: IntegrationStoreFile = {
      schema_version: 1,
      project_id: projectId,
      integrations: {},
      updated_at: new Date().toISOString(),
    };

    if (existsSync(file)) {
      try {
        const existing = JSON.parse(readFileSync(file, 'utf8')) as IntegrationStoreFile;
        if (existing.schema_version === 1 && existing.project_id === projectId && existing.integrations) {
          store.integrations = existing.integrations;
        }
      } catch {
        // Archivo corrupto: se reconstruye con el estado actual.
      }
    }

    store.integrations[adapterId] = {
      adapter_id: adapterId,
      state,
      last_checked: new Date().toISOString(),
      real_check_executed: realCheckExecuted,
      evidence_count: previous && realCheckExecuted ? Math.max(previous.evidence_count, evidenceCount) : evidenceCount,
    };

    mkdirSync(join(this.rootDir, projectSegment(projectId)), { recursive: true });
    writeFileSync(file, JSON.stringify(store, null, 2), 'utf8');
  }

  private clearPersistedState(projectId: string, adapterId: string): void {
    if (!this.rootDir) {
      return;
    }
    const file = this.storePath(projectId);
    if (!existsSync(file)) {
      return;
    }
    try {
      const store = JSON.parse(readFileSync(file, 'utf8')) as IntegrationStoreFile;
      if (store.schema_version !== 1 || store.project_id !== projectId || !store.integrations) {
        return;
      }
      delete store.integrations[adapterId];
      store.updated_at = new Date().toISOString();
      writeFileSync(file, JSON.stringify(store, null, 2), 'utf8');
    } catch {
      // Si no se puede limpiar, el estado en memoria sigue siendo AUTHENTICATED.
    }
  }
}
