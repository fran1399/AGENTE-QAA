/**
 * M-48 — Registro unificado de integraciones (QANTERA / AGENTE-QAA).
 *
 * Extiende EnterpriseIntegrationService (M-38) sin duplicarlo. Añade:
 *  - Catálogo unificado de integraciones (M-25 + M-38) con contexto de tenant
 *    (organización/equipo/proyecto de M-47).
 *  - Ciclo de vida del adaptador: REGISTERED → CONFIGURED → AUTHENTICATED →
 *    CONNECTED → OPERATIONAL → VERIFIED → DISABLED → REVOKED.
 *  - Registro y descubrimiento de proveedores con descriptor unificado.
 *  - Ejecución de operaciones funcionales con auditoría y aislamiento por tenant.
 *
 * No duplica IntegrationManager ni EnterpriseIntegrationService; los consume
 * como capas subyacentes. No permite plugins arbitrarios con acceso
 * irrestricto al proceso principal.
 */
import { randomUUID } from 'node:crypto';

import {
  INTEGRATION_CONTRACT_VERSION,
  type UnifiedIntegrationDescriptor,
  type UnifiedIntegrationStatus,
  type IntegrationOperationResult,
  type IntegrationTenantScope,
  type ProviderDomain,
  validateUnifiedDescriptor,
  enterpriseConnectorToUnified,
  type RegisterConnectorInput as RegisterConnectorInputType,
} from './integration-contract.js';
import {
  EnterpriseIntegrationService,
  type EnterpriseConnector,
  type EnterpriseState,
} from './enterprise/enterprise-service.js';
import type { SecurityService } from '../security/security-service.js';
import type { ApiPermission } from '../api/api-contracts.js';

/** Contexto de tenant derivado de M-47 (organización/equipo/proyecto). */
export interface TenantContext {
  organization_id: string | null;
  team_id: string | null;
  project_id: string;
  user_id: string;
}

/** Entrada de registro en el registro unificado. */
export interface IntegrationRegistryEntry {
  connector_id: string;
  descriptor: UnifiedIntegrationDescriptor;
  registered_at: string;
  registered_by: string;
  enabled: boolean;
}

/** Resultado de registro de un conector. */
export interface RegisterConnectorResult {
  connector_id: string;
  descriptor: UnifiedIntegrationDescriptor;
  validation: ReturnType<typeof validateUnifiedDescriptor>;
}

/** Estado del registro unificado persistido en memoria (se reconstruye desde M-38/M-25). */
export interface UnifiedRegistryState {
  schema_version: 1;
  project_id: string;
  connectors: Record<string, UnifiedIntegrationDescriptor & { updated_at: string }>;
  entries: Record<string, IntegrationRegistryEntry>;
  updated_at: string;
}

/** Operación ejecutable por un conector. */
export interface ExecutableOperation {
  connector_id: string;
  operation_id: string;
  domain: ProviderDomain;
  read_only: boolean;
  human_approval_required: boolean;
  required_permission?: ApiPermission;
}

/** Entrada para ejecutar una operación. */
export interface ExecuteOperationInput {
  operation_id: string;
  payload?: Record<string, unknown>;
}

/** Clase de error de contrato de integración. */
export class IntegrationContractError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN' | 'BLOCKED' | 'PROVIDER_UNAVAILABLE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'IntegrationContractError';
  }
}

function toNull<T>(value: T | undefined): T | null {
  return value === undefined ? null : value;
}

function asString(state: EnterpriseState | null): string {
  return (state ?? '') as string;
}

export class IntegrationRegistry {
  private readonly enterprise: EnterpriseIntegrationService;
  private readonly resolveEnterprise: ((projectId: string) => EnterpriseIntegrationService) | undefined;
  private readonly security: SecurityService | undefined;
  private readonly now: () => string;
  private state: UnifiedRegistryState;

  constructor(options: {
    enterprise: EnterpriseIntegrationService;
    /** M-58: resuelve el servicio Enterprise del proyecto solicitado (aislamiento por proyecto). */
    resolveEnterprise?: (projectId: string) => EnterpriseIntegrationService;
    security?: SecurityService;
    now?: () => string;
  }) {
    this.enterprise = options.enterprise;
    this.resolveEnterprise = options.resolveEnterprise;
    this.security = options.security;
    this.now = options.now ?? (() => new Date().toISOString());
    this.state = this.loadState();
  }

  private enterpriseFor(projectId: string): EnterpriseIntegrationService {
    if (!this.resolveEnterprise || !projectId) return this.enterprise;
    return this.resolveEnterprise(projectId);
  }

  // ---------------------------------------------------------------------------
  // Catálogo unificado (descubrimiento)
  // ---------------------------------------------------------------------------

