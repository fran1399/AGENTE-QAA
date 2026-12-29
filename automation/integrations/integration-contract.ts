/**
 * M-48 — Contrato unificado de integración (QANTERA / AGENTE-QAA).
 *
 * Arquitectura basada en M-25 (IntegrationManager) y M-38
 * (EnterpriseIntegrationService) sin duplicar ninguno. Añade:
 *  - Descriptor de capacidades con alcance de tenant/organización (M-47).
 *  - Ciclo de vida del adaptador (register → configure → authenticate → connect
 *    → operate → verify → revoke).
 *  - Registro y descubrimiento unificado de proveedores.
 *  - Contrato de operaciones funcionales por dominio de proveedor.
 *
 * No instancia adaptadores alternativos; usa el adaptador canónico existente por
 * familia. No permite plugins arbitrarios con acceso irrestricto al proceso.
 */
import type { ApiPermission } from '../api/api-contracts.js';
import type { IntegrationCapability, IntegrationDescriptor } from './integration-base.js';
import type { EnterpriseConnector, EnterpriseState } from './enterprise/enterprise-service.js';

/** Versión del contrato de integración unificado. */
export const INTEGRATION_CONTRACT_VERSION = '1.0.0';

/** Alcance de visibilidad de una integración. */
export type IntegrationTenantScope = 'GLOBAL' | 'ORGANIZATION' | 'TEAM' | 'PROJECT';

/** Etapas del ciclo de vida del adaptador (en orden de confianza). */
export type IntegrationLifecycleStage =
  | 'REGISTERED'
  | 'CONFIGURED'
  | 'AUTHENTICATED'
  | 'CONNECTED'
  | 'OPERATIONAL'
  | 'VERIFIED'
  | 'DISABLED'
  | 'REVOKED';

/** Dominio funcional de un proveedor. */
export type ProviderDomain =
  | 'work-management'
  | 'source-control-ci'
  | 'design'
  | 'observability'
  | 'database';

/** Operación funcional declarada de un proveedor. */
export interface ProviderOperation {
  id: string;
  domain: ProviderDomain;
  description: string;
  read_only: boolean;
  human_approval_required: boolean;
  /** Permiso M-34 necesario para ejecutar la operación. */
  required_permission?: ApiPermission;
}

/** Descriptor unificado de un adaptador (extiende M-25 IntegrationDescriptor). */
export interface UnifiedIntegrationDescriptor extends IntegrationDescriptor {
  contract_version: string;
  tenant_scope: IntegrationTenantScope;
  domain: ProviderDomain;
  lifecycle_stage: IntegrationLifecycleStage;
  operations: ProviderOperation[];
  required_config: string[];
  required_secrets: string[];
  supports_health_check: boolean;
  supports_write: boolean;
  m25_adapter_id?: string;
  m38_connector_id?: string;
}

/** Resultado de un catálogo unificado de integraciones. */
export interface UnifiedIntegrationCatalog {
  contract_version: string;
  connectors: UnifiedIntegrationDescriptor[];
  generated_at: string;
}

/** Estado de una conexión de integración unificado (M-25 + M-38). */
export interface UnifiedIntegrationStatus {
  connector_id: string;
  adapter_id: string | null;
  m38_connector_id: string | null;
  project_id: string;
  organization_id: string | null;
  team_id: string | null;
  lifecycle_stage: IntegrationLifecycleStage;
  m25_state: string;
  m38_state: EnterpriseState | null;
  configuration: 'COMPLETE' | 'INCOMPLETE' | 'NOT_CONFIGURED';
  authentication: 'VERIFIED' | 'AUTHENTICATED' | 'NOT_VERIFIED';
  connectivity: 'REACHABLE' | 'UNREACHABLE' | 'NOT_TESTED';
  last_probe: {
    at: string | null;
    success: boolean | null;
    verified: boolean | null;
    observed: string | null;
    error: string | null;
    attempts: number | null;
    duration_ms: number | null;
  } | null;
  capabilities: ProviderOperation[];
  limitations: string[];
}

/** Entrada de registro de un adaptador en el catálogo unificado. */
export interface IntegrationRegistryEntry {
  connector_id: string;
  descriptor: UnifiedIntegrationDescriptor;
  registered_at: string;
  registered_by: string;
  enabled: boolean;
}

/** Resultado de una operación de integración ejecutada. */
export interface IntegrationOperationResult {
  connector_id: string;
  operation_id: string;
  success: boolean;
  data: unknown;
  error: string | null;
  evidence: string[];
  duration_ms: number;
  timestamp: string;
}

/** Error de operación de integración. */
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

/** Configuración requerida para registrar un adaptador en el catálogo unificado. */
export interface RegisterConnectorInput {
  connector_id: string;
  name: string;
  domain: ProviderDomain;
  tenant_scope: IntegrationTenantScope;
  description?: string;
  operations: ProviderOperation[];
  required_config: string[];
  required_secrets: string[];
  supports_health_check?: boolean;
  supports_write?: boolean;
  m25_adapter_id?: string;
  m38_connector_id?: string;
}

/** Entrada para configurar una conexión. */
export interface ConfigureConnectionInput {
  name?: string;
  config?: Record<string, unknown>;
  secrets?: Record<string, string | null>;
}

/** Entrada para ejecutar una operación. */
export interface ExecuteOperationInput {
  operation_id: string;
  payload?: Record<string, unknown>;
}