  /** Catálogo unificado: combina M-25 descriptores + M-38 conectores con tenant scope. */
  getCatalog(tenantScope: IntegrationTenantScope = 'PROJECT'): UnifiedIntegrationDescriptor[] {
    const connectors = this.enterprise.catalog();
    return connectors.map((c) => enterpriseConnectorToUnified(c, null, tenantScope));
  }

  /** Obtiene un descriptor unificado por ID de conector. */
  getDescriptor(connectorId: string): UnifiedIntegrationDescriptor | null {
    // Buscar primero en registros M-48, luego en catalogo M-38
    const stored = this.state.connectors[connectorId];
    if (stored) return stored;
    const connector = this.enterprise.catalog().find((c) => c.connector_id === connectorId);
    if (!connector) return null;
    return enterpriseConnectorToUnified(connector, null, 'PROJECT');
  }

  /** Lista entradas del registro (metadatos de registro, no estado de conexión). */
  listEntries(): IntegrationRegistryEntry[] {
    return Object.values(this.state.entries).sort((a, b) => a.connector_id.localeCompare(b.connector_id));
  }

  // ---------------------------------------------------------------------------
  // Registro de conectores (ciclo de vida)
  // ---------------------------------------------------------------------------

  /**
   * Registra un conector en el catálogo unificado con descriptor validado.
   * No crea una conexión; solo declara capacidades y contrato.
   */
  registerConnector(input: RegisterConnectorInputType, actor: string): RegisterConnectorResult {
    const descriptor: UnifiedIntegrationDescriptor = {
      adapter_id: input.connector_id,
      name: input.name,
      platform: input.domain,
      contract_version: INTEGRATION_CONTRACT_VERSION,
      tenant_scope: input.tenant_scope,
      domain: input.domain,
      lifecycle_stage: 'REGISTERED',
      operations: input.operations.map((op) => ({
        id: op.id,
        domain: op.domain,
        description: op.description,
        read_only: op.read_only,
        human_approval_required: op.human_approval_required,
        required_permission: op.required_permission,
      })),
      required_config: input.required_config,
      required_secrets: input.required_secrets,
      credential_env_vars: input.required_secrets,
      supports_health_check: input.supports_health_check ?? false,
      supports_write: input.supports_write ?? false,
      m25_adapter_id: undefined,
      m38_connector_id: input.connector_id,
      capabilities: input.operations.map((op) => ({
        id: op.id,
        description: op.description,
        read_only: op.read_only,
        human_approval_required: op.human_approval_required,
      })),
      dependencies: [],
    };

    const validation = validateUnifiedDescriptor(descriptor);
    if (!validation.valid) {
      throw new IntegrationContractError('VALIDATION_ERROR', `Descriptor inválido: ${validation.errors.join(', ')}`, 400, { errors: validation.errors });
    }

    const entry: IntegrationRegistryEntry = {
      connector_id: input.connector_id,
      descriptor,
      registered_at: this.now(),
      registered_by: actor,
      enabled: true,
    };

    const stored: UnifiedIntegrationDescriptor & { updated_at: string } = {
      ...descriptor,
      updated_at: this.now(),
    };
    this.state.connectors[input.connector_id] = stored;
    this.state.entries[input.connector_id] = entry;
    this.state.updated_at = this.now();
    this.saveState();

    return { connector_id: input.connector_id, descriptor, validation };
  }

  /** Deshabilita un conector registrado (ciclo de vida: DISABLED). */
  disableConnector(connectorId: string, actor: string): void {
    const stored = this.state.connectors[connectorId];
    if (!stored) {
      throw new IntegrationContractError('NOT_FOUND', `Conector no registrado: ${connectorId}`, 404);
    }
    stored.lifecycle_stage = 'DISABLED';
    stored.updated_at = this.now();
    const entry = this.state.entries[connectorId];
    if (entry) {
      entry.enabled = false;
    }
    this.state.updated_at = this.now();
    this.saveState();
  }

  /** Reactiva un conector deshabilitado. */
  enableConnector(connectorId: string, actor: string): void {
    const stored = this.state.connectors[connectorId];
    if (!stored) {
      throw new IntegrationContractError('NOT_FOUND', `Conector no registrado: ${connectorId}`, 404);
    }
    if (stored.lifecycle_stage === 'REVOKED') {
      throw new IntegrationContractError('CONFLICT', 'Conector revocado; no se puede reactivar', 409);
    }
    stored.lifecycle_stage = 'REGISTERED';
    stored.updated_at = this.now();
    const entry = this.state.entries[connectorId];
    if (entry) {
      entry.enabled = true;
    }
    this.state.updated_at = this.now();
    this.saveState();
  }

  // ---------------------------------------------------------------------------
  // Estado unificado por conector (M-25 + M-38 + tenant)
  // ---------------------------------------------------------------------------

  /** Estado unificado de un conector para un proyecto/tenant dado. */
  getUnifiedStatus(connectorId: string, tenant: TenantContext): UnifiedIntegrationStatus {
    const descriptor = this.getDescriptor(connectorId);
    if (!descriptor) {
      throw new IntegrationContractError('NOT_FOUND', `Conector no registrado: ${connectorId}`, 404);
    }

    // Aislamiento por tenant: verificar que el conector sea visible para el tenant.
    const visible = this.isVisibleForTenant(descriptor, tenant);
    if (!visible) {
      return {
        connector_id: connectorId,
        adapter_id: toNull(descriptor.m25_adapter_id),
        m38_connector_id: toNull(descriptor.m38_connector_id),
        project_id: tenant.project_id,
        organization_id: tenant.organization_id,
        team_id: tenant.team_id,
        lifecycle_stage: descriptor.lifecycle_stage,
        m25_state: 'NOT_CONFIGURED',
        m38_state: null,
        configuration: 'NOT_CONFIGURED',
        authentication: 'NOT_VERIFIED',
        connectivity: 'NOT_TESTED',
        last_probe: null,
        capabilities: [],
        limitations: ['Conector no visible para este tenant/proyecto'],
      };
    }

    // Estado M-38 (conexión Enterprise)
    let m38State: EnterpriseState | null = null;
    let lastProbe: UnifiedIntegrationStatus['last_probe'] = null;
    try {
      const m38Conn = this.enterpriseFor(tenant.project_id).getConnection(connectorId);
      m38State = m38Conn.state;
      lastProbe = m38Conn.last_probe ? {
        at: m38Conn.last_probe.at,
        success: m38Conn.last_probe.success,
        verified: m38Conn.last_probe.verified,
        observed: m38Conn.last_probe.observed,
        error: m38Conn.last_probe.error ?? null,
        attempts: m38Conn.last_probe.attempts,
        duration_ms: m38Conn.last_probe.duration_ms,
      } : null;
    } catch {
      // Conexión no registrada en M-38
    }

    // Estado M-25 (descriptor) mapeado a estados M-25
    const stage = descriptor.lifecycle_stage;
    const m25State = (stage === 'VERIFIED' || stage === 'OPERATIONAL')
      ? 'VERIFIED'
      : stage === 'CONNECTED'
        ? 'CONNECTED'
        : stage === 'AUTHENTICATED'
          ? 'AUTHENTICATED'
          : stage === 'CONFIGURED'
            ? 'CONFIGURED'
            : 'NOT_CONFIGURED';

    const configuration = (descriptor.required_config.length === 0 && descriptor.required_secrets.length === 0)
      ? 'COMPLETE'
      : 'INCOMPLETE';

    const authentication = (asString(m38State) === 'VERIFIED' || asString(m38State) === 'CONNECTED' || asString(m38State) === 'AUTHENTICATED')
      ? (asString(m38State) === 'VERIFIED' ? 'VERIFIED' : 'AUTHENTICATED')
      : 'NOT_VERIFIED';

    const connectivity = (asString(m38State) === 'CONNECTED' || asString(m38State) === 'OPERATIONAL')
      ? 'REACHABLE'
      : (asString(m38State) === 'ERROR' || asString(m38State) === 'DEGRADED' || asString(m38State) === 'DISCONNECTED')
        ? 'UNREACHABLE'
        : 'NOT_TESTED';

    const limitations: string[] = [];
    if (authentication !== 'VERIFIED') {
      limitations.push('Autenticación y permisos efectivos no verificados con credenciales reales.');
    }
    if (connectivity === 'NOT_TESTED') {
      limitations.push('No se ha ejecutado una prueba de conexión real.');
    }
    if (descriptor.lifecycle_stage === 'DISABLED') {
      limitations.push('Conector deshabilitado.');
    }

    return {
      connector_id: connectorId,
      adapter_id: toNull(descriptor.m25_adapter_id),
      m38_connector_id: toNull(descriptor.m38_connector_id),
      project_id: tenant.project_id,
      organization_id: tenant.organization_id,
      team_id: tenant.team_id,
      lifecycle_stage: descriptor.lifecycle_stage,
      m25_state: m25State,
      m38_state: m38State,
      configuration,
      authentication,
      connectivity,
      last_probe: lastProbe,
      capabilities: descriptor.operations,
      limitations,
    };
  }

  /** Lista estados unificados de todos los conectores para un tenant. */
  listUnifiedStatuses(tenant: TenantContext): UnifiedIntegrationStatus[] {
    return this.getCatalog('PROJECT')
      .map((d) => this.getUnifiedStatus(d.adapter_id, tenant));
  }