/** Resultado de validación de contrato de adaptador. */
export interface AdapterContractValidation {
  adapter_id: string;
  contract_version: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Valida que un descriptor unificado respete el contrato M-48:
 *  - connector_id único y con formato válido
 *  - operaciones con IDs únicos dentro del descriptor
 *  - operaciones de escritura requieren human_approval_required
 *  - required_secrets no incluye claves que parezcan configuración
 *  - tenant_scope válido
 */
export function validateUnifiedDescriptor(descriptor: UnifiedIntegrationDescriptor): AdapterContractValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!/^[A-Za-z0-9_-]+$/.test(descriptor.adapter_id)) {
    errors.push(`adapter_id inválido: ${descriptor.adapter_id}`);
  }
  if (!descriptor.contract_version) {
    errors.push('contract_version es obligatorio');
  }
  if (descriptor.contract_version !== INTEGRATION_CONTRACT_VERSION) {
    warnings.push(`contract_version ${descriptor.contract_version} difiere del contrato vigente ${INTEGRATION_CONTRACT_VERSION}`);
  }
  if (!['GLOBAL', 'ORGANIZATION', 'TEAM', 'PROJECT'].includes(descriptor.tenant_scope)) {
    errors.push(`tenant_scope inválido: ${descriptor.tenant_scope}`);
  }
  if (!['work-management', 'source-control-ci', 'design', 'observability', 'database'].includes(descriptor.domain)) {
    errors.push(`domain inválido: ${descriptor.domain}`);
  }

  const operationIds = new Set<string>();
  for (const op of descriptor.operations) {
    if (operationIds.has(op.id)) {
      errors.push(`Operación duplicada: ${op.id}`);
    }
    operationIds.add(op.id);
    if (!op.read_only && !op.human_approval_required) {
      errors.push(`Operación de escritura ${op.id} debe tener human_approval_required: true`);
    }
    if (!op.required_permission && !op.read_only) {
      warnings.push(`Operación de escritura ${op.id} sin required_permission declarado`);
    }
    if (!op.domain) {
      errors.push(`Operación ${op.id} sin domain declarado`);
    }
  }

  const secretPattern = /token|secret|password|credential|api[_-]?key|private[_-]?key/i;
  for (const secret of descriptor.required_secrets) {
    if (!secretPattern.test(secret)) {
      warnings.push(`required_secrets ${secret} no parece una credencial`);
    }
    if (descriptor.required_config.includes(secret)) {
      errors.push(`${secret} aparece tanto en required_config como en required_secrets`);
    }
  }

  return {
    adapter_id: descriptor.adapter_id,
    contract_version: descriptor.contract_version,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/** Mapea familias de conectores M-38 a dominios de proveedor M-48 validos. */
export function familyToDomain(family: string): ProviderDomain {
  const mapping: Record<string, ProviderDomain> = {
    jira: 'work-management',
    gitlab: 'source-control-ci',
    github: 'source-control-ci',
    figma: 'design',
    cloudwatch: 'observability',
    database: 'database',
  };
  return mapping[family.toLowerCase()] ?? 'work-management';
}

/** Convierte un EnterpriseConnector (M-38) a UnifiedIntegrationDescriptor. */
export function enterpriseConnectorToUnified(
  connector: EnterpriseConnector,
  m25Descriptor: IntegrationDescriptor | null,
  tenantScope: IntegrationTenantScope = 'PROJECT',
): UnifiedIntegrationDescriptor {
  const familyLower = connector.family.toLowerCase();
  const domainMap: Record<string, ProviderDomain> = {
    jira: 'work-management',
    gitlab: 'source-control-ci',
    github: 'source-control-ci',
    figma: 'design',
    cloudwatch: 'observability',
    database: 'database',
  };
  const domain: ProviderDomain = domainMap[familyLower] ?? 'work-management';
  const operations: ProviderOperation[] = connector.capabilities.map((cap) => ({
    id: cap.id,
    domain,
    description: cap.description,
    read_only: cap.read_only,
    human_approval_required: cap.human_approval_required,
  }));

  return {
    adapter_id: connector.adapter_id ?? connector.connector_id,
    name: connector.name,
    platform: connector.family,
    contract_version: connector.contract_version,
    tenant_scope: tenantScope,
    domain: (connector.family.toLowerCase() as ProviderDomain),
    lifecycle_stage: 'REGISTERED',
    operations,
    required_config: connector.required_config,
    required_secrets: connector.required_secrets,
    credential_env_vars: m25Descriptor?.credential_env_vars ?? connector.required_secrets,
    supports_health_check: connector.supports_health_check,
    supports_write: connector.supports_write,
    m25_adapter_id: connector.adapter_id ?? undefined,
    m38_connector_id: connector.connector_id ?? undefined,
    capabilities: m25Descriptor
      ? m25Descriptor.capabilities
      : operations.map((op) => ({
          id: op.id,
          description: op.description,
          read_only: op.read_only,
          human_approval_required: op.human_approval_required,
        })),
    dependencies: m25Descriptor ? m25Descriptor.dependencies : [],
  };
}

/** Dominios funcionales con operaciones de ejemplo (no duplican adaptadores). */
export const PROVIDER_DOMAINS: Record<ProviderDomain, { label: string; description: string }> = {
  'work-management': {
    label: 'Gestión de trabajo',
    description: 'Proyectos, historias, requisitos, incidencias y vinculaciones de ejecución.',
  },
  'source-control-ci': {
    label: 'Control de código y CI',
    description: 'Repositorios, ramas, commits, pipelines, jobs y asociación de ejecuciones QA con builds.',
  },
  'design': {
    label: 'Diseño',
    description: 'Archivos y componentes Figma vinculados con requisitos.',
  },
  'observability': {
    label: 'Observabilidad',
    description: 'Logs, eventos, correlación de errores con ejecuciones QA y métricas.',
  },
  'database': {
    label: 'Bases de datos',
    description: 'Conexiones seguras, consultas de solo lectura por defecto, límites de tiempo y resultados.',
  },
};