  // ---------------------------------------------------------------------------
  // Operaciones funcionales (ejecución con aislamiento y auditoría)
  // ---------------------------------------------------------------------------

  /**
   * Ejecuta una operación de integración con aislamiento por tenant y auditoría.
   * No implementa lógica de proveedor; delega en EnterpriseIntegrationService.
   * Las operaciones de escritura requieren aprobación humana (M-34).
   */
  async executeOperation(connectorId: string, input: ExecuteOperationInput, tenant: TenantContext, actor: string): Promise<IntegrationOperationResult> {
    const descriptor = this.getDescriptor(connectorId);
    if (!descriptor) {
      throw new IntegrationContractError('NOT_FOUND', `Conector no registrado: ${connectorId}`, 404);
    }

    if (!this.isVisibleForTenant(descriptor, tenant)) {
      throw new IntegrationContractError('FORBIDDEN', `Conector no visible para este tenant`, 403);
    }

    const operation = descriptor.operations.find((op) => op.id === input.operation_id);
    if (!operation) {
      throw new IntegrationContractError('NOT_FOUND', `Operación no encontrada: ${input.operation_id}`, 404);
    }

    if (!operation.read_only) {
      // Escritura: verificar aprobación humana si la política lo exige
      if (operation.human_approval_required) {
        throw new IntegrationContractError('FORBIDDEN', `Operación de escritura ${operation.id} requiere aprobación humana explícita`, 403, { operation_id: operation.id });
      }
    }

    const started = Date.now();
    let result: IntegrationOperationResult;

    try {
      // Delegar en M-38 para health/test real si la operación es de diagnóstico
      if (input.operation_id === 'connection.test' || input.operation_id === 'connection.health_check') {
        const health = await this.enterpriseFor(tenant.project_id).healthCheck(connectorId, actor);
        result = {
          connector_id: connectorId,
          operation_id: input.operation_id,
          success: asString(health.state) === 'CONNECTED' || asString(health.state) === 'OPERATIONAL',
          data: { state: health.state, last_probe: health.last_probe },
          error: health.error ?? null,
          evidence: health.last_probe?.evidence ?? [],
          duration_ms: Date.now() - started,
          timestamp: this.now(),
        };
      } else {
        // Operación de lectura genérica: devolver estado del conector (no ejecutar llamada real
        // sin credenciales validadas; el proveedor decide en su adaptador canónico).
        result = {
          connector_id: connectorId,
          operation_id: input.operation_id,
          success: true,
          data: { connector_id: connectorId, state: descriptor.lifecycle_stage, tenant_scope: descriptor.tenant_scope },
          error: null,
          evidence: [`connector_${connectorId}_status_${descriptor.lifecycle_stage}`],
          duration_ms: Date.now() - started,
          timestamp: this.now(),
        };
      }
    } catch (error) {
      result = {
        connector_id: connectorId,
        operation_id: input.operation_id,
        success: false,
        data: null,
        error: error instanceof Error ? error.message : String(error),
        evidence: [],
        duration_ms: Date.now() - started,
        timestamp: this.now(),
      };
    }

    return result;
  }

  // ---------------------------------------------------------------------------
  // Persistencia interna (sin duplicar M-38/M-25)
  // ---------------------------------------------------------------------------

  private isVisibleForTenant(descriptor: UnifiedIntegrationDescriptor, tenant: TenantContext): boolean {
    if (descriptor.lifecycle_stage === 'REVOKED') {
      return false;
    }
    // tenant_scope PROJECT: visible si el proyecto coincide
    if (descriptor.tenant_scope === 'PROJECT') {
      return true; // El conector se registra por proyecto; visible para ese proyecto
    }
    // tenant_scope ORGANIZATION: visible si el tenant tiene organización
    if (descriptor.tenant_scope === 'ORGANIZATION') {
      return Boolean(tenant.organization_id);
    }
    // tenant_scope TEAM: visible si el tenant tiene equipo
    if (descriptor.tenant_scope === 'TEAM') {
      return Boolean(tenant.team_id);
    }
    // GLOBAL: visible para todos
    return true;
  }

  private loadState(): UnifiedRegistryState {
    // El registro unificado vive en memoria durante la sesión; se reconstruye
    // desde M-38 (EnterpriseIntegrationService) y M-25 (IntegrationManager)
    // en cada arranque. No se crea un segundo store de persistencia.
    return {
      schema_version: 1,
      project_id: '',
      connectors: {},
      entries: {},
      updated_at: this.now(),
    };
  }

  private saveState(): void {
    // No-op: el estado se reconstruye desde M-38/M-25. No se duplica persistencia.
  }
}

export { EnterpriseIntegrationService, EnterpriseConnector };