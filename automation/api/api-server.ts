/**
 * M-31 - Servidor HTTP de la API central de servicios QA.
 *
 * Dependencias: solo Node stdlib. La tabla de rutas declara metodo, permiso,
 * alcance de proyecto y riesgo; el dispatcher valida, autoriza, limita,
 * normaliza y audita. Los handlers delegan en QaApiServices.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { resolve as resolvePath } from 'node:path';

import { ApiError } from './api-errors.js';
import {
  authenticateBearer,
  principalCan,
  principalCanAccessProject,
  RateLimiter,
} from './api-auth.js';
import { AuditLog } from './api-audit.js';
import { buildOpenApi, type OpenApiRoute } from './api-openapi.js';
import { QaApiServices } from './api-services.js';
import { API_PERMISSIONS, API_VERSION, type ApiAuditRecord, type ApiPermission, type ApiPrincipal, type ApiRole, type ApiServerConfig, type ApiPagination } from './api-contracts.js';
import type { PipelineService } from '../pipeline/pipeline-service.js';
import { SecurityError, SecurityService } from '../security/security-service.js';
import { QualityError } from '../quality/continuous-quality-service.js';
import { EnterpriseIntegrationError } from '../integrations/enterprise/enterprise-service.js';
import { AgentRuntimeError } from '../agents/agent-runtime.js';
import { AssistantConversationError } from '../assistant/assistant-conversations.js';
import { CatalogError } from '../catalog/visual-catalog.js';
import { TestManagementError } from '../catalog/test-management.js';
import { assertTransportConfig, securityHeaders } from './transport-security.js';
import { IdentityService, type OidcIdentityConfig } from '../security/identity-service.js';
import { OidcFlowError, OidcValidationError } from '../security/oidc-validator.js';
import { TenantService } from '../security/multitenant-service.js';
import { TenantStore } from '../security/tenant-store.js';
import { TenantError } from '../security/multitenant-contracts.js';
import type {
  TenantContext,
  CreateOrganizationInput,
  CreateTeamInput,
  CreateMembershipInput,
  InviteUserInput,
  PublicMembership,
} from '../security/multitenant-contracts.js';
import { IntegrationContractError, IntegrationRegistry } from '../integrations/integration-registry.js';
import type { ExecuteOperationInput, TenantContext as IntegrationTenantContext } from '../integrations/integration-registry.js';
import { CommercialService } from '../commercial/commercial-service.js';
import { SandboxBillingProvider } from '../commercial/commercial-billing.js';
import type { CommercialStore } from '../commercial/commercial-service.js';
import type { PlanId } from '../commercial/commercial-contracts.js';

type HttpMethod = 'GET' | 'POST';
type Risk = 'LOW' | 'MEDIUM' | 'HIGH';

interface RouteContext {
  requestId: string;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  principal: ApiPrincipal | null;
  services: QaApiServices;
  config: ApiServerConfig;
  audit: AuditLog;
  security?: SecurityService;
  identity?: IdentityService;
  /** M-47: contexto de tenant derivado en servidor (nunca del cliente). */
  tenantContext?: TenantContext;
  /** M-47: servicio de multi-tenancy para operaciones de organizacion/equipo/miembro. */
  tenantService?: TenantService;
  /** M-48: registro unificado de integraciones. */
  integrationRegistry?: IntegrationRegistry;
  /** M-50: servicio de entitlements y limites comerciales. */
  commercialService?: CommercialService;
  /** M-50: proveedor de facturacion sandbox local. */
  sandboxBillingProvider?: SandboxBillingProvider;
  client_ip?: string;
  user_agent?: string;
}

interface RoutePayload {
  data: unknown;
  meta?: Record<string, unknown>;
  status?: number;
}

interface ApiRoute extends OpenApiRoute {
  method: HttpMethod;
  pattern: string;
  regex: RegExp;
  keys: string[];
  auth?: boolean;
  defaultStatus?: number;
  validateBody?: (body: unknown) => Record<string, unknown>;
  handler?: (ctx: RouteContext) => Promise<RoutePayload> | RoutePayload;
  stream?: (ctx: RouteContext, req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
}

export interface QaApiServerOptions {
  config: ApiServerConfig;
  services?: QaApiServices;
  pipeline?: PipelineService;
  /** M-34: si se omite se mantiene autenticacion legacy por API keys de config. */
  security?: SecurityService;
  /** M-45.7.3: servicio de identidad OIDC inyectado (o creado desde identityConfig + security). */
  identity?: IdentityService;
  identityConfig?: OidcIdentityConfig;
  oidcFetch?: (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  /** M-47: servicio de multi-tenancy para derivar el contexto de organizacion/equipo. */
  tenantService?: TenantService;
  /** M-48: registro unificado de integraciones (extiende M-25/M-38). */
  integrationRegistry?: IntegrationRegistry;
  /** M-50: servicio de entitlements y limites comerciales. */
  commercialService?: CommercialService;
  /** M-50: proveedor de facturacion sandbox local. */
  sandboxBillingProvider?: SandboxBillingProvider;
}

export interface QaApiServerAddress {
  host: string;
  port: number;
  base_url: string;
}

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = escaped.replace(/:([A-Za-z0-9_]+)/g, (_match, key: string) => {
    keys.push(key);
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${source}/?$`), keys };
}

function route(input: Omit<ApiRoute, 'regex' | 'keys'>): ApiRoute {
  const { regex, keys } = compile(input.pattern);
  return { ...input, regex, keys };
}

function ok(data: unknown, meta?: Record<string, unknown>, status?: number): RoutePayload {
  return { data, ...(meta ? { meta } : {}), ...(status ? { status } : {}) };
}

function page<T>(result: { items: T[]; pagination: ApiPagination }): RoutePayload {
  return ok(result.items, { pagination: result.pagination });
}

function project(ctx: RouteContext) {
  return ctx.services.project(ctx.params.projectId);
}

function queryInt(ctx: RouteContext, name: string): number | undefined {
  const raw = ctx.query.get(name);
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new ApiError('VALIDATION_ERROR', `${name} debe ser un entero >= 0`, 400, { details: { field: name } });
  }
  return value;
}

function queryString(ctx: RouteContext, name: string): string | undefined {
  const value = ctx.query.get(name);
  return value === null || value === '' ? undefined : value;
}

/** Aplica solo una prohibicion explicita; las aprobaciones se gestionan aparte. */
function enforceSecurityDeny(ctx: RouteContext, operation: string): void {
  if (!ctx.security) return;
  const projectId = ctx.params.projectId ?? queryString(ctx, 'project_id');
  if (!projectId) return;
  const decision = ctx.security.evaluateOperation(projectId, operation);
  if (decision.decision === 'DENY') {
    throw new ApiError('FORBIDDEN', `Operacion ${operation} denegada por politica`, 403, {
      details: { policy_id: decision.policy_id, reasons: decision.reasons },
    });
  }
}

/** Aplica la politica M-34 (si esta configurada) antes de una operacion. */
function enforceSecurityPolicy(ctx: RouteContext, operation: string): void {
  if (!ctx.security) return;
  const projectId = ctx.params.projectId ?? queryString(ctx, 'project_id');
  if (!projectId) return;
  const decision = ctx.security.evaluateOperation(projectId, operation);
  if (decision.decision === 'DENY') {
    throw new ApiError('FORBIDDEN', `Operacion ${operation} denegada por politica`, 403, {
      details: { policy_id: decision.policy_id, reasons: decision.reasons },
    });
  }
  if (decision.decision === 'REQUIRE_APPROVAL') {
    throw new ApiError('CONFLICT', `Operacion ${operation} requiere aprobacion administrativa`, 409, {
      details: { approval_required: true, policy_id: decision.policy_id, operation, project_id: projectId, reasons: decision.reasons },
    });
  }
}

// ---------------------------------------------------------------------------
// Validacion de entradas (allow-list de campos; nunca mass assignment)
// ---------------------------------------------------------------------------

function objectBody(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('VALIDATION_ERROR', 'El cuerpo debe ser un objeto JSON', 400);
  }
  return body as Record<string, unknown>;
}

function requiredString(obj: Record<string, unknown>, key: string, min = 1, max = 4000): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) {
    throw new ApiError('VALIDATION_ERROR', `${key} es obligatorio (string ${min}..${max})`, 400, { details: { field: key } });
  }
  return value.trim();
}

function optionalString(obj: Record<string, unknown>, key: string, max = 4000): string | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError('VALIDATION_ERROR', `${key} debe ser string <= ${max}`, 400, { details: { field: key } });
  }
  return value;
}

function optionalBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new ApiError('VALIDATION_ERROR', `${key} debe ser boolean`, 400, { details: { field: key } });
  return value;
}

function requiredBoolean(obj: Record<string, unknown>, key: string): boolean {
  const value = optionalBoolean(obj, key);
  if (value === undefined) throw new ApiError('VALIDATION_ERROR', `${key} es obligatorio (boolean)`, 400, { details: { field: key } });
  return value;
}

function optionalNumber(obj: Record<string, unknown>, key: string, min = 0): number | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new ApiError('VALIDATION_ERROR', `${key} debe ser number >= ${min}`, 400, { details: { field: key } });
  }
  return value;
}

function optionalStringArray(obj: Record<string, unknown>, key: string, maxItems = 500): string[] | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > maxItems || !value.every((v) => typeof v === 'string')) {
    throw new ApiError('VALIDATION_ERROR', `${key} debe ser string[] (max ${maxItems})`, 400, { details: { field: key } });
  }
  return value as string[];
}

function validateMissionCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const out: Record<string, unknown> = { objective: requiredString(obj, 'objective', 3) };
  const priority = optionalString(obj, 'priority', 20);
  if (priority) {
    if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(priority)) {
      throw new ApiError('VALIDATION_ERROR', 'priority invalida', 400, { details: { field: 'priority' } });
    }
    out.priority = priority;
  }
  if (obj.context !== undefined) {
    if (typeof obj.context !== 'object' || obj.context === null || Array.isArray(obj.context)) {
      throw new ApiError('VALIDATION_ERROR', 'context debe ser objeto', 400, { details: { field: 'context' } });
    }
    out.context = obj.context;
  }
  if (obj.budget !== undefined) {
    if (typeof obj.budget !== 'object' || obj.budget === null || Array.isArray(obj.budget)) {
      throw new ApiError('VALIDATION_ERROR', 'budget debe ser objeto', 400, { details: { field: 'budget' } });
    }
    out.budget = obj.budget;
  }
  if (obj.tasks !== undefined) {
    if (!Array.isArray(obj.tasks) || obj.tasks.length > 50) {
      throw new ApiError('VALIDATION_ERROR', 'tasks debe ser array (max 50)', 400, { details: { field: 'tasks' } });
    }
    out.tasks = obj.tasks.map((task, index) => {
      if (!task || typeof task !== 'object' || Array.isArray(task)) {
        throw new ApiError('VALIDATION_ERROR', `tasks[${index}] debe ser objeto`, 400);
      }
      const t = task as Record<string, unknown>;
      const objective = requiredString(t, 'objective', 3, 500);
      const workType = requiredString(t, 'work_type', 2, 40);
      return {
        objective,
        work_type: workType,
        ...(optionalString(t, 'task_id', 200) ? { task_id: optionalString(t, 'task_id', 200) } : {}),
        ...(t.inputs && typeof t.inputs === 'object' ? { inputs: t.inputs } : {}),
        ...(optionalStringArray(t, 'depends_on', 20) ? { depends_on: optionalStringArray(t, 'depends_on', 20) } : {}),
        ...(optionalStringArray(t, 'required_evidence', 20) ? { required_evidence: optionalStringArray(t, 'required_evidence', 20) } : {}),
        ...(optionalString(t, 'sensitive_action', 60) ? { sensitive_action: optionalString(t, 'sensitive_action', 60) } : {}),
        ...(optionalNumber(t, 'execution_limit_ms', 1000) !== undefined ? { execution_limit_ms: optionalNumber(t, 'execution_limit_ms', 1000) } : {}),
        ...(optionalStringArray(t, 'acceptance_criteria', 50) ? { acceptance_criteria: optionalStringArray(t, 'acceptance_criteria', 50) } : {}),
        ...(optionalStringArray(t, 'expected_results', 50) ? { expected_results: optionalStringArray(t, 'expected_results', 50) } : {}),
        ...(optionalStringArray(t, 'resource_locks', 20) ? { resource_locks: optionalStringArray(t, 'resource_locks', 20) } : {}),
      };
    });
  }
  return out;
}

function validateReason(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { reason: requiredString(obj, 'reason', 3, 1000) };
}

function validateApproval(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    approved: requiredBoolean(obj, 'approved'),
    reason: requiredString(obj, 'reason', 3, 1000),
  };
}

function validateExecutionCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const out: Record<string, unknown> = {};
  const idempotency = optionalString(obj, 'idempotency_key', 200);
  if (idempotency) out.idempotency_key = idempotency;
  const policy = optionalString(obj, 'policy_id', 200);
  if (policy) out.policy_id = policy;
  const eventType = optionalString(obj, 'event_type', 60);
  if (eventType) out.event_type = eventType;
  const requested = optionalStringArray(obj, 'requested_actions', 30);
  if (requested) out.requested_actions = requested;
  const ref = optionalString(obj, 'ref', 500);
  if (ref) out.ref = ref;
  const baseRef = optionalString(obj, 'base_ref', 500);
  if (baseRef) out.base_ref = baseRef;
  const headSha = optionalString(obj, 'head_sha', 200);
  if (headSha) out.head_sha = headSha;
  if (obj.changed_files !== undefined) {
    if (!Array.isArray(obj.changed_files) || obj.changed_files.length > 500) {
      throw new ApiError('VALIDATION_ERROR', 'changed_files debe ser array (max 500)', 400);
    }
    out.changed_files = obj.changed_files.map((file, index) => {
      if (!file || typeof file !== 'object' || Array.isArray(file)) {
        throw new ApiError('VALIDATION_ERROR', `changed_files[${index}] invalido`, 400);
      }
      const f = file as Record<string, unknown>;
      const path = requiredString(f, 'path', 1, 1000);
      const changeType = requiredString(f, 'change_type', 3, 20);
      if (!['added', 'modified', 'deleted', 'renamed'].includes(changeType)) {
        throw new ApiError('VALIDATION_ERROR', `changed_files[${index}].change_type invalido`, 400);
      }
      return { path, change_type: changeType };
    });
  }
  return out;
}

function validateAutomationGenerate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const out: Record<string, unknown> = { design_id: requiredString(obj, 'design_id', 1, 300) };
  const target = optionalString(obj, 'target_url', 2000);
  if (target) out.target_url = target;
  if (obj.web_server !== undefined) {
    if (typeof obj.web_server !== 'object' || obj.web_server === null || Array.isArray(obj.web_server)) {
      throw new ApiError('VALIDATION_ERROR', 'web_server debe ser objeto', 400);
    }
    const ws = obj.web_server as Record<string, unknown>;
    out.web_server = {
      command: requiredString(ws, 'command', 1, 1000),
      url: requiredString(ws, 'url', 1, 2000),
      ...(optionalNumber(ws, 'timeout_ms') !== undefined ? { timeout_ms: optionalNumber(ws, 'timeout_ms') } : {}),
    };
  }
  return out;
}

function validateVersionOnly(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const version = optionalNumber(obj, 'version');
  const outDir = optionalString(obj, 'out_dir', 1000);
  return {
    ...(version !== undefined ? { version } : {}),
    ...(outDir ? { out_dir: outDir } : {}),
  };
}

function validateOidcCallback(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    code: requiredString(obj, 'code', 1, 4000),
    state: requiredString(obj, 'state', 1, 400),
  };
}
function validateLogin(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    username: requiredString(obj, 'username', 1, 200),
    password: requiredString(obj, 'password', 1, 500),
  };
}

function optionalRoles(obj: Record<string, unknown>, key: string): string[] | undefined {
  return optionalStringArray(obj, key, 10);
}

function validateUserCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const scopes = obj.project_scopes;
  if (scopes !== '*' && !Array.isArray(scopes)) {
    throw new ApiError('VALIDATION_ERROR', 'project_scopes debe ser * o string[]', 400, { details: { field: 'project_scopes' } });
  }
  return {
    username: requiredString(obj, 'username', 3, 80),
    display_name: optionalString(obj, 'display_name', 120) ?? requiredString(obj, 'username', 3, 80),
    password: requiredString(obj, 'password', 10, 500),
    roles: optionalRoles(obj, 'roles') ?? ['viewer'],
    project_scopes: scopes as string[] | '*',
    ...(optionalString(obj, 'email', 200) ? { email: optionalString(obj, 'email', 200) } : {}),
  };
}

function validateUserRoles(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalRoles(obj, 'add') ? { add: optionalRoles(obj, 'add') } : {}),
    ...(optionalRoles(obj, 'remove') ? { remove: optionalRoles(obj, 'remove') } : {}),
  };
}

function validateUserStatus(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const status = requiredString(obj, 'status', 3, 20);
  if (!['ACTIVE', 'INACTIVE', 'BLOCKED'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', 'status invalido', 400, { details: { field: 'status' } });
  }
  return { status, reason: optionalString(obj, 'reason', 500) ?? 'Cambio administrativo de estado' };
}

function validatePassword(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { password: requiredString(obj, 'password', 10, 500) };
}

function validateRolePermissions(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const permissions = optionalStringArray(obj, 'permissions', 100);
  if (!permissions) throw new ApiError('VALIDATION_ERROR', 'permissions es obligatorio', 400);
  return { permissions };
}

function validateApiKeyCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    user_id: requiredString(obj, 'user_id', 1, 200),
    name: requiredString(obj, 'name', 1, 120),
    ...(optionalRoles(obj, 'roles') ? { roles: optionalRoles(obj, 'roles') } : {}),
    ...(obj.projects === '*' || Array.isArray(obj.projects) ? { projects: obj.projects } : {}),
    ...(optionalString(obj, 'expires_at', 100) ? { expires_at: optionalString(obj, 'expires_at', 100) } : {}),
  };
}

function validateRevoke(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { reason: optionalString(obj, 'reason', 500) ?? 'Revocacion administrativa' };
}

function validatePolicyUpsert(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const scope = requiredString(obj, 'scope', 6, 10);
  if (!['GLOBAL', 'PROJECT'].includes(scope)) throw new ApiError('VALIDATION_ERROR', 'scope invalido', 400);
  if (!obj.rules || typeof obj.rules !== 'object' || Array.isArray(obj.rules)) {
    throw new ApiError('VALIDATION_ERROR', 'rules es obligatorio', 400);
  }
  return {
    ...(optionalString(obj, 'policy_id', 200) ? { policy_id: optionalString(obj, 'policy_id', 200) } : {}),
    name: requiredString(obj, 'name', 3, 200),
    scope,
    ...(optionalString(obj, 'project_id', 200) ? { project_id: optionalString(obj, 'project_id', 200) } : {}),
    ...(optionalBoolean(obj, 'enabled') !== undefined ? { enabled: optionalBoolean(obj, 'enabled') } : {}),
    rules: obj.rules,
    reason: requiredString(obj, 'reason', 3, 1000),
    ...(optionalString(obj, 'approval_id', 200) ? { approval_id: optionalString(obj, 'approval_id', 200) } : {}),
  };
}

function validateNote(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { ...(optionalString(obj, 'note', 1000) ? { note: optionalString(obj, 'note', 1000) } : {}) };
}

function validateOwner(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { owner: requiredString(obj, 'owner', 1, 200) };
}

function validateAlertRule(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const rule = obj.rule;
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    throw new ApiError('VALIDATION_ERROR', 'rule debe ser un objeto AlertRule', 400);
  }
  return { rule };
}

function validateToggle(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { enabled: requiredBoolean(obj, 'enabled') };
}

function validateAlertAction(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    action: requiredString(obj, 'action', 2, 80),
    ...(optionalString(obj, 'channel', 40) ? { channel: optionalString(obj, 'channel', 40) } : {}),
    ...(optionalStringArray(obj, 'recipients', 50) ? { recipients: optionalStringArray(obj, 'recipients', 50) } : {}),
  };
}

function validateRegisterVersion(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    agent_id: requiredString(obj, 'agent_id', 1, 200),
    ...(optionalString(obj, 'instructions_text', 200_000) ? { instructions_text: optionalString(obj, 'instructions_text', 200_000) } : {}),
    ...(optionalString(obj, 'status', 20) ? { status: optionalString(obj, 'status', 20) } : {}),
    ...(optionalNumber(obj, 'parent_version') !== undefined ? { parent_version: optionalNumber(obj, 'parent_version') } : {}),
  };
}

function validateDataset(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (!Array.isArray(obj.cases) || obj.cases.length === 0) {
    throw new ApiError('VALIDATION_ERROR', 'cases debe ser un array no vacio', 400, { details: { field: 'cases' } });
  }
  return {
    ...(optionalString(obj, 'dataset_id', 200) ? { dataset_id: optionalString(obj, 'dataset_id', 200) } : {}),
    name: requiredString(obj, 'name', 1, 200),
    description: optionalString(obj, 'description', 2000) ?? '',
    ...(optionalString(obj, 'agent_id', 200) ? { agent_id: optionalString(obj, 'agent_id', 200) } : {}),
    ...(optionalString(obj, 'skill_id', 200) ? { skill_id: optionalString(obj, 'skill_id', 200) } : {}),
    cases: obj.cases,
    ...(optionalStringArray(obj, 'tags', 50) ? { tags: optionalStringArray(obj, 'tags', 50) } : {}),
  };
}

function validateEvalRun(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const version = optionalNumber(obj, 'version');
  if (version === undefined) throw new ApiError('VALIDATION_ERROR', 'version es obligatorio', 400);
  return { agent_id: requiredString(obj, 'agent_id', 1, 200), version, dataset_id: requiredString(obj, 'dataset_id', 1, 200) };
}

function validateProposalCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const version = optionalNumber(obj, 'version');
  if (version === undefined) throw new ApiError('VALIDATION_ERROR', 'version es obligatorio', 400);
  return { agent_id: requiredString(obj, 'agent_id', 1, 200), version, dataset_id: requiredString(obj, 'dataset_id', 1, 200) };
}

function validateApprovalId(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { ...(optionalString(obj, 'approval_id', 200) ? { approval_id: optionalString(obj, 'approval_id', 200) } : {}) };
}

function validateAuditPackage(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const scope = obj.scope;
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) {
    throw new ApiError('VALIDATION_ERROR', 'scope es obligatorio', 400, { details: { field: 'scope' } });
  }
  const s = scope as Record<string, unknown>;
  const kind = requiredString(s, 'kind', 3, 20);
  if (!['project', 'release', 'mission', 'execution', 'period', 'requirement', 'evaluation', 'incident'].includes(kind)) {
    throw new ApiError('VALIDATION_ERROR', 'scope.kind invalido', 400);
  }
  return {
    scope: {
      kind,
      ...(optionalString(s, 'value', 500) ? { value: optionalString(s, 'value', 500) } : {}),
      ...(optionalString(s, 'from', 100) ? { from: optionalString(s, 'from', 100) } : {}),
      ...(optionalString(s, 'to', 100) ? { to: optionalString(s, 'to', 100) } : {}),
    },
    ...(optionalString(obj, 'title', 200) ? { title: optionalString(obj, 'title', 200) } : {}),
  };
}

function validateAuditControl(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalString(obj, 'owner', 200) ? { owner: optionalString(obj, 'owner', 200) } : {}),
    ...(optionalString(obj, 'status', 40) ? { status: optionalString(obj, 'status', 40) } : {}),
    ...(optionalString(obj, 'note', 2000) ? { note: optionalString(obj, 'note', 2000) } : {}),
  };
}

function validateRetention(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const packageDays = optionalNumber(obj, 'package_days');
  const evidenceDays = optionalNumber(obj, 'evidence_days');
  if (packageDays === undefined || evidenceDays === undefined) throw new ApiError('VALIDATION_ERROR', 'package_days y evidence_days son obligatorios', 400);
  return { package_days: packageDays, evidence_days: evidenceDays, reason: requiredString(obj, 'reason', 3, 1000) };
}

function auditExtras(ctx: RouteContext): {
  security_events?: ReturnType<SecurityService['listEvents']>['items'];
  admin_approvals?: ReturnType<SecurityService['listAdminApprovals']>;
  api_audit?: ReturnType<AuditLog['list']>['items'];
} {
  const projectId = ctx.params.projectId;
  return {
    ...(ctx.security ? {
      security_events: ctx.security.listEvents({ limit: 5000 }).items,
      admin_approvals: ctx.security.listAdminApprovals(),
    } : {}),
    api_audit: ctx.audit.list({ project_id: projectId, limit: 5000 }).items,
  };
}

function validateEnterpriseConfigure(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (obj.config !== undefined && (typeof obj.config !== 'object' || obj.config === null || Array.isArray(obj.config))) {
    throw new ApiError('VALIDATION_ERROR', 'config debe ser objeto', 400);
  }
  if (obj.secrets !== undefined && (typeof obj.secrets !== 'object' || obj.secrets === null || Array.isArray(obj.secrets))) {
    throw new ApiError('VALIDATION_ERROR', 'secrets debe ser objeto', 400);
  }
  return {
    ...(optionalString(obj, 'name', 200) ? { name: optionalString(obj, 'name', 200) } : {}),
    ...(obj.config ? { config: obj.config } : {}),
    ...(obj.secrets ? { secrets: obj.secrets } : {}),
  };
}

function validateEnterpriseReason(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { reason: requiredString(obj, 'reason', 3, 1000) };
}

function validateKeyRevoke(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const version = obj.version;
  if (!Number.isInteger(version) || (version as number) < 1) {
    throw new ApiError('VALIDATION_ERROR', 'version debe ser un entero >= 1', 400, { details: { field: 'version' } });
  }
  return { version, reason: requiredString(obj, 'reason', 3, 1000) };
}

function validateAgentTask(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  let context: Record<string, unknown> | undefined;
  if (obj.context !== undefined) {
    if (typeof obj.context !== 'object' || obj.context === null || Array.isArray(obj.context)) {
      throw new ApiError('VALIDATION_ERROR', 'context debe ser objeto', 400, { details: { field: 'context' } });
    }
    if (JSON.stringify(obj.context).length > 16_000) {
      throw new ApiError('VALIDATION_ERROR', 'context supera el tamano permitido', 400, { details: { field: 'context' } });
    }
    context = obj.context as Record<string, unknown>;
  }
  return {
    agent_id: requiredString(obj, 'agent_id', 1, 200),
    prompt: requiredString(obj, 'prompt', 1, 20_000),
    ...(optionalString(obj, 'title', 160) ? { title: optionalString(obj, 'title', 160) } : {}),
    ...(optionalString(obj, 'session_id', 200) ? { session_id: optionalString(obj, 'session_id', 200) } : {}),
    ...(optionalString(obj, 'parent_mission_id', 200) ? { parent_mission_id: optionalString(obj, 'parent_mission_id', 200) } : {}),
    ...(optionalBoolean(obj, 'auto_approve') !== undefined ? { auto_approve: optionalBoolean(obj, 'auto_approve') } : {}),
    ...(context ? { context } : {}),
  };
}

function assistantScope(ctx: RouteContext): { project_id: string; organization_id: string | null; user_id: string } {
  const principal = requirePrincipalUser(ctx);
  requireProjectAccess(ctx, ctx.params.projectId);
  const projectCfg = ctx.services.projectConfig(ctx.params.projectId);
  return {
    project_id: ctx.params.projectId,
    organization_id: ctx.tenantContext?.organization_id ?? projectCfg?.organization_id ?? null,
    user_id: principal.user_id,
  };
}

function validateAssistantConversationCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const title = optionalString(obj, 'title', 160);
  return title && title.trim() ? { title: title.trim() } : {};
}

function validateAssistantJobPair(obj: Record<string, unknown>): Record<string, unknown> {
  const jobKind = optionalString(obj, 'job_kind', 20);
  const jobId = optionalString(obj, 'job_id', 200);
  if (jobKind === undefined && jobId === undefined) return {};
  if (jobKind !== 'mission' && jobKind !== 'task') {
    throw new ApiError('VALIDATION_ERROR', 'job_kind debe ser mission o task', 400, { details: { field: 'job_kind' } });
  }
  if (!jobId || !jobId.trim()) {
    throw new ApiError('VALIDATION_ERROR', 'job_id es obligatorio junto a job_kind', 400, { details: { field: 'job_id' } });
  }
  return { job_kind: jobKind, job_id: jobId.trim() };
}

function validateAssistantMessageCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const role = requiredString(obj, 'role', 4, 20);
  if (role !== 'user' && role !== 'assistant') {
    throw new ApiError('VALIDATION_ERROR', 'role debe ser user o assistant', 400, { details: { field: 'role' } });
  }
  const text = requiredString(obj, 'text', 1, 20_000);
  const status = optionalString(obj, 'status', 20);
  if (status !== undefined && !['processing', 'done', 'error'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', 'status invalido', 400, { details: { field: 'status' } });
  }
  if (role === 'user' && status !== undefined && status !== 'done') {
    throw new ApiError('VALIDATION_ERROR', 'Un mensaje de usuario debe registrarse con status done', 400, { details: { field: 'status' } });
  }
  const targetLabel = optionalString(obj, 'target_label', 200);
  const errorText = optionalString(obj, 'error_text', 1000);
  return {
    role,
    text,
    ...(status ? { status } : {}),
    ...(targetLabel && targetLabel.trim() ? { target_label: targetLabel.trim() } : {}),
    ...(errorText && errorText.trim() ? { error_text: errorText.trim() } : {}),
    ...validateAssistantJobPair(obj),
  };
}

function validateAssistantMessageUpdate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const out: Record<string, unknown> = {};
  if (obj.status !== undefined) {
    const status = optionalString(obj, 'status', 20);
    if (status !== 'processing' && status !== 'done' && status !== 'error') {
      throw new ApiError('VALIDATION_ERROR', 'status invalido', 400, { details: { field: 'status' } });
    }
    out.status = status;
  }
  if (obj.text !== undefined) out.text = requiredString(obj, 'text', 1, 20_000);
  if (obj.target_label !== undefined) out.target_label = optionalString(obj, 'target_label', 200) ?? '';
  if (obj.error_text !== undefined) out.error_text = optionalString(obj, 'error_text', 1000) ?? '';
  if (obj.job_kind !== undefined || obj.job_id !== undefined) {
    const job = validateAssistantJobPair(obj);
    out.job_kind = job.job_kind;
    out.job_id = job.job_id;
  }
  if (Object.keys(out).length === 0) {
    throw new ApiError('VALIDATION_ERROR', 'Debe indicar al menos un campo a actualizar', 400);
  }
  return out;
}

function validateProjectCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    project_id: requiredString(obj, 'project_id', 3, 80),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
  };
}

function validateProjectUpdate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalString(obj, 'name', 200) ? { name: optionalString(obj, 'name', 200) } : {}),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
  };
}

function validateApplication(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalString(obj, 'application_id', 200) ? { application_id: optionalString(obj, 'application_id', 200) } : {}),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(optionalString(obj, 'base_url', 2000) ? { base_url: optionalString(obj, 'base_url', 2000) } : {}),
  };
}

function validateEnvironment(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalString(obj, 'environment_id', 200) ? { environment_id: optionalString(obj, 'environment_id', 200) } : {}),
    application_id: requiredString(obj, 'application_id', 1, 200),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'base_url', 2000) ? { base_url: optionalString(obj, 'base_url', 2000) } : {}),
  };
}

function validateEnvironmentToggle(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { active: requiredBoolean(obj, 'active') };
}

function validateTestSuite(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const assoc = (key: string): Record<string, unknown> => {
    if (obj[key] === undefined) return {};
    if (typeof obj[key] !== 'string') throw new ApiError('VALIDATION_ERROR', `${key} debe ser string`, 400, { details: { field: key } });
    return { [key]: obj[key].trim() ? obj[key].trim() : null };
  };
  return {
    ...(optionalString(obj, 'suite_id', 200) ? { suite_id: optionalString(obj, 'suite_id', 200) } : {}),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...assoc('application_id'),
    ...assoc('environment_id'),
  };
}

function validateTestCase(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (obj.steps === undefined) throw new ApiError('VALIDATION_ERROR', 'steps es obligatorio', 400, { details: { field: 'steps' } });
  if (typeof obj.steps !== 'string' && !Array.isArray(obj.steps)) {
    throw new ApiError('VALIDATION_ERROR', 'steps debe ser texto o lista', 400, { details: { field: 'steps' } });
  }
  if (JSON.stringify(obj.steps).length > 100_000) {
    throw new ApiError('VALIDATION_ERROR', 'steps supera el tamano permitido', 400, { details: { field: 'steps' } });
  }
  const tags = obj.tags === undefined ? undefined
    : typeof obj.tags === 'string' ? obj.tags
      : Array.isArray(obj.tags) && obj.tags.every((t) => typeof t === 'string') ? obj.tags as string[]
        : (() => { throw new ApiError('VALIDATION_ERROR', 'tags debe ser string o lista de strings', 400, { details: { field: 'tags' } }); })();
  return {
    ...(optionalString(obj, 'test_case_id', 200) ? { test_case_id: optionalString(obj, 'test_case_id', 200) } : {}),
    suite_id: requiredString(obj, 'suite_id', 1, 200),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(optionalString(obj, 'objective', 2000) ? { objective: optionalString(obj, 'objective', 2000) } : {}),
    ...(optionalString(obj, 'preconditions', 2000) ? { preconditions: optionalString(obj, 'preconditions', 2000) } : {}),
    steps: obj.steps,
    ...(optionalString(obj, 'expected_result', 2000) ? { expected_result: optionalString(obj, 'expected_result', 2000) } : {}),
    ...(optionalString(obj, 'priority', 50) ? { priority: optionalString(obj, 'priority', 50) } : {}),
    ...(optionalString(obj, 'type', 50) ? { type: optionalString(obj, 'type', 50) } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(optionalString(obj, 'spec', 1000) ? { spec: optionalString(obj, 'spec', 1000) } : {}),
    ...(optionalString(obj, 'test_name', 400) ? { test_name: optionalString(obj, 'test_name', 400) } : {}),
    ...(obj.assigned_to !== undefined ? { assigned_to: optionalString(obj, 'assigned_to', 200) ?? '' } : {}),
    ...(obj.depends_on !== undefined ? { depends_on: (Array.isArray(obj.depends_on) || typeof obj.depends_on === 'string') ? obj.depends_on : (() => { throw new ApiError('VALIDATION_ERROR', 'depends_on debe ser texto o lista', 400, { details: { field: 'depends_on' } }); })() } : {}),
    ...(optionalString(obj, 'status', 50) ? { status: optionalString(obj, 'status', 50) } : {}),
  };
}

function validateStatusToggle(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (obj.active !== undefined) return { active: requiredBoolean(obj, 'active') };
  return { active: true };
}

function validateReorderCases(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const ids = obj.test_case_ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id.trim().length > 0)) {
    throw new ApiError('VALIDATION_ERROR', 'test_case_ids debe ser una lista de IDs', 400, { details: { field: 'test_case_ids' } });
  }
  return { test_case_ids: ids.map((id) => (id as string).trim()) };
}

function validateVisualExecute(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const ids = obj.test_case_ids;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string'))) {
    throw new ApiError('VALIDATION_ERROR', 'test_case_ids debe ser una lista de strings', 400, { details: { field: 'test_case_ids' } });
  }
  return {
    ...(optionalString(obj, 'application_id', 200) ? { application_id: optionalString(obj, 'application_id', 200) } : {}),
    ...(optionalString(obj, 'environment_id', 200) ? { environment_id: optionalString(obj, 'environment_id', 200) } : {}),
    ...(ids !== undefined ? { test_case_ids: ids } : {}),
    ...(optionalString(obj, 'idempotency_key', 200) ? { idempotency_key: optionalString(obj, 'idempotency_key', 200) } : {}),
  };
}


function validateTestPlan(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const suiteIds = obj.suite_ids;
  if (suiteIds !== undefined && (!Array.isArray(suiteIds) || !suiteIds.every((s) => typeof s === 'string'))) {
    throw new ApiError('VALIDATION_ERROR', 'suite_ids debe ser una lista de strings', 400, { details: { field: 'suite_ids' } });
  }
  return {
    ...(optionalString(obj, 'plan_id', 200) ? { plan_id: optionalString(obj, 'plan_id', 200) } : {}),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(optionalString(obj, 'objective', 2000) ? { objective: optionalString(obj, 'objective', 2000) } : {}),
    ...(suiteIds !== undefined ? { suite_ids: suiteIds } : {}),
  };
}

function validateTestTemplate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (obj.steps === undefined) throw new ApiError('VALIDATION_ERROR', 'steps es obligatorio', 400, { details: { field: 'steps' } });
  return {
    ...(optionalString(obj, 'template_id', 200) ? { template_id: optionalString(obj, 'template_id', 200) } : {}),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(optionalString(obj, 'objective', 2000) ? { objective: optionalString(obj, 'objective', 2000) } : {}),
    ...(optionalString(obj, 'preconditions', 2000) ? { preconditions: optionalString(obj, 'preconditions', 2000) } : {}),
    steps: obj.steps,
    ...(optionalString(obj, 'expected_result', 2000) ? { expected_result: optionalString(obj, 'expected_result', 2000) } : {}),
    ...(optionalString(obj, 'priority', 50) ? { priority: optionalString(obj, 'priority', 50) } : {}),
    ...(optionalString(obj, 'type', 50) ? { type: optionalString(obj, 'type', 50) } : {}),
    ...(obj.tags !== undefined ? { tags: obj.tags } : {}),
    ...(optionalString(obj, 'spec', 1000) ? { spec: optionalString(obj, 'spec', 1000) } : {}),
    ...(optionalString(obj, 'test_name', 400) ? { test_name: optionalString(obj, 'test_name', 400) } : {}),
  };
}

function validateTestDataSet(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (obj.fields === undefined) throw new ApiError('VALIDATION_ERROR', 'fields es obligatorio', 400, { details: { field: 'fields' } });
  return {
    ...(optionalString(obj, 'dataset_id', 200) ? { dataset_id: optionalString(obj, 'dataset_id', 200) } : {}),
    name: requiredString(obj, 'name', 2, 200),
    ...(optionalString(obj, 'kind', 50) ? { kind: optionalString(obj, 'kind', 50) } : {}),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    fields: obj.fields,
    ...(optionalString(obj, 'restrictions', 2000) ? { restrictions: optionalString(obj, 'restrictions', 2000) } : {}),
  };
}

function validateDefectCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    execution_id: requiredString(obj, 'execution_id', 1, 200),
    ...(optionalString(obj, 'test_case_id', 200) ? { test_case_id: optionalString(obj, 'test_case_id', 200) } : {}),
    title: requiredString(obj, 'title', 3, 300),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(optionalString(obj, 'severity', 50) ? { severity: optionalString(obj, 'severity', 50) } : {}),
  };
}

function validateCommentCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    target_type: requiredString(obj, 'target_type', 2, 50),
    target_id: requiredString(obj, 'target_id', 1, 200),
    body: requiredString(obj, 'body', 1, 2000),
  };
}

function validateRequirementCreate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  const ac = obj.acceptance_criteria;
  if (ac !== undefined && (!Array.isArray(ac) || !ac.every((s) => typeof s === 'string'))) {
    throw new ApiError('VALIDATION_ERROR', 'acceptance_criteria debe ser una lista de strings', 400, { details: { field: 'acceptance_criteria' } });
  }
  return {
    ...(optionalString(obj, 'story_id', 200) ? { story_id: optionalString(obj, 'story_id', 200) } : {}),
    title: requiredString(obj, 'title', 2, 300),
    ...(optionalString(obj, 'description', 2000) ? { description: optionalString(obj, 'description', 2000) } : {}),
    ...(ac !== undefined ? { acceptance_criteria: ac } : {}),
    ...(optionalString(obj, 'status', 50) ? { status: optionalString(obj, 'status', 50) } : {}),
  };
}

function validateLinkCase(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { test_case_id: requiredString(obj, 'test_case_id', 1, 200) };
}

function validateDefectStatus(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return { status: requiredString(obj, 'status', 2, 50) };
}

function validateOpenApiGenerate(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  if (!obj.openapi || typeof obj.openapi !== 'object' || Array.isArray(obj.openapi)) {
    throw new ApiError('VALIDATION_ERROR', 'openapi debe ser un objeto JSON', 400, { details: { field: 'openapi' } });
  }
  if (JSON.stringify(obj.openapi).length > 1_000_000) {
    throw new ApiError('VALIDATION_ERROR', 'openapi supera el tamano permitido', 400, { details: { field: 'openapi' } });
  }
  return { openapi: obj.openapi };
}

function validateFromStories(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    ...(optionalString(obj, 'story_id', 200) ? { story_id: optionalString(obj, 'story_id', 200) } : {}),
  };
}

function validateTemplateApply(body: unknown): Record<string, unknown> {
  const obj = objectBody(body);
  return {
    suite_id: requiredString(obj, 'suite_id', 1, 200),
    ...(optionalString(obj, 'name', 200) ? { name: optionalString(obj, 'name', 200) } : {}),
  };
}
function requireIdentity(ctx: RouteContext): IdentityService {
  if (!ctx.identity) {
    throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'OIDC no configurado en este servidor (ver QAA_OIDC_* / opciones identity)', 503);
  }
  return ctx.identity;
}
function requireSecurity(ctx: RouteContext): SecurityService {
  if (!ctx.security) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'M-34 security service no esta configurado', 503);
  return ctx.security;
}

function requirePrincipalUser(ctx: RouteContext): ApiPrincipal & { user_id: string } {
  if (!ctx.principal?.user_id) {
    throw new ApiError('UNAUTHENTICATED', 'Autenticacion requerida', 401);
  }
  return ctx.principal as ApiPrincipal & { user_id: string };
}

const ORG_MANAGER_ROLES = new Set<ApiRole>(['admin', 'lead']);

/**
 * M-58: autorizacion de organizacion en servidor. Verifica membresia activa
 * del usuario autenticado en la organizacion y, si `manage`, rol owner/admin/lead.
 * Nunca confia en organization_id/role enviados por el cliente.
 */
function requireOrgMembership(
  ctx: RouteContext,
  orgId: string,
  options: { manage?: boolean } = {},
): { membership: PublicMembership; ownerUserId: string } {
  if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
  const principal = requirePrincipalUser(ctx);
  const org = ctx.tenantService.getOrganization(orgId);
  if (!org) throw new ApiError('NOT_FOUND', 'Organizacion no encontrada', 404);
  const membership = ctx.tenantService
    .listMemberships({ organization_id: orgId, user_id: principal.user_id, status: 'ACTIVE' })[0];
  if (!membership) throw new ApiError('FORBIDDEN', 'Sin acceso a esta organizacion', 403, { details: { organization_id: orgId } });
  if (options.manage) {
    if (org.status !== 'ACTIVE') {
      throw new ApiError('FORBIDDEN', 'Organizacion no activa', 403, { details: { organization_id: orgId, status: org.status } });
    }
    const isOwner = org.owner_user_id === principal.user_id;
    if (!isOwner && !ORG_MANAGER_ROLES.has(membership.role)) {
      throw new ApiError('FORBIDDEN', 'Requiere rol admin o lead en la organizacion', 403);
    }
  }
  return { membership, ownerUserId: org.owner_user_id };
}

function assertCanAssignOrgRole(
  ctx: RouteContext,
  orgId: string,
  ownerUserId: string,
  actorMembership: PublicMembership,
  role: ApiRole,
): void {
  const actorId = requirePrincipalUser(ctx).user_id;
  if (ownerUserId === actorId || actorMembership.role === 'admin') return;
  if (actorMembership.role === 'lead' && role !== 'admin') return;
  throw new ApiError('FORBIDDEN', 'No puede asignar un rol superior al propio en la organizacion', 403, {
    details: { role, actor_role: actorMembership.role },
  });
}

function requireProjectAccess(ctx: RouteContext, projectId: string): void {
  if (!principalCanAccessProject(ctx.principal, projectId, ctx.services.projectIds())) {
    throw new ApiError('FORBIDDEN', `Sin acceso al proyecto ${projectId}`, 403);
  }
  // M-47: aislamiento de organizacion. Un proyecto solo es accesible si pertenece
  // a la organizacion activa del contexto de tenant (o es legado sin organizacion).
  // El contexto se deriva en servidor de la identidad/sesion, nunca del cliente.
  // M-58: si el proyecto pertenece a una organizacion, exige membresia activa
  // en esa organizacion (no alcanza con tener el project_id en la API key).
  const projectCfg = ctx.services.projectConfig(projectId);
  if (projectCfg?.organization_id) {
    if (!ctx.tenantContext?.membership || ctx.tenantContext.organization_id !== projectCfg.organization_id) {
      throw new ApiError('FORBIDDEN', `El proyecto ${projectId} no pertenece a la organizacion activa`, 403, {
        details: { project_id: projectId, organization_id: ctx.tenantContext?.organization_id ?? null },
      });
    }
  }
}

function assertUserVisible(ctx: RouteContext, userId: string): Record<string, any> {
  const user = requireSecurity(ctx).getUser(userId) as unknown as Record<string, any>;
  const scope = ctx.principal!.projects;
  if (scope !== '*' && (user.project_scopes === '*' || !user.project_scopes.some((p: string) => scope.includes(p)))) {
    throw new ApiError('NOT_FOUND', `Usuario no encontrado: ${userId}`, 404);
  }
  return user;
}

// ---------------------------------------------------------------------------
// Tabla de rutas
// ---------------------------------------------------------------------------

function buildRoutes(): ApiRoute[] {
  const routes: ApiRoute[] = [
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/health`, operation: 'health.get',
      summary: 'Salud del proceso API (sin datos de proyecto)', auth: false,
      handler: () => ok({ status: 'ok', api_version: API_VERSION, time: new Date().toISOString() }),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/ready`, operation: 'ready.get',
      summary: 'Readiness del proceso: estado de configuracion y dependencias (sin datos de proyecto)', auth: false,
      handler: (ctx) => ok({
        status: 'ready',
        api_version: API_VERSION,
        time: new Date().toISOString(),
        profile: ctx.config.profile ?? 'development',
        tls_configured: Boolean(ctx.config.tls),
        tls_terminated_by_proxy: Boolean(ctx.config.tls_terminated_by_proxy),
        pipeline_configured: Boolean(ctx.services.pipeline),
        security_configured: Boolean(ctx.security),
      }),
    }),

    // ---------------------------------------------------------------------------
    // M-47 - Rutas de multi-tenancy (organizaciones, equipos, membresias).
    // ---------------------------------------------------------------------------

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/organizations`, operation: 'organizations.list',
      summary: 'Lista organizaciones a las que pertenece el usuario autenticado',
      handler: (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const memberships = ctx.tenantService.listMemberships({ user_id: principal.user_id, status: 'ACTIVE' });
        const orgIds = new Set(memberships.map((m) => m.organization_id));
        const all = ctx.tenantService.listOrganizations();
        return ok({ organizations: all.filter((o) => orgIds.has(o.organization_id)) });
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/organizations`, operation: 'organizations.create',
      summary: 'Crea una nueva organizacion; el creador se convierte en propietario y miembro lead',
      risk: 'MEDIUM', validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        if (!name) throw new ApiError('VALIDATION_ERROR', 'name es obligatorio', 400, { details: { field: 'name' } });
        if (name.length > 200) throw new ApiError('VALIDATION_ERROR', 'name demasiado largo (max 200)', 400, { details: { field: 'name' } });
        return {
          name,
          ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
          ...(typeof obj.tier === 'string' ? { tier: obj.tier } : {}),
          ...(Array.isArray(obj.allowed_email_domains) ? { allowed_email_domains: obj.allowed_email_domains } : {}),
        };
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const input = ctx.body as CreateOrganizationInput;
        const org = ctx.tenantService.createOrganization(input, principal.user_id);
        return ok(org, undefined, 201);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/organizations/:orgId`, operation: 'organizations.get',
      summary: 'Detalle de una organizacion (solo si el usuario es miembro)',
      handler: (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const orgId = ctx.params.orgId;
        requireOrgMembership(ctx, orgId);
        return ok(ctx.tenantService.listOrganizations({ organization_id: orgId })[0]);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/organizations/:orgId/memberships`, operation: 'organizations.memberships.create',
      summary: 'Agrega un miembro a una organizacion (requiere owner/admin/lead)', risk: 'HIGH',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const user_id = typeof obj.user_id === 'string' ? obj.user_id.trim() : '';
        if (!user_id) throw new ApiError('VALIDATION_ERROR', 'user_id es obligatorio', 400, { details: { field: 'user_id' } });
        const role = obj.role;
        if (!['viewer', 'tester', 'lead', 'admin'].includes(role as string)) throw new ApiError('VALIDATION_ERROR', 'role invalido', 400, { details: { field: 'role' } });
        return { user_id, role: role as ApiRole, ...(typeof obj.team_id === 'string' ? { team_id: obj.team_id } : {}) };
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const orgId = ctx.params.orgId;
        const { membership: actor, ownerUserId } = requireOrgMembership(ctx, orgId, { manage: true });
        const input = ctx.body as { user_id: string; role: ApiRole; team_id?: string };
        assertCanAssignOrgRole(ctx, orgId, ownerUserId, actor, input.role);
        const membership = ctx.tenantService.createMembership({ organization_id: orgId, ...input }, principal.user_id);
        return ok(membership, undefined, 201);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/organizations/:orgId/memberships`, operation: 'organizations.memberships.list',
      summary: 'Lista membresias de una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const orgId = ctx.params.orgId;
        requireOrgMembership(ctx, orgId);
        return ok(ctx.tenantService.listMemberships({ organization_id: orgId }));
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/organizations/:orgId/teams`, operation: 'organizations.teams.list',
      summary: 'Lista equipos de una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const orgId = ctx.params.orgId;
        requireOrgMembership(ctx, orgId);
        return ok(ctx.tenantService.listTeams({ organization_id: orgId }));
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/organizations/:orgId/teams`, operation: 'organizations.teams.create',
      summary: 'Crea un equipo dentro de una organizacion (requiere owner/admin/lead)', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        if (!name) throw new ApiError('VALIDATION_ERROR', 'name es obligatorio', 400, { details: { field: 'name' } });
        return {
          name,
          ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
          ...(typeof obj.admin_user_id === 'string' ? { admin_user_id: obj.admin_user_id } : {}),
        };
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const orgId = ctx.params.orgId;
        requireOrgMembership(ctx, orgId, { manage: true });
        const input = ctx.body as { name: string; description?: string; admin_user_id?: string };
        if (input.admin_user_id) {
          const adminMembership = ctx.tenantService
            .listMemberships({ organization_id: orgId, user_id: input.admin_user_id, status: 'ACTIVE' });
          if (adminMembership.length === 0) {
            throw new ApiError('VALIDATION_ERROR', 'admin_user_id debe ser miembro activo de la organizacion', 400, { details: { field: 'admin_user_id' } });
          }
        }
        const team = ctx.tenantService.createTeam({ organization_id: orgId, ...input }, principal.user_id);
        return ok(team, undefined, 201);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/organizations/:orgId/invitations`, operation: 'organizations.invitations.list',
      summary: 'Lista invitaciones de una organizacion (requiere owner/admin/lead)',
      handler: (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const orgId = ctx.params.orgId;
        requireOrgMembership(ctx, orgId, { manage: true });
        return ok({ invitations: ctx.tenantService.listInvitations({ organization_id: orgId }) });
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/organizations/:orgId/invitations`, operation: 'organizations.invitations.create',
      summary: 'Crea una invitacion a una organizacion; el token de aceptacion no se devuelve por API', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const email = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : '';
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
          throw new ApiError('VALIDATION_ERROR', 'email valido es obligatorio', 400, { details: { field: 'email' } });
        }
        const role = obj.role;
        if (!['viewer', 'tester', 'lead', 'admin'].includes(role as string)) {
          throw new ApiError('VALIDATION_ERROR', 'role invalido', 400, { details: { field: 'role' } });
        }
        return { email, role: role as ApiRole, ...(typeof obj.team_id === 'string' && obj.team_id ? { team_id: obj.team_id } : {}) };
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const orgId = ctx.params.orgId;
        const { membership: actor, ownerUserId } = requireOrgMembership(ctx, orgId, { manage: true });
        const input = ctx.body as { email: string; role: ApiRole; team_id?: string };
        assertCanAssignOrgRole(ctx, orgId, ownerUserId, actor, input.role);
        const created = ctx.tenantService.inviteUser({ organization_id: orgId, ...input }, principal.user_id);
        // El accept_token es un secreto de un solo uso: no se devuelve en la respuesta pública.
        return ok({ invitation: created.invitation, delivery: { channel: 'EMAIL', status: 'NOT_CONFIGURED', note: 'El token de aceptación se entrega por canal externo; no se expone por API.' } }, undefined, 201);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/invitations/:invId/revoke`, operation: 'invitations.revoke',
      summary: 'Revoca una invitacion pendiente (requiere owner/admin/lead de la organizacion)', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        return typeof obj.reason === 'string' && obj.reason.trim() ? { reason: obj.reason.trim() } : {};
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const invitation = ctx.tenantService.listInvitations({}).find((inv) => inv.invitation_id === ctx.params.invId);
        if (!invitation) throw new ApiError('NOT_FOUND', 'Invitacion no encontrada', 404);
        requireOrgMembership(ctx, invitation.organization_id, { manage: true });
        const { reason } = ctx.body as { reason?: string };
        return ok(ctx.tenantService.revokeInvitation(ctx.params.invId, principal.user_id, reason));
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/invitations/:invId/accept`, operation: 'invitations.accept',
      summary: 'Acepta una invitacion a una organizacion', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const token = typeof obj.token === 'string' ? obj.token : '';
        if (!token) throw new ApiError('VALIDATION_ERROR', 'token es obligatorio', 400, { details: { field: 'token' } });
        return { token };
      },
      handler: async (ctx) => {
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const invId = ctx.params.invId;
        const { token } = ctx.body as { token: string };
        const membership = ctx.tenantService.acceptInvitation(invId, token, principal.user_id);
        return ok(membership, undefined, 201);
      },
    }),

    // ---------------------------------------------------------------------------
    // M-50 - Rutas comerciales: planes, entitlements, suscripciones, facturacion.
    // ---------------------------------------------------------------------------

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/plans`, operation: 'commercial.plans.list',
      summary: 'Lista los planes comerciales disponibles (publico, sin datos internos)', auth: false,
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        return ok(ctx.commercialService.listPlans());
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/plans/:planId`, operation: 'commercial.plans.get',
      summary: 'Detalle de un plan comercial', auth: false,
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        const plan = ctx.commercialService.getPlan(ctx.params.planId as PlanId);
        if (!plan) throw new ApiError('NOT_FOUND', 'Plan no encontrado', 404);
        return ok(plan);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/plan`, operation: 'commercial.organizations.plan.get',
      summary: 'Plan asignado a una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId);
        const assignment = ctx.commercialService.getOrganizationPlan(ctx.params.orgId);
        if (!assignment) throw new ApiError('NOT_FOUND', 'Plan no asignado a esta organización', 404);
        return ok(assignment);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/entitlements`, operation: 'commercial.organizations.entitlements.get',
      summary: 'Snapshot de entitlements y limites de una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId);
        const usage = {
          users: Number(ctx.query.get('users') || '0'),
          teams: Number(ctx.query.get('teams') || '0'),
          projects: Number(ctx.query.get('projects') || '0'),
          executionsThisMonth: Number(ctx.query.get('executionsThisMonth') || '0'),
          autonomousMissionsConcurrent: Number(ctx.query.get('autonomousMissionsConcurrent') || '0'),
          integrations: Number(ctx.query.get('integrations') || '0'),
        };
        const snapshot = ctx.commercialService.getOrganizationEntitlementSnapshot(ctx.params.orgId, usage);
        if (!snapshot) throw new ApiError('NOT_FOUND', 'Organización no encontrada o sin plan asignado', 404);
        return ok(snapshot);
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/subscription`, operation: 'commercial.organizations.subscription.get',
      summary: 'Suscripcion actual de una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId);
        const sub = ctx.commercialService.getOrganizationSubscription(ctx.params.orgId);
        if (!sub) throw new ApiError('NOT_FOUND', 'Sin suscripcion para esta organización', 404);
        return ok(sub);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/subscription`, operation: 'commercial.organizations.subscription.create',
      summary: 'Crea una suscripcion sandbox para una organizacion (requiere owner/admin/lead)', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const planId = obj.planId;
        if (!['free', 'trial', 'team', 'business', 'enterprise'].includes(planId as string)) {
          throw new ApiError('VALIDATION_ERROR', 'planId invalido', 400, { details: { field: 'planId' } });
        }
        return { planId: planId as PlanId };
      },
      handler: async (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        if (!ctx.sandboxBillingProvider) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Proveedor de facturacion no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId, { manage: true });
        const { planId } = ctx.body as { planId: PlanId };
        const result = await ctx.sandboxBillingProvider.createSubscription(ctx.params.orgId, planId);
        return ok({ result }, undefined, 201);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/commercial/subscriptions/:subscriptionId/cancel`, operation: 'commercial.subscriptions.cancel',
      summary: 'Cancela una suscripcion sandbox (requiere owner/admin/lead de la organizacion)', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const reason = typeof obj.reason === 'string' ? obj.reason : null;
        return { reason };
      },
      handler: async (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        if (!ctx.sandboxBillingProvider) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Proveedor de facturacion no configurado', 503);
        if (!ctx.tenantService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Multi-tenancy no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        const subscriptionId = ctx.params.subscriptionId;
        const ownerOrg = ctx.tenantService.listOrganizations().find((org) => {
          const sub = ctx.commercialService!.getOrganizationSubscription(org.organization_id);
          return sub?.subscription_id === subscriptionId;
        });
        if (!ownerOrg) throw new ApiError('NOT_FOUND', 'Suscripcion no encontrada', 404);
        requireOrgMembership(ctx, ownerOrg.organization_id, { manage: true });
        const { reason } = ctx.body as { reason: string | null };
        const result = await ctx.sandboxBillingProvider.cancelSubscription(subscriptionId, reason, principal.user_id);
        return ok({ result });
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/invoices`, operation: 'commercial.organizations.invoices.list',
      summary: 'Lista facturas de una organizacion (solo miembros activos)',
      handler: (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId);
        const invoices = ctx.commercialService.listInvoices(ctx.params.orgId);
        return ok(invoices);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/invoices`, operation: 'commercial.organizations.invoices.create',
      summary: 'Emite una factura sandbox (sin cargo real, sin datos de tarjeta; requiere owner/admin/lead)', risk: 'MEDIUM',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const subscriptionId = typeof obj.subscription_id === 'string' ? obj.subscription_id : '';
        if (!subscriptionId) throw new ApiError('VALIDATION_ERROR', 'subscription_id es obligatorio', 400, { details: { field: 'subscription_id' } });
        const lineItems = obj.line_items;
        if (!Array.isArray(lineItems) || lineItems.length === 0) {
          throw new ApiError('VALIDATION_ERROR', 'line_items es obligatorio y no vacío', 400, { details: { field: 'line_items' } });
        }
        return { subscription_id: subscriptionId, line_items: lineItems };
      },
      handler: async (ctx) => {
        if (!ctx.sandboxBillingProvider) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Proveedor de facturacion no configurado', 503);
        requireOrgMembership(ctx, ctx.params.orgId, { manage: true });
        const { subscription_id, line_items } = ctx.body as { subscription_id: string; line_items: Array<{ description: string; quantity: number; amount_cents: number }> };
        const result = await ctx.sandboxBillingProvider.issueInvoice(ctx.params.orgId, subscription_id, line_items);
        return ok({ result }, undefined, 201);
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/commercial/billing/events`, operation: 'commercial.billing.events.process',
      summary: 'Procesa un evento de facturacion entrante (webhook sandbox, idempotente)', auth: false, risk: 'LOW',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const eventType = typeof obj.event_type === 'string' ? obj.event_type : '';
        if (!eventType) throw new ApiError('VALIDATION_ERROR', 'event_type es obligatorio', 400, { details: { field: 'event_type' } });
        const organizationId = typeof obj.organization_id === 'string' ? obj.organization_id : '';
        if (!organizationId) throw new ApiError('VALIDATION_ERROR', 'organization_id es obligatorio', 400, { details: { field: 'organization_id' } });
        const payload = obj.payload && typeof obj.payload === 'object' ? obj.payload : {};
        const providerEventId = typeof obj.provider_event_id === 'string' ? obj.provider_event_id : null;
        return { event_type: eventType, organization_id: organizationId, payload, provider_event_id: providerEventId };
      },
      handler: async (ctx) => {
        if (!ctx.sandboxBillingProvider) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Proveedor de facturacion no configurado', 503);
        const { event_type, organization_id, payload, provider_event_id } = ctx.body as {
          event_type: string; organization_id: string; payload: Record<string, unknown>; provider_event_id: string | null;
        };
        const result = await ctx.sandboxBillingProvider.processIncomingEvent(organization_id, event_type, payload, provider_event_id);
        return ok({ result });
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/commercial/organizations/:orgId/plan-override`, operation: 'commercial.organizations.plan-override.set',
      summary: 'Establece override de plan (solo administrador de plataforma)', risk: 'HIGH',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const planId = obj.plan_id;
        if (planId !== null && !['free', 'trial', 'team', 'business', 'enterprise'].includes(planId as string)) {
          throw new ApiError('VALIDATION_ERROR', 'plan_id invalido', 400, { details: { field: 'plan_id' } });
        }
        const reason = typeof obj.reason === 'string' ? obj.reason : null;
        return { plan_id: planId === null ? null : (planId as PlanId), reason };
      },
      handler: async (ctx) => {
        if (!ctx.commercialService) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Servicio comercial no configurado', 503);
        if (!ctx.principal?.user_id) throw new ApiError('UNAUTHENTICATED', 'Autenticacion requerida', 401);
        // Verificar permiso de administrador de plataforma
        if (!ctx.principal.permissions.includes('users:manage')) {
          throw new ApiError('FORBIDDEN', 'Se requiere permiso users:manage para establecer overrides de plan', 403);
        }
        const { plan_id, reason } = ctx.body as { plan_id: PlanId | null; reason: string | null };
        const config = ctx.commercialService.setPlanOverride(ctx.params.orgId, plan_id, reason, ctx.principal.user_id);
        return ok(config, undefined, 200);
      },
    }),

    // ---------------------------------------------------------------------------
    // M-48 - Rutas unificadas de integraciones (extiende M-25/M-38 con tenant M-47)
    // ---------------------------------------------------------------------------

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/integrations/catalog`, operation: 'integrations.catalog',
      summary: 'Catalogo unificado de integraciones con contexto de tenant (M-48)',
      handler: (ctx) => {
        if (!ctx.integrationRegistry) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Registro de integraciones no configurado', 503);
        requirePrincipalUser(ctx);
        requireProjectAccess(ctx, ctx.params.projectId);
        return ok(ctx.integrationRegistry.getCatalog('PROJECT'));
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/integrations/:connectorId/status`, operation: 'integrations.status',
      summary: 'Estado unificado de un conector con aislamiento por tenant (M-48)',
      handler: (ctx) => {
        if (!ctx.integrationRegistry) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Registro de integraciones no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        requireProjectAccess(ctx, ctx.params.projectId);
        const tenantCtx: IntegrationTenantContext = {
          organization_id: ctx.tenantContext?.organization_id ?? null,
          team_id: ctx.tenantContext?.team_id ?? null,
          project_id: ctx.params.projectId,
          user_id: principal.user_id,
        };
        return ok(ctx.integrationRegistry.getUnifiedStatus(ctx.params.connectorId, tenantCtx));
      },
    }),

    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/integrations/:connectorId/execute`, operation: 'integrations.execute',
      summary: 'Ejecuta una operacion de integracion con aislamiento por tenant (M-48)', risk: 'HIGH',
      validateBody: (body: unknown) => {
        const obj = (body as Record<string, unknown>) ?? {};
        const operation_id = typeof obj.operation_id === 'string' ? obj.operation_id : '';
        if (!operation_id) throw new ApiError('VALIDATION_ERROR', 'operation_id es obligatorio', 400, { details: { field: 'operation_id' } });
        return { operation_id, ...(obj.payload ? { payload: obj.payload } : {}) };
      },
      handler: async (ctx) => {
        if (!ctx.integrationRegistry) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'Registro de integraciones no configurado', 503);
        const principal = requirePrincipalUser(ctx);
        requireProjectAccess(ctx, ctx.params.projectId);
        const tenantCtx: IntegrationTenantContext = {
          organization_id: ctx.tenantContext?.organization_id ?? null,
          team_id: ctx.tenantContext?.team_id ?? null,
          project_id: ctx.params.projectId,
          user_id: principal.user_id,
        };
        const input = ctx.body as ExecuteOperationInput;
        return ok(await ctx.integrationRegistry.executeOperation(ctx.params.connectorId, input, tenantCtx, principal.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/auth/oidc/status`, operation: 'auth.oidc.status',
      summary: 'Estado de identidad OIDC (sin secretos)', auth: false,
      handler: (ctx) => ok((ctx as unknown as { identity?: IdentityService }).identity?.status() ?? { enabled: false, note: 'OIDC no configurado en este servidor' }),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/auth/oidc/login-url`, operation: 'auth.oidc.login_url',
      summary: 'URL de autorizacion OIDC (Authorization Code + PKCE)', auth: false,
      handler: async (ctx) => ok({ url: await requireIdentity(ctx).buildLoginUrl() }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/auth/oidc/callback`, operation: 'auth.oidc.callback',
      summary: 'Callback OIDC: valida token y crea sesion M-34', auth: false,
      risk: 'MEDIUM', validateBody: validateOidcCallback,
      handler: async (ctx) => ok(await requireIdentity(ctx).loginWithOidcCode(
        String((ctx.body as Record<string, unknown>).code),
        String((ctx.body as Record<string, unknown>).state),
        { ip: ctx.client_ip, user_agent: ctx.user_agent },
      )),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/auth/login`, operation: 'auth.login',
      summary: 'Login local usuario/password; devuelve sesion Bearer una sola vez', auth: false,
      risk: 'MEDIUM', validateBody: validateLogin,
      handler: (ctx) => ok(requireSecurity(ctx).login({
        username: String((ctx.body as Record<string, unknown>).username),
        password: String((ctx.body as Record<string, unknown>).password),
        ip: ctx.client_ip,
        user_agent: ctx.user_agent,
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/auth/logout`, operation: 'auth.logout',
      summary: 'Cierra la sesion actual',
      handler: (ctx) => {
        requireSecurity(ctx).logout(ctx.principal!);
        return ok({ logged_out: true });
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/auth/sessions`, operation: 'auth.sessions',
      summary: 'Sesiones propias (o todas con sessions:read)',
      handler: (ctx) => ok(requireSecurity(ctx).listSessions({
        actor: ctx.principal!,
        user_id: queryString(ctx, 'user_id'),
        status: queryString(ctx, 'status'),
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/auth/sessions/:sessionId/revoke`, operation: 'auth.sessions.revoke',
      summary: 'Revoca una sesion propia o autorizada', risk: 'HIGH', validateBody: validateRevoke,
      handler: (ctx) => ok(requireSecurity(ctx).revokeSession(
        ctx.params.sessionId,
        ctx.principal!,
        String((ctx.body as Record<string, unknown>).reason),
      )),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/openapi.json`, operation: 'openapi.get',
      summary: 'Especificacion OpenAPI de la API',
      handler: () => ok(buildOpenApi(routes.map(({ method, pattern, operation, summary, permission, projectScoped, risk }) => ({
        method, pattern, operation, summary, permission, projectScoped, risk,
      })))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/me`, operation: 'auth.me',
      summary: 'Principal autenticado, roles, permisos y proyectos autorizados',
      handler: (ctx) => ok(ctx.principal),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects`, operation: 'projects.list',
      summary: 'Lista proyectos autorizados', permission: 'project:read',
      handler: (ctx) => page(ctx.services.listProjects(ctx.principal!.projects, { limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset') })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects`, operation: 'projects.create',
      summary: 'Crea proyecto M-10 y binding dinamico de API', permission: 'project:manage',
      risk: 'HIGH', defaultStatus: 201, validateBody: validateProjectCreate,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'projects:manage');
        return ok(ctx.services.createDynamicProject(ctx.body as never, ctx.principal!.subject), undefined, 201);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/update`, operation: 'projects.update',
      summary: 'Edita nombre/descripcion de un proyecto dinamico', permission: 'project:manage',
      projectScoped: true, risk: 'MEDIUM', validateBody: validateProjectUpdate,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'projects:manage');
        return ok(ctx.services.updateDynamicProject(ctx.params.projectId, ctx.body as never, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/archive`, operation: 'projects.archive',
      summary: 'Archiva sin borrar historial', permission: 'project:manage', projectScoped: true, risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'projects:manage');
        return ok(ctx.services.archiveDynamicProject(ctx.params.projectId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId`, operation: 'projects.get',
      summary: 'Detalle de proyecto', permission: 'project:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).projectDetails()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/status`, operation: 'projects.status',
      summary: 'Estado del proyecto', permission: 'project:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).projectStatus()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/health`, operation: 'projects.health',
      summary: 'Salud del proyecto via M-29', permission: 'project:read', projectScoped: true,
      handler: async (ctx) => ok(await project(ctx).projectHealth()),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agents`, operation: 'agents.list',
      summary: 'Catalogo de agentes M-26 y disponibilidad derivada', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listAgents()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agents/:agentId`, operation: 'agents.get',
      summary: 'Detalle de agente: permisos, skills, tareas, misiones, historial y errores', permission: 'agent:read',
      projectScoped: true,
      handler: (ctx) => ok(project(ctx).getAgent(ctx.params.agentId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/skills`, operation: 'skills.list',
      summary: 'Catalogo de skills OpenCode y relaciones reales declaradas', permission: 'skill:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listSkills()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/mcp`, operation: 'mcp.list',
      summary: 'Servidores MCP declarados, estado y tools verificadas', permission: 'mcp:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listMcp()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/memory`, operation: 'memory.list',
      summary: 'Memoria M-12 por proyecto con filtros y paginacion', permission: 'memory:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).memoryRecords({
        type: queryString(ctx, 'type'),
        tags: queryString(ctx, 'tags')?.split(',').map((t) => t.trim()).filter(Boolean),
        since: queryString(ctx, 'since'),
        q: queryString(ctx, 'q'),
        limit: queryInt(ctx, 'limit'),
        offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/knowledge`, operation: 'knowledge.list',
      summary: 'Base de conocimiento M-18/M-19 por proyecto', permission: 'knowledge:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).knowledge(queryString(ctx, 'category'))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/evals`, operation: 'evals.list',
      summary: 'Reportes y metricas EVALS existentes', permission: 'evals:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).evals()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/budgets`, operation: 'budgets.list',
      summary: 'Presupuestos, consumo, restricciones y replanificaciones M-26/M-30', permission: 'budget:read',
      projectScoped: true,
      handler: (ctx) => ok(project(ctx).budgets()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/flakiness`, operation: 'flakiness.list',
      summary: 'Analisis de flakiness M-29 por Test Case', permission: 'memory:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).flakiness(queryString(ctx, 'test_case_id'))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/configuration`, operation: 'configuration.get',
      summary: 'Configuracion segura y estado operativo (sin credenciales)', permission: 'config:read',
      projectScoped: true,
      handler: (ctx) => ok(project(ctx).configuration()),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality`, operation: 'quality.snapshot',
      summary: 'Indicadores de calidad continua con fuentes M-23/M-26/M-28/M-29/M-30', permission: 'quality:read',
      projectScoped: true,
      handler: async (ctx) => ok(await project(ctx).quality().snapshot()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/evaluate`, operation: 'quality.evaluate',
      summary: 'Evalua reglas M-29 con datos reales y persiste alertas', permission: 'quality:manage',
      projectScoped: true, risk: 'MEDIUM',
      handler: async (ctx) => { enforceSecurityPolicy(ctx, 'quality:evaluate'); return ok(await project(ctx).quality().evaluate()); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts`, operation: 'quality.alerts.list',
      summary: 'Alertas con filtros, dedupe y agrupacion', permission: 'quality:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).quality().listAlerts({
        status: queryString(ctx, 'status') as never,
        severity: queryString(ctx, 'severity') as never,
        mission_id: queryString(ctx, 'mission_id'),
        execution_id: queryString(ctx, 'execution_id'),
        owner: queryString(ctx, 'owner'),
        group_key: queryString(ctx, 'group_key'),
        limit: queryInt(ctx, 'limit'),
        offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId`, operation: 'quality.alerts.get',
      summary: 'Detalle de alerta con evidencia e historial', permission: 'quality:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).quality().getAlert(ctx.params.alertId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId/acknowledge`, operation: 'quality.alerts.acknowledge',
      summary: 'Reconoce una alerta', permission: 'alerts:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateNote,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'alerts:manage'); return ok(project(ctx).quality().acknowledge(ctx.params.alertId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).note ?? 'acknowledged'))); },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId/resolve`, operation: 'quality.alerts.resolve',
      summary: 'Resuelve una alerta', permission: 'alerts:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateNote,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'alerts:manage'); return ok(project(ctx).quality().resolve(ctx.params.alertId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).note ?? 'resolved'))); },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId/dismiss`, operation: 'quality.alerts.dismiss',
      summary: 'Descarta una alerta con motivo', permission: 'alerts:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateNote,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'alerts:manage'); return ok(project(ctx).quality().dismiss(ctx.params.alertId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).note ?? 'dismissed'))); },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId/assign`, operation: 'quality.alerts.assign',
      summary: 'Asigna responsable', permission: 'alerts:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateOwner,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'alerts:manage'); return ok(project(ctx).quality().assign(ctx.params.alertId, String((ctx.body as Record<string, unknown>).owner), ctx.principal!.subject)); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality/groups`, operation: 'quality.groups',
      summary: 'Agrupacion de alertas repetidas', permission: 'quality:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).quality().groups()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality/rules`, operation: 'quality.rules.list',
      summary: 'Reglas de alerta persistentes', permission: 'quality:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).quality().listRules()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/rules`, operation: 'quality.rules.save',
      summary: 'Crea o actualiza una regla', permission: 'quality:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateAlertRule,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'quality:manage'); return ok(project(ctx).quality().saveRule((ctx.body as Record<string, unknown>).rule as never)); },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/rules/:ruleId/toggle`, operation: 'quality.rules.toggle',
      summary: 'Activa/desactiva una regla', permission: 'quality:manage', projectScoped: true, risk: 'MEDIUM', validateBody: validateToggle,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'quality:manage'); return ok(project(ctx).quality().toggleRule(ctx.params.ruleId, Boolean((ctx.body as Record<string, unknown>).enabled))); },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/quality/alerts/:alertId/action`, operation: 'quality.alerts.action',
      summary: 'Accion controlada sobre alerta (mision, reporte, recomendacion, notificacion local)', permission: 'alerts:manage',
      projectScoped: true, risk: 'HIGH', validateBody: validateAlertAction,
      handler: async (ctx) => {
        enforceSecurityPolicy(ctx, 'alerts:action');
        const body = ctx.body as Record<string, unknown>;
        return ok(await project(ctx).quality().act(ctx.params.alertId, String(body.action), ctx.principal!.subject, body));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/quality/notifications`, operation: 'quality.notifications',
      summary: 'Notificaciones locales generadas por acciones', permission: 'quality:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).quality().notifications(queryInt(ctx, 'limit') ?? 100)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/catalog`, operation: 'agent_eval.catalog',
      summary: 'Catalogo de agentes, versiones, datasets y runs', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.catalog()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/versions`, operation: 'agent_eval.versions.list',
      summary: 'Versiones registradas', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.listVersions(queryString(ctx, 'agent_id'))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/versions`, operation: 'agent_eval.versions.register',
      summary: 'Registra la version actual de un agente o una candidata', permission: 'agent-eval:manage',
      projectScoped: true, risk: 'MEDIUM', validateBody: validateRegisterVersion,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'agents:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(ctx.services.evaluation.registerVersion(String(body.agent_id), {
          ...(body.instructions_text ? { instructions_text: String(body.instructions_text) } : {}),
          ...(body.status ? { status: body.status as 'ACTIVE' | 'CANDIDATE' | 'ARCHIVED' } : {}),
          ...(body.parent_version ? { parent_version: Number(body.parent_version) } : {}),
          created_by: ctx.principal!.subject,
        }), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/datasets`, operation: 'agent_eval.datasets.list',
      summary: 'Datasets versionados', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.listDatasets(queryString(ctx, 'agent_id'))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/datasets`, operation: 'agent_eval.datasets.save',
      summary: 'Crea o versiona un dataset', permission: 'agent-eval:manage', projectScoped: true,
      risk: 'MEDIUM', defaultStatus: 201, validateBody: validateDataset,
      handler: (ctx) => ok(ctx.services.evaluation.createDataset(ctx.body as never, ctx.principal!.subject), undefined, 201),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/datasets/:datasetId`, operation: 'agent_eval.datasets.get',
      summary: 'Detalle de dataset', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.getDataset(ctx.params.datasetId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/runs`, operation: 'agent_eval.runs.create',
      summary: 'Ejecuta una evaluacion independiente y persistente', permission: 'agent-eval:run',
      projectScoped: true, risk: 'MEDIUM', defaultStatus: 201, validateBody: validateEvalRun,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        return ok(ctx.services.evaluation.run({
          agent_id: String(body.agent_id),
          version: Number(body.version),
          dataset_id: String(body.dataset_id),
          project_id: ctx.params.projectId,
          actor: ctx.principal!.subject,
        }), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/runs`, operation: 'agent_eval.runs.list',
      summary: 'Historial de evaluaciones', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.listRuns({
        agent_id: queryString(ctx, 'agent_id'),
        dataset_id: queryString(ctx, 'dataset_id'),
        project_id: ctx.params.projectId,
        limit: queryInt(ctx, 'limit'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/runs/:runId`, operation: 'agent_eval.runs.get',
      summary: 'Detalle de run con casos y evidencia', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.getRun(ctx.params.runId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/compare`, operation: 'agent_eval.compare',
      summary: 'Compara dos versiones de agente', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => {
        const agentId = queryString(ctx, 'agent_id');
        const from = queryInt(ctx, 'from_version');
        const to = queryInt(ctx, 'to_version');
        if (!agentId || from === undefined || to === undefined) {
          throw new ApiError('VALIDATION_ERROR', 'agent_id, from_version y to_version son obligatorios', 400);
        }
        return ok(ctx.services.evaluation.compare({ agent_id: agentId, from_version: from, to_version: to, dataset_id: queryString(ctx, 'dataset_id') }));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/history`, operation: 'agent_eval.history',
      summary: 'Historial y tendencia por agente', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => {
        const agentId = queryString(ctx, 'agent_id');
        if (!agentId) throw new ApiError('VALIDATION_ERROR', 'agent_id es obligatorio', 400);
        return ok(ctx.services.evaluation.history(agentId, ctx.params.projectId));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/proposals`, operation: 'agent_eval.proposals.list',
      summary: 'Propuestas de mejora y estado', permission: 'agent-eval:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.evaluation.listProposals(queryString(ctx, 'agent_id'))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/proposals`, operation: 'agent_eval.proposals.create',
      summary: 'Genera version candidata desde casos fallidos', permission: 'agent-eval:manage',
      projectScoped: true, risk: 'MEDIUM', defaultStatus: 201, validateBody: validateProposalCreate,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        return ok(ctx.services.evaluation.createProposal({
          agent_id: String(body.agent_id), version: Number(body.version), dataset_id: String(body.dataset_id), actor: ctx.principal!.subject,
        }), undefined, 201);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/proposals/:proposalId/evaluate`, operation: 'agent_eval.proposals.evaluate',
      summary: 'Evalua la version candidata y recomienda', permission: 'agent-eval:run', projectScoped: true, risk: 'MEDIUM',
      handler: (ctx) => ok(ctx.services.evaluation.evaluateProposal(ctx.params.proposalId, {
        project_id: ctx.params.projectId, actor: ctx.principal!.subject,
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/proposals/:proposalId/apply`, operation: 'agent_eval.proposals.apply',
      summary: 'Aplica mejora aprobada por M-34', permission: 'agent-eval:approve', projectScoped: true, risk: 'HIGH',
      validateBody: validateApprovalId,
      handler: (ctx) => {
        enforceSecurityDeny(ctx, 'agents:improve');
        if (!ctx.security) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'M-34 es obligatorio para aplicar mejoras', 503);
        const body = ctx.body as Record<string, unknown>;
        const authorization = ctx.security.authorizeAdminOperation(
          'agents:improve', ctx.params.projectId, { proposal_id: ctx.params.proposalId, action: 'apply' },
          ctx.principal!, body.approval_id as string | undefined,
        );
        if (authorization.approval_required) return ok({ approval_required: true, approval: authorization.approval }, undefined, 202);
        return ok(ctx.services.evaluation.applyProposal(ctx.params.proposalId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-evaluation/proposals/:proposalId/rollback`, operation: 'agent_eval.proposals.rollback',
      summary: 'Rollback de una mejora aplicada', permission: 'agent-eval:approve', projectScoped: true, risk: 'HIGH',
      validateBody: validateApprovalId,
      handler: (ctx) => {
        enforceSecurityDeny(ctx, 'agents:improve');
        if (!ctx.security) throw new ApiError('DEPENDENCY_NOT_CONFIGURED', 'M-34 es obligatorio para rollback', 503);
        const body = ctx.body as Record<string, unknown>;
        const authorization = ctx.security.authorizeAdminOperation(
          'agents:improve', ctx.params.projectId, { proposal_id: ctx.params.proposalId, action: 'rollback' },
          ctx.principal!, body.approval_id as string | undefined,
        );
        if (authorization.approval_required) return ok({ approval_required: true, approval: authorization.approval }, undefined, 202);
        return ok(ctx.services.evaluation.rollbackProposal(ctx.params.proposalId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/inventory`, operation: 'audit_center.inventory',
      summary: 'Inventario de evidencia y fuentes de auditoria', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).inventory(auditExtras(ctx))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/verify`, operation: 'audit_center.verify',
      summary: 'Verifica integridad de evidencia y cadena de auditoria', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).verify(auditExtras(ctx))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/packages`, operation: 'audit_center.packages.list',
      summary: 'Paquetes de auditoria generados', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).listPackages()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/packages`, operation: 'audit_center.packages.create',
      summary: 'Genera un paquete de auditoria con evidencia real', permission: 'audit:package', projectScoped: true,
      risk: 'HIGH', defaultStatus: 201, validateBody: validateAuditPackage,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'audit:package');
        const body = ctx.body as Record<string, unknown>;
        return ok(ctx.services.auditCenter(ctx.params.projectId).createPackage({
          scope: body.scope as never,
          ...(body.title ? { title: String(body.title) } : {}),
          actor: ctx.principal!.subject,
        }, auditExtras(ctx)), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/packages/:packageId`, operation: 'audit_center.packages.get',
      summary: 'Detalle de paquete', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).getPackage(ctx.params.packageId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/packages/:packageId/export`, operation: 'audit_center.packages.export',
      summary: 'Exporta JSON o Markdown verificable', permission: 'audit:export', projectScoped: true,
      risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'audit:export');
        const format = queryString(ctx, 'format') === 'markdown' ? 'markdown' : 'json';
        return ok(ctx.services.auditCenter(ctx.params.projectId).exportPackage(ctx.params.packageId, format, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/controls`, operation: 'audit_center.controls.list',
      summary: 'Matriz de controles por marco con brechas', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).controls(queryString(ctx, 'framework'), auditExtras(ctx))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/controls/:controlId`, operation: 'audit_center.controls.update',
      summary: 'Actualiza responsable/estado/nota de un control', permission: 'audit:controls', projectScoped: true,
      risk: 'HIGH', validateBody: validateAuditControl,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'audit:controls');
        return ok(ctx.services.auditCenter(ctx.params.projectId).updateControl(ctx.params.controlId, ctx.body as never, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/retention`, operation: 'audit_center.retention.get',
      summary: 'Politica de retencion y candidatos (sin borrar)', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).retention()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/retention`, operation: 'audit_center.retention.update',
      summary: 'Actualiza politica de retencion', permission: 'audit:retention', projectScoped: true,
      risk: 'HIGH', validateBody: validateRetention,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'audit:retention');
        return ok(ctx.services.auditCenter(ctx.params.projectId).setRetention(ctx.body as never, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/access-log`, operation: 'audit_center.access_log',
      summary: 'Registro append-only de consultas y exportaciones', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).accessLog(queryInt(ctx, 'limit') ?? 100)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit-center/chain`, operation: 'audit_center.chain',
      summary: 'Verifica la cadena de hashes de eventos de auditoria', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.auditCenter(ctx.params.projectId).verifyChain()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/keys`, operation: 'enterprise_integrations.keys.status',
      summary: 'Estado del proveedor de claves y versiones (sin material de clave)', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().keyManagementStatus()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/keys/rotate`, operation: 'enterprise_integrations.keys.rotate',
      summary: 'Rota la clave activa y re-cifra secretos existentes', permission: 'integration:manage',
      projectScoped: true, risk: 'HIGH', validateBody: validateEnterpriseReason,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:keys');
        return ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().rotateIntegrationKeys(ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/keys/revoke`, operation: 'enterprise_integrations.keys.revoke',
      summary: 'Revoca una version de clave sin secretos referenciados', permission: 'integration:manage',
      projectScoped: true, risk: 'HIGH', validateBody: validateKeyRevoke,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:keys');
        return ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().revokeKeyVersion(
          (ctx.body as Record<string, unknown>).version as number,
          ctx.principal!.subject,
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/catalog`, operation: 'enterprise_integrations.catalog',
      summary: 'Catalogo Enterprise de conectores y capacidades', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().catalog()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections`, operation: 'enterprise_integrations.connections.list',
      summary: 'Conexiones Enterprise (sin secretos)', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().listConnections()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/status-matrix`, operation: 'enterprise_integrations.connections.matrix',
      summary: 'Matriz honesta de verificacion de los 10 conectores', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().statusMatrix()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId`, operation: 'enterprise_integrations.connections.get',
      summary: 'Detalle de conexion y estado M-25 compatible', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => {
        const service = ctx.services.project(ctx.params.projectId).enterpriseIntegrations();
        return ok({ connection: service.getConnection(ctx.params.connectorId), m25: service.m25Status(ctx.params.connectorId) });
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/configure`, operation: 'enterprise_integrations.connections.configure',
      summary: 'Configura conexion y cifra secretos en reposo', permission: 'integration:manage',
      projectScoped: true, risk: 'HIGH', validateBody: validateEnterpriseConfigure,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:manage');
        return ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().configure(
          ctx.params.connectorId,
          ctx.body as { name?: string; config?: Record<string, unknown>; secrets?: Record<string, string | null> },
          ctx.principal!.subject,
        ));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/test`, operation: 'enterprise_integrations.connections.test',
      summary: 'Ejecuta probe con timeout/reintentos; nunca inventa CONNECTED', permission: 'integration:manage',
      projectScoped: true, risk: 'HIGH',
      handler: async (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:manage');
        return ok(await ctx.services.project(ctx.params.projectId).enterpriseIntegrations().testConnection(ctx.params.connectorId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/health`, operation: 'enterprise_integrations.connections.health',
      summary: 'Health check y transicion honesta de estado', permission: 'integration:manage',
      projectScoped: true, risk: 'MEDIUM',
      handler: async (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:manage');
        return ok(await ctx.services.project(ctx.params.projectId).enterpriseIntegrations().healthCheck(ctx.params.connectorId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/disable`, operation: 'enterprise_integrations.connections.disable',
      summary: 'Deshabilita conexion', permission: 'integration:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateEnterpriseReason,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:manage');
        return ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().disable(
          ctx.params.connectorId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).reason),
        ));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/revoke`, operation: 'enterprise_integrations.connections.revoke',
      summary: 'Revoca conexion y elimina secretos cifrados', permission: 'integration:manage',
      projectScoped: true, risk: 'HIGH', validateBody: validateEnterpriseReason,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'integrations:manage');
        return ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().revoke(
          ctx.params.connectorId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).reason),
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/connections/:connectorId/audit`, operation: 'enterprise_integrations.connections.audit',
      summary: 'Auditoria de la conexion (sin secretos)', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().audit(
        ctx.params.connectorId, queryInt(ctx, 'limit') ?? 100,
      )),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/enterprise-integrations/audit`, operation: 'enterprise_integrations.audit',
      summary: 'Auditoria Enterprise del proyecto', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(ctx.services.project(ctx.params.projectId).enterpriseIntegrations().audit(
        undefined, queryInt(ctx, 'limit') ?? 100,
      )),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-tasks`, operation: 'agent_tasks.list',
      summary: 'Tareas de agentes ejecutadas o en ejecucion', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).agentRuntime().list()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-tasks`, operation: 'agent_tasks.start',
      summary: 'Ejecuta un agente real via OpenCode CLI', permission: 'agent:execute', projectScoped: true,
      risk: 'HIGH', defaultStatus: 202, validateBody: validateAgentTask,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'agents:execute');
        const body = ctx.body as Record<string, unknown>;
        if (body.auto_approve === true && !ctx.principal!.roles.includes('admin')) {
          throw new ApiError('FORBIDDEN', 'auto_approve requiere rol admin', 403);
        }
        // M-58: contexto conversacional real del Asistente (pedidos previos del
        // usuario en la misma conversacion). Nunca incluye credenciales.
        const rawPrompt = String(body.prompt);
        const taskContext = body.context && typeof body.context === 'object'
          ? body.context as Record<string, unknown>
          : undefined;
        const previous = Array.isArray(taskContext?.previous_requests)
          ? taskContext.previous_requests.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          : [];
        const contextualPrompt = previous.length > 0
          ? `${[
            'Contexto de la conversacion (pedidos previos del usuario, solo como referencia):',
            ...previous.map((item, index) => `${index + 1}. ${item.slice(0, 1200)}`),
            '',
            'Pedido actual:',
            rawPrompt,
          ].join('\n').slice(0, 19_500)}`
          : rawPrompt;
        return ok(project(ctx).agentRuntime().start({
          agent_id: String(body.agent_id), prompt: contextualPrompt,
          ...(body.title ? { title: String(body.title) } : {}),
          ...(body.session_id ? { session_id: String(body.session_id) } : {}),
          ...(body.parent_mission_id ? { parent_mission_id: String(body.parent_mission_id) } : {}),
          auto_approve: body.auto_approve === true,
          created_by: ctx.principal!.subject,
        }), undefined, 202);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-tasks/:taskId`, operation: 'agent_tasks.get',
      summary: 'Estado, eventos y salida de una tarea de agente', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).agentRuntime().get(ctx.params.taskId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/agent-tasks/:taskId/cancel`, operation: 'agent_tasks.cancel',
      summary: 'Cancela una tarea en ejecucion', permission: 'agent:execute', projectScoped: true, risk: 'MEDIUM',
      handler: (ctx) => ok(project(ctx).agentRuntime().cancel(ctx.params.taskId, ctx.principal!.subject)),
    }),
    // -------------------------------------------------------------------------
    // M-58 - Asistente IA: conversaciones persistentes por usuario/tenant.
    // -------------------------------------------------------------------------
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/assistant/conversations`, operation: 'assistant.conversations.list',
      summary: 'Lista conversaciones del Asistente del usuario autenticado', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => ok({ conversations: project(ctx).assistantConversations.list(assistantScope(ctx)) }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/assistant/conversations`, operation: 'assistant.conversations.create',
      summary: 'Crea una conversacion persistente del Asistente', permission: 'agent:read', projectScoped: true,
      validateBody: validateAssistantConversationCreate,
      handler: (ctx) => {
        const scope = assistantScope(ctx);
        const body = ctx.body as { title?: string };
        return ok(project(ctx).assistantConversations.create(scope, body), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/assistant/conversations/:conversationId`, operation: 'assistant.conversations.get',
      summary: 'Obtiene una conversacion propia del Asistente con su historial', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).assistantConversations.get(assistantScope(ctx), ctx.params.conversationId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/assistant/conversations/:conversationId/messages`, operation: 'assistant.messages.create',
      summary: 'Agrega un mensaje a una conversacion propia y devuelve contexto previo', permission: 'agent:read', projectScoped: true,
      validateBody: validateAssistantMessageCreate,
      handler: (ctx) => {
        const scope = assistantScope(ctx);
        const input = ctx.body as {
          role: 'user' | 'assistant'; text: string; status?: 'processing' | 'done' | 'error';
          target_label?: string; job_kind?: 'mission' | 'task'; job_id?: string; error_text?: string;
        };
        const result = project(ctx).assistantConversations.appendMessage(scope, ctx.params.conversationId, input);
        return ok(result, undefined, 201);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/assistant/conversations/:conversationId/messages/:messageId`, operation: 'assistant.messages.update',
      summary: 'Actualiza estado, vinculo a trabajo o error de un mensaje de asistente', permission: 'agent:read', projectScoped: true,
      validateBody: validateAssistantMessageUpdate,
      handler: (ctx) => {
        const scope = assistantScope(ctx);
        const input = ctx.body as {
          status?: 'processing' | 'done' | 'error'; text?: string; target_label?: string;
          job_kind?: 'mission' | 'task'; job_id?: string; error_text?: string;
        };
        return ok(project(ctx).assistantConversations.updateMessage(scope, ctx.params.conversationId, ctx.params.messageId, input));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog`, operation: 'visual_catalog.list',
      summary: 'Aplicaciones objetivo y entornos del proyecto', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).visualCatalog().list()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/applications`, operation: 'visual_catalog.applications.upsert',
      summary: 'Crea o edita una aplicacion objetivo', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateApplication,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).visualCatalog().upsertApplication({
          ...(body.application_id ? { application_id: String(body.application_id) } : {}),
          name: String(body.name),
          ...(body.description ? { description: String(body.description) } : {}),
          ...(body.base_url ? { base_url: String(body.base_url) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/applications/:applicationId/archive`, operation: 'visual_catalog.applications.archive',
      summary: 'Archiva una aplicacion y desactiva sus entornos', permission: 'catalog:manage', projectScoped: true,
      risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).visualCatalog().archiveApplication(ctx.params.applicationId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/applications/:applicationId`, operation: 'visual_catalog.applications.get',
      summary: 'Detalle de aplicacion', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).visualCatalog().getApplication(ctx.params.applicationId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/environments`, operation: 'visual_catalog.environments.upsert',
      summary: 'Crea o edita un entorno de una aplicacion', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateEnvironment,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).visualCatalog().upsertEnvironment({
          ...(body.environment_id ? { environment_id: String(body.environment_id) } : {}),
          application_id: String(body.application_id),
          name: String(body.name),
          ...(body.base_url ? { base_url: String(body.base_url) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/environments/:environmentId/toggle`, operation: 'visual_catalog.environments.toggle',
      summary: 'Activa o desactiva un entorno', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateEnvironmentToggle,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).visualCatalog().toggleEnvironment(ctx.params.environmentId, Boolean((ctx.body as Record<string, unknown>).active), ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/visual-catalog/environments/:environmentId`, operation: 'visual_catalog.environments.get',
      summary: 'Detalle de entorno', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).visualCatalog().getEnvironment(ctx.params.environmentId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites`, operation: 'test_suites.list',
      summary: 'Suites y casos visuales del proyecto (M-42.3)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listTestSuites()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites`, operation: 'test_suites.upsert',
      summary: 'Crea o edita una suite visual', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTestSuite,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().upsertSuite({
          ...(body.suite_id ? { suite_id: String(body.suite_id) } : {}),
          name: String(body.name),
          ...(body.description !== undefined ? { description: String(body.description) } : {}),
          ...(body.application_id !== undefined ? { application_id: body.application_id as string | null } : {}),
          ...(body.environment_id !== undefined ? { environment_id: body.environment_id as string | null } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId`, operation: 'test_suites.get',
      summary: 'Detalle de suite visual', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testManagement().getSuite(ctx.params.suiteId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/archive`, operation: 'test_suites.archive',
      summary: 'Archiva una suite (conserva casos e historial)', permission: 'catalog:manage', projectScoped: true,
      risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().setSuiteStatus(ctx.params.suiteId, 'ARCHIVED', ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/toggle`, operation: 'test_suites.toggle',
      summary: 'Activa o desactiva una suite', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateStatusToggle,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const active = Boolean((ctx.body as Record<string, unknown>).active);
        return ok(project(ctx).testManagement().setSuiteStatus(ctx.params.suiteId, active ? 'ACTIVE' : 'INACTIVE', ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/reorder-cases`, operation: 'test_suites.reorder_cases',
      summary: 'Reordena los casos no archivados de la suite', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateReorderCases,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().reorderCases(
          ctx.params.suiteId,
          (ctx.body as Record<string, unknown>).test_case_ids as string[],
          ctx.principal!.subject,
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/executions`, operation: 'test_suites.executions',
      summary: 'Historial real de ejecuciones de la suite (M-30/M-27)', permission: 'execution:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listSuiteExecutions(ctx.params.suiteId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/execute`, operation: 'test_suites.execute',
      summary: 'Ejecuta suite o casos visuales mediante M-30/M-27', permission: 'execution:create', projectScoped: true,
      risk: 'HIGH', defaultStatus: 201, validateBody: validateVisualExecute,
      handler: async (ctx) => {
        enforceSecurityPolicy(ctx, 'executions:run');
        return ok(await project(ctx).startVisualExecution(ctx.principal!.subject, ctx.params.suiteId, ctx.body as Record<string, unknown>), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases`, operation: 'test_cases.list',
      summary: 'Casos visuales del proyecto (opcional ?suite_id=)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ cases: project(ctx).testManagement().listCases(queryString(ctx, 'suite_id')) }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases`, operation: 'test_cases.upsert',
      summary: 'Crea o edita un caso visual', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTestCase,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().upsertCase({
          ...(body.test_case_id ? { test_case_id: String(body.test_case_id) } : {}),
          suite_id: String(body.suite_id),
          name: String(body.name),
          ...(body.description !== undefined ? { description: String(body.description) } : {}),
          ...(body.objective !== undefined ? { objective: String(body.objective) } : {}),
          ...(body.preconditions !== undefined ? { preconditions: String(body.preconditions) } : {}),
          steps: body.steps,
          ...(body.expected_result !== undefined ? { expected_result: String(body.expected_result) } : {}),
          ...(body.priority !== undefined ? { priority: String(body.priority) } : {}),
          ...(body.type !== undefined ? { type: String(body.type) } : {}),
          ...(body.tags !== undefined ? { tags: body.tags as string[] | string } : {}),
          ...(body.spec !== undefined ? { spec: String(body.spec) } : {}),
          ...(body.test_name !== undefined ? { test_name: String(body.test_name) } : {}),
          ...(body.assigned_to !== undefined ? { assigned_to: String(body.assigned_to) } : {}),
          ...(body.depends_on !== undefined ? { depends_on: body.depends_on as string[] | string } : {}),
          ...(body.status !== undefined ? { status: String(body.status) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/duplicates`, operation: 'test_cases.duplicates',
      summary: 'Candidatos a casos duplicados o redundantes (M-44)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ candidates: project(ctx).testManagement().findDuplicateCandidates() }),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/:testCaseId`, operation: 'test_cases.get',
      summary: 'Detalle de caso visual', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testManagement().getCase(ctx.params.testCaseId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/:testCaseId/duplicate`, operation: 'test_cases.duplicate',
      summary: 'Duplica un caso visual en su suite', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().duplicateCase(ctx.params.testCaseId, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/:testCaseId/archive`, operation: 'test_cases.archive',
      summary: 'Archiva un caso visual (conserva historial)', permission: 'catalog:manage', projectScoped: true,
      risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().setCaseStatus(ctx.params.testCaseId, 'ARCHIVED', ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/:testCaseId/toggle`, operation: 'test_cases.toggle',
      summary: 'Activa o desactiva un caso visual', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateStatusToggle,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const active = Boolean((ctx.body as Record<string, unknown>).active);
        return ok(project(ctx).testManagement().setCaseStatus(ctx.params.testCaseId, active ? 'ACTIVE' : 'INACTIVE', ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-plans`, operation: 'test_plans.list',
      summary: 'Planes de prueba del proyecto (M-44)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ plans: project(ctx).testManagement().list().plans }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-plans`, operation: 'test_plans.upsert',
      summary: 'Crea o edita un plan de prueba', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTestPlan,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().upsertPlan({
          ...(body.plan_id ? { plan_id: String(body.plan_id) } : {}),
          name: String(body.name),
          ...(body.description !== undefined ? { description: String(body.description) } : {}),
          ...(body.objective !== undefined ? { objective: String(body.objective) } : {}),
          ...(body.suite_ids !== undefined ? { suite_ids: body.suite_ids as string[] } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-plans/:planId`, operation: 'test_plans.get',
      summary: 'Detalle de plan de prueba', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testManagement().getPlan(ctx.params.planId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-plans/:planId/archive`, operation: 'test_plans.archive',
      summary: 'Archiva un plan de prueba', permission: 'catalog:manage', projectScoped: true, risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().setPlanStatus(ctx.params.planId, 'ARCHIVED', ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-plans/:planId/toggle`, operation: 'test_plans.toggle',
      summary: 'Activa o desactiva un plan de prueba', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateStatusToggle,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const active = Boolean((ctx.body as Record<string, unknown>).active);
        return ok(project(ctx).testManagement().setPlanStatus(ctx.params.planId, active ? 'ACTIVE' : 'INACTIVE', ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-templates`, operation: 'test_templates.list',
      summary: 'Plantillas de casos del proyecto (M-44)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ templates: project(ctx).testManagement().list().templates }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-templates`, operation: 'test_templates.upsert',
      summary: 'Crea o edita una plantilla de caso', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTestTemplate,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().upsertTemplate({
          ...(body.template_id ? { template_id: String(body.template_id) } : {}),
          name: String(body.name),
          ...(body.description !== undefined ? { description: String(body.description) } : {}),
          ...(body.objective !== undefined ? { objective: String(body.objective) } : {}),
          ...(body.preconditions !== undefined ? { preconditions: String(body.preconditions) } : {}),
          steps: body.steps,
          ...(body.expected_result !== undefined ? { expected_result: String(body.expected_result) } : {}),
          ...(body.priority !== undefined ? { priority: String(body.priority) } : {}),
          ...(body.type !== undefined ? { type: String(body.type) } : {}),
          ...(body.tags !== undefined ? { tags: body.tags as string[] | string } : {}),
          ...(body.spec !== undefined ? { spec: String(body.spec) } : {}),
          ...(body.test_name !== undefined ? { test_name: String(body.test_name) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-templates/:templateId/apply`, operation: 'test_templates.apply',
      summary: 'Aplica una plantilla creando un caso en una suite', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTemplateApply,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().applyTemplate(ctx.params.templateId, {
          suite_id: String(body.suite_id),
          ...(body.name ? { name: String(body.name) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-templates/:templateId/archive`, operation: 'test_templates.archive',
      summary: 'Archiva una plantilla', permission: 'catalog:manage', projectScoped: true, risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().setTemplateStatus(ctx.params.templateId, 'ARCHIVED', ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-data-sets`, operation: 'test_data_sets.list',
      summary: 'Datasets de prueba del proyecto (M-44)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ datasets: project(ctx).testManagement().list().datasets }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-data-sets`, operation: 'test_data_sets.upsert',
      summary: 'Crea o edita un dataset de prueba (solo esquema)', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateTestDataSet,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).testManagement().upsertDataset({
          ...(body.dataset_id ? { dataset_id: String(body.dataset_id) } : {}),
          name: String(body.name),
          ...(body.kind !== undefined ? { kind: String(body.kind) } : {}),
          ...(body.description !== undefined ? { description: String(body.description) } : {}),
          fields: body.fields as string[] | string,
          ...(body.restrictions !== undefined ? { restrictions: String(body.restrictions) } : {}),
        }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-data-sets/:datasetId/preview`, operation: 'test_data_sets.preview',
      summary: 'Vista previa sintetica de un dataset', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testManagement().previewDataset(ctx.params.datasetId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-data-sets/:datasetId/archive`, operation: 'test_data_sets.archive',
      summary: 'Archiva un dataset de prueba', permission: 'catalog:manage', projectScoped: true, risk: 'HIGH',
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).testManagement().setDatasetStatus(ctx.params.datasetId, 'ARCHIVED', ctx.principal!.subject));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/defects`, operation: 'defects.list',
      summary: 'Defectos en triage del proyecto (M-44)', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok({ defects: project(ctx).testManagement().list().defects }),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/defects`, operation: 'defects.create',
      summary: 'Crea un defecto desde una ejecucion verificada', permission: 'execution:create', projectScoped: true, defaultStatus: 201,
      risk: 'MEDIUM', validateBody: validateDefectCreate,
      handler: (ctx) => ok(project(ctx).createDefect(ctx.body as { execution_id: string; test_case_id?: string; title: string; description?: string; severity?: string }, ctx.principal!.subject)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/defects/:defectId/status`, operation: 'defects.set_status',
      summary: 'Cambia el estado de un defecto (triage)', permission: 'execution:create', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateDefectStatus,
      handler: (ctx) => ok(project(ctx).testManagement().setDefectStatus(
        ctx.params.defectId,
        String((ctx.body as Record<string, unknown>).status),
        ctx.principal!.subject,
      )),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/comments`, operation: 'comments.list',
      summary: 'Comentarios de un caso/suite/ejecucion', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => {
        const targetType = queryString(ctx, 'target_type');
        const targetId = queryString(ctx, 'target_id');
        if (!targetType || !targetId) throw new ApiError('VALIDATION_ERROR', 'target_type y target_id son obligatorios', 400);
        return ok({ comments: project(ctx).testManagement().listComments(targetType, targetId) });
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/comments`, operation: 'comments.create',
      summary: 'Agrega un comentario de equipo', permission: 'execution:create', projectScoped: true, defaultStatus: 201,
      risk: 'LOW', validateBody: validateCommentCreate,
      handler: (ctx) => ok(project(ctx).addComment(ctx.body as { target_type: string; target_id: string; body: string }, ctx.principal!.subject)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/requirements/coverage`, operation: 'requirements.coverage',
      summary: 'Cobertura de requisitos M-10 contra casos M-42.3', permission: 'project:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).requirementsCoverage()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/requirements`, operation: 'requirements.create',
      summary: 'Crea una historia de usuario en el contexto M-10', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateRequirementCreate,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).createRequirement(ctx.body as { story_id?: string; title: string; description?: string; acceptance_criteria?: string[]; status?: string }, ctx.principal!.subject));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/requirements/:storyId/link-case`, operation: 'requirements.link_case',
      summary: 'Vincula un caso visual a una historia', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateLinkCase,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).linkCaseToRequirement(ctx.params.storyId, String((ctx.body as Record<string, unknown>).test_case_id), true));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/requirements/:storyId/unlink-case`, operation: 'requirements.unlink_case',
      summary: 'Desvincula un caso visual de una historia', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateLinkCase,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).linkCaseToRequirement(ctx.params.storyId, String((ctx.body as Record<string, unknown>).test_case_id), false));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/test-cases/:testCaseId/negative-suggestions`, operation: 'test_cases.negative_suggestions',
      summary: 'Propuestas de escenarios negativos para un caso', permission: 'catalog:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testManagement().suggestNegativeCases(ctx.params.testCaseId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/test-suites/:suiteId/generate-from-openapi`, operation: 'test_suites.generate_openapi',
      summary: 'Genera casos borrador desde un contrato OpenAPI', permission: 'catalog:manage', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateOpenApiGenerate,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'catalog:manage');
        return ok(project(ctx).generateCasesFromOpenApi(
          ctx.params.suiteId,
          (ctx.body as Record<string, unknown>).openapi,
          ctx.principal!.subject,
        ));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/from-stories`, operation: 'automations.from_stories',
      summary: 'Genera automatizaciones M-28 desde historias/criterios', permission: 'automation:generate', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateFromStories,
      handler: (ctx) => ok(project(ctx).generateFromStories((ctx.body as Record<string, unknown>).story_id as string | undefined, ctx.principal!.subject)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/agent-recommendations`, operation: 'agents.recommendations',
      summary: 'Recomendacion de especialistas para un objetivo (M-44)', permission: 'agent:read', projectScoped: true,
      handler: (ctx) => {
        const objective = queryString(ctx, 'objective');
        if (!objective || objective.trim().length < 3) throw new ApiError('VALIDATION_ERROR', 'objective (?objective=) es obligatorio', 400);
        return ok(project(ctx).agentRecommendations(objective));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/consistency`, operation: 'missions.consistency',
      summary: 'Consistencia de misión: evidencia y contradicciones (M-44)', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionConsistency(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions`, operation: 'missions.list',
      summary: 'Lista misiones M-26', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listMissions({
        status: queryString(ctx, 'status'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/missions`, operation: 'missions.create',
      summary: 'Crea una mision M-26 (no la ejecuta)', permission: 'mission:create',
      projectScoped: true, risk: 'MEDIUM', defaultStatus: 201, validateBody: validateMissionCreate,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'missions:create'); return ok(project(ctx).createMission(ctx.body as Record<string, unknown>), undefined, 201); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId`, operation: 'missions.get',
      summary: 'Consulta una mision', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).mapMission(project(ctx).getMission(ctx.params.missionId))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/tasks`, operation: 'missions.tasks',
      summary: 'Tareas de la mision', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionTasks(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/agents`, operation: 'missions.agents',
      summary: 'Agentes asignados', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionAgents(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/plan`, operation: 'missions.plan',
      summary: 'Plan, presupuesto y operaciones reales de la mision', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionPlan(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/tasks/:taskId`, operation: 'missions.task',
      summary: 'Espacio de tarea: dependencias, presupuesto, evidencia, resultado e historial', permission: 'mission:read',
      projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionTask(ctx.params.missionId, ctx.params.taskId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/activity`, operation: 'missions.activity',
      summary: 'Actividad de mision desde M-26 y M-29 (sin bus paralelo)', permission: 'mission:read',
      projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionActivity(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/files`, operation: 'missions.files',
      summary: 'Archivos y evidencias controladas de la mision', permission: 'evidence:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionFiles(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/files/:fileId/content`, operation: 'missions.files.content',
      summary: 'Contenido acotado de un archivo listado de la mision', permission: 'evidence:read', projectScoped: true,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'evidence:read'); return ok(project(ctx).missionFileContent(ctx.params.missionId, ctx.params.fileId)); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/result`, operation: 'missions.result',
      summary: 'Resultados persistidos de la mision', permission: 'mission:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).missionResult(ctx.params.missionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/approvals`, operation: 'missions.approvals',
      summary: 'Aprobaciones de la mision', permission: 'approval:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getMission(ctx.params.missionId).approvals),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/run`, operation: 'missions.run',
      summary: 'Ejecuta la mision M-26 con TaskExecutor conectado al runtime de agentes', permission: 'mission:create',
      projectScoped: true, risk: 'HIGH', defaultStatus: 202,
      handler: (ctx) => {
        if (!ctx.principal!.permissions.includes('agent:execute')) throw new ApiError('FORBIDDEN', 'Requiere permiso agent:execute', 403);
        enforceSecurityPolicy(ctx, 'missions:run');
        return ok(project(ctx).startAutonomousMissionRun(ctx.params.missionId, ctx.principal!.subject), undefined, 202);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/cancel`, operation: 'missions.cancel',
      summary: 'Solicita cancelacion de mision', permission: 'mission:cancel', projectScoped: true,
      risk: 'HIGH', validateBody: validateReason,
      handler: (ctx) => ok(project(ctx).cancelMission(ctx.params.missionId, String((ctx.body as Record<string, unknown>).reason))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/missions/:missionId/approvals/:approvalId/resolve`, operation: 'missions.approval.resolve',
      summary: 'Resuelve una aprobacion de mision', permission: 'approval:resolve', projectScoped: true,
      risk: 'HIGH', validateBody: validateApproval,
      handler: (ctx) => ok(project(ctx).resolveMissionApproval({
        missionId: ctx.params.missionId,
        approvalId: ctx.params.approvalId,
        approved: Boolean((ctx.body as Record<string, unknown>).approved),
        approver: ctx.principal!.subject,
        reason: String((ctx.body as Record<string, unknown>).reason),
      })),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions`, operation: 'executions.list',
      summary: 'Lista ejecuciones QA (M-30/M-27/M-03)', permission: 'execution:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listExecutions({
        status: queryString(ctx, 'status'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/executions`, operation: 'executions.start',
      summary: 'Inicia una ejecucion autorizada mediante M-30', permission: 'execution:create',
      projectScoped: true, risk: 'HIGH', defaultStatus: 201, validateBody: validateExecutionCreate,
      handler: async (ctx) => { enforceSecurityPolicy(ctx, 'executions:run'); return ok(await project(ctx).startExecution(ctx.principal!.subject, ctx.body as Record<string, unknown>), undefined, 201); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId`, operation: 'executions.get',
      summary: 'Detalle de ejecucion', permission: 'execution:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getExecution(ctx.params.executionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/cases`, operation: 'executions.cases',
      summary: 'Casos de la ejecucion', permission: 'execution:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).executionCases(ctx.params.executionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/evidence`, operation: 'executions.evidence',
      summary: 'Evidencias de la ejecucion', permission: 'evidence:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).executionEvidence(ctx.params.executionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/evidence/:artifactId/content`, operation: 'executions.evidence.content',
      summary: 'Contenido acotado de una evidencia autorizada', permission: 'evidence:read', projectScoped: true,
      handler: (ctx) => { enforceSecurityPolicy(ctx, 'evidence:read'); return ok(project(ctx).executionEvidenceContent(ctx.params.executionId, ctx.params.artifactId)); },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/reports`, operation: 'executions.reports',
      summary: 'Reportes y quality gate de la ejecucion', permission: 'execution:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).executionReports(ctx.params.executionId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/cancel`, operation: 'executions.cancel',
      summary: 'Solicita cancelacion de ejecucion', permission: 'execution:cancel', projectScoped: true,
      risk: 'HIGH', validateBody: validateReason,
      handler: (ctx) => ok(project(ctx).cancelExecution(ctx.params.executionId, ctx.principal!.subject, String((ctx.body as Record<string, unknown>).reason))),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/executions/:executionId/retry`, operation: 'executions.retry',
      summary: 'Reintenta una ejecucion segun la politica M-30 (puede no crear una nueva)', permission: 'execution:create',
      projectScoped: true, risk: 'HIGH',
      handler: async (ctx) => { enforceSecurityPolicy(ctx, 'executions:retry'); return ok(await project(ctx).retryExecution(ctx.params.executionId, ctx.principal!.subject)); },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/automations`, operation: 'automations.list',
      summary: 'Lista automatizaciones M-20/M-28', permission: 'automation:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listAutomations({
        state: queryString(ctx, 'state'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/generate`, operation: 'automations.generate',
      summary: 'Solicita generacion M-28', permission: 'automation:generate', projectScoped: true,
      risk: 'MEDIUM', defaultStatus: 201, validateBody: validateAutomationGenerate,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).generateAutomation(String(body.design_id), {
          ...(body.web_server ? { web_server: body.web_server as { command: string; url: string; timeout_ms?: number } } : {}),
          ...(body.target_url ? { target_url: String(body.target_url) } : {}),
        }), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId`, operation: 'automations.get',
      summary: 'Detalle de automatizacion', permission: 'automation:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getAutomation(ctx.params.automationId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId/versions`, operation: 'automations.versions',
      summary: 'Versiones de automatizacion', permission: 'automation:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).automationVersions(ctx.params.automationId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId/validations`, operation: 'automations.validations',
      summary: 'Validaciones de automatizacion', permission: 'automation:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).automationValidations(ctx.params.automationId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId/validate`, operation: 'automations.validate',
      summary: 'Solicita validacion M-28', permission: 'automation:validate', projectScoped: true,
      risk: 'MEDIUM', validateBody: validateVersionOnly,
      handler: async (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        return ok(await project(ctx).validateAutomation(ctx.params.automationId, body.version as number | undefined));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId/execute`, operation: 'automations.execute',
      summary: 'Solicita ejecucion M-28 con aprobacion si aplica', permission: 'automation:execute',
      projectScoped: true, risk: 'HIGH', validateBody: validateVersionOnly,
      handler: async (ctx) => {
        enforceSecurityPolicy(ctx, 'automations:execute');
        const body = ctx.body as Record<string, unknown>;
        return ok(await project(ctx).executeAutomation(
          ctx.params.automationId,
          body.version as number | undefined,
          body.out_dir as string | undefined,
        ));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/maintenance`, operation: 'automations.maintenance',
      summary: 'Propone mantenimiento M-28', permission: 'automation:maintenance', projectScoped: true,
      risk: 'MEDIUM',
      handler: (ctx) => ok(project(ctx).maintenanceAutomation()),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/automations/:automationId/ready`, operation: 'automations.ready',
      summary: 'Transicion a READY con aprobador humano autorizado', permission: 'automation:approve',
      projectScoped: true, risk: 'HIGH', validateBody: validateVersionOnly,
      handler: (ctx) => {
        enforceSecurityPolicy(ctx, 'automations:ready');
        const body = ctx.body as Record<string, unknown>;
        return ok(project(ctx).approveAutomationReady(
          ctx.params.automationId,
          body.version as number | undefined,
          ctx.principal!.subject,
        ));
      },
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/metrics`, operation: 'metrics.project',
      summary: 'Metricas de proyecto (M-23/M-29)', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).metricsProject()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/insights`, operation: 'insights.get',
      summary: 'Insights de calidad M-42.4: rollups por suite/aplicacion/entorno sobre ejecuciones reales M-30', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).insights()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/metrics/agents/:agentId`, operation: 'metrics.agent',
      summary: 'Metricas por agente (M-29)', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).metricsAgent(ctx.params.agentId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/metrics/automations/:automationId`, operation: 'metrics.automation',
      summary: 'Metricas por automatizacion (M-29)', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).metricsAutomation(ctx.params.automationId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/metrics/suites/:suiteId`, operation: 'metrics.suite',
      summary: 'Metricas por suite (M-23 sobre historial filtrado)', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).metricsSuite(ctx.params.suiteId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/metrics/trends`, operation: 'metrics.trends',
      summary: 'Tendencias M-29', permission: 'metrics:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).trends({
        since: queryString(ctx, 'since'), until: queryString(ctx, 'until'),
        granularity: queryString(ctx, 'granularity') === 'week' ? 'week' : 'day',
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/alerts`, operation: 'metrics.alerts',
      summary: 'Alertas y recomendaciones M-29', permission: 'metrics:read', projectScoped: true,
      handler: async (ctx) => ok(await project(ctx).alerts()),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/events`, operation: 'events.list',
      summary: 'Eventos M-29 paginados', permission: 'event:read', projectScoped: true,
      handler: (ctx) => {
        const result = project(ctx).events({
          event_type: queryString(ctx, 'event_type'), severity: queryString(ctx, 'severity'),
          mission_id: queryString(ctx, 'mission_id'), execution_id: queryString(ctx, 'execution_id'),
          since: queryString(ctx, 'since'), until: queryString(ctx, 'until'),
          limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
        }) as { items: unknown[]; total: number; limit: number; offset: number; has_more: boolean };
        return ok(result.items, {
          pagination: { limit: result.limit, offset: result.offset, total: result.total, has_more: result.has_more },
        });
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/events/stream`, operation: 'events.stream',
      summary: 'Stream SSE de eventos M-29 (sin duplicar el event system)', permission: 'event:read',
      projectScoped: true,
      stream: (ctx, req, res) => streamEvents(ctx, req, res),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/traceability`, operation: 'traceability.nodes',
      summary: 'Nodos de trazabilidad M-21 (filtrable por type)', permission: 'trace:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).traceNodes(queryString(ctx, 'type'))),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/traceability/requirements/:requirementId/tests`, operation: 'traceability.requirement.tests',
      summary: 'Tests vinculados a un requisito', permission: 'trace:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).testsForRequirement(ctx.params.requirementId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/traceability/incidents/:incidentId/requirements`, operation: 'traceability.incident.requirements',
      summary: 'Requisitos vinculados a una incidencia', permission: 'trace:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).requirementsForIncident(ctx.params.incidentId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/traceability/:nodeId`, operation: 'traceability.chain',
      summary: 'Cadena forward/backward de un nodo (aislada por proyecto)', permission: 'trace:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).traceChain(ctx.params.nodeId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/evidences`, operation: 'evidences.list',
      summary: 'Evidencias M-21/M-30 paginadas', permission: 'evidence:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).evidences({ limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset') })),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/integrations`, operation: 'integrations.list',
      summary: 'Integraciones M-25 (sin credenciales)', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).listIntegrations()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/integrations/:adapterId`, operation: 'integrations.get',
      summary: 'Estado de una integracion M-25', permission: 'integration:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getIntegration(ctx.params.adapterId)),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines`, operation: 'pipelines.list',
      summary: 'Ejecuciones M-30', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listPipelines({
        status: queryString(ctx, 'status'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/policies`, operation: 'pipelines.policies',
      summary: 'Politicas M-30 configuradas', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).pipelinePolicies()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/providers`, operation: 'pipelines.providers',
      summary: 'Proveedores M-30 y readiness honesta', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).pipelineProviders()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/events`, operation: 'pipelines.events',
      summary: 'Eventos M-30 paginados', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).pipelineEvents({ limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset') })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/approvals`, operation: 'pipelines.approvals',
      summary: 'Aprobaciones M-30', permission: 'approval:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listApprovals({
        status: queryString(ctx, 'status'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/:executionId`, operation: 'pipelines.get',
      summary: 'Detalle de pipeline M-30', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getPipeline(ctx.params.executionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/:executionId/result`, operation: 'pipelines.result',
      summary: 'Resultado M-30 con quality gate', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).getPipelineResult(ctx.params.executionId)),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/:executionId/artifacts`, operation: 'pipelines.artifacts',
      summary: 'Artefactos M-30 verificables', permission: 'pipeline:read', projectScoped: true,
      handler: (ctx) => ok(project(ctx).pipelineArtifacts(ctx.params.executionId)),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/projects/:projectId/pipelines/approvals/:approvalId/resolve`, operation: 'pipelines.approval.resolve',
      summary: 'Resuelve una aprobacion M-30', permission: 'approval:resolve', projectScoped: true,
      risk: 'HIGH', validateBody: validateApproval,
      handler: (ctx) => ok(project(ctx).resolvePipelineApproval({
        approvalId: ctx.params.approvalId,
        approved: Boolean((ctx.body as Record<string, unknown>).approved),
        approver: ctx.principal!.subject,
        reason: String((ctx.body as Record<string, unknown>).reason),
      })),
    }),

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/approvals`, operation: 'approvals.list',
      summary: 'Aprobaciones M-26/M-30 unificadas (solo lectura)', permission: 'approval:read', projectScoped: true,
      handler: (ctx) => page(project(ctx).listApprovals({
        status: queryString(ctx, 'status'), limit: queryInt(ctx, 'limit'), offset: queryInt(ctx, 'offset'),
      })),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/projects/:projectId/audit`, operation: 'audit.list',
      summary: 'Auditoria del proyecto (sin secretos)', permission: 'audit:read', projectScoped: true,
      handler: (ctx) => {
        const result = ctx.audit.list({
          project_id: ctx.params.projectId,
          subject: queryString(ctx, 'subject'),
          decision: queryString(ctx, 'decision') === 'DENY' ? 'DENY' : queryString(ctx, 'decision') === 'ALLOW' ? 'ALLOW' : undefined,
          limit: queryInt(ctx, 'limit'),
          offset: queryInt(ctx, 'offset'),
        });
        return ok(result.items, {
          pagination: { limit: result.limit, offset: result.offset, total: result.total, has_more: result.has_more },
        });
      },
    }),

    // -----------------------------------------------------------------------
    // M-34 Administracion, identidad, RBAC, politicas y aprobaciones
    // -----------------------------------------------------------------------

    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/users`, operation: 'admin.users.list',
      summary: 'Usuarios visibles para el principal', permission: 'users:read',
      handler: (ctx) => {
        const users = requireSecurity(ctx).listUsers();
        const scope = ctx.principal!.projects;
        return ok(scope === '*' ? users : users.filter((u) => u.project_scopes !== '*' && u.project_scopes.some((p) => scope.includes(p))));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/users`, operation: 'admin.users.create',
      summary: 'Crea un usuario con password hasheado', permission: 'users:manage', risk: 'HIGH',
      defaultStatus: 201, validateBody: validateUserCreate,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        return ok(requireSecurity(ctx).createUser({
          username: String(body.username),
          display_name: String(body.display_name),
          password: String(body.password),
          roles: (body.roles as ApiRole[]) ?? ['viewer'],
          project_scopes: body.project_scopes as string[] | '*',
          ...(body.email ? { email: String(body.email) } : {}),
        }, ctx.principal!), undefined, 201);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/users/:userId`, operation: 'admin.users.get',
      summary: 'Detalle publico de usuario (sin hash de password)', permission: 'users:read',
      handler: (ctx) => {
        const user = requireSecurity(ctx).getUser(ctx.params.userId);
        const scope = ctx.principal!.projects;
        if (scope !== '*' && (user.project_scopes === '*' || !user.project_scopes.some((p) => scope.includes(p)))) {
          throw new ApiError('NOT_FOUND', `Usuario no encontrado: ${ctx.params.userId}`, 404);
        }
        return ok(user);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/users/:userId/roles`, operation: 'admin.users.roles',
      summary: 'Asigna o revoca roles', permission: 'roles:manage', risk: 'HIGH', validateBody: validateUserRoles,
      handler: (ctx) => {
        assertUserVisible(ctx, ctx.params.userId);
        const body = ctx.body as Record<string, unknown>;
        return ok(requireSecurity(ctx).updateUserRoles(ctx.params.userId, {
          ...(body.add ? { add: body.add as ApiRole[] } : {}),
          ...(body.remove ? { remove: body.remove as ApiRole[] } : {}),
        }, ctx.principal!));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/users/:userId/status`, operation: 'admin.users.status',
      summary: 'Activa, desactiva o bloquea usuario', permission: 'users:manage', risk: 'HIGH', validateBody: validateUserStatus,
      handler: (ctx) => {
        assertUserVisible(ctx, ctx.params.userId);
        const body = ctx.body as Record<string, unknown>;
        return ok(requireSecurity(ctx).updateUserStatus(
          ctx.params.userId,
          body.status as 'ACTIVE' | 'INACTIVE' | 'BLOCKED',
          ctx.principal!,
          String(body.reason),
        ));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/users/:userId/password`, operation: 'admin.users.password',
      summary: 'Resetea password y revoca sesiones del usuario', permission: 'users:manage', risk: 'HIGH', validateBody: validatePassword,
      handler: (ctx) => {
        assertUserVisible(ctx, ctx.params.userId);
        requireSecurity(ctx).resetPassword(ctx.params.userId, String((ctx.body as Record<string, unknown>).password), ctx.principal!);
        return ok({ user_id: ctx.params.userId, password_reset: true, sessions_revoked: true });
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/roles`, operation: 'admin.roles.list',
      summary: 'Roles y permisos efectivos', permission: 'roles:read',
      handler: (ctx) => ok(requireSecurity(ctx).listRoles()),
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/permissions`, operation: 'admin.permissions.list',
      summary: 'Catalogo de permisos conocidos', permission: 'roles:read',
      handler: () => ok([...API_PERMISSIONS]),
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/roles/:role/permissions`, operation: 'admin.roles.permissions',
      summary: 'Actualiza permisos de un rol con validacion anti-escalamiento', permission: 'roles:manage',
      risk: 'HIGH', validateBody: validateRolePermissions,
      handler: (ctx) => {
        if (ctx.principal!.projects !== '*') {
          throw new ApiError('FORBIDDEN', 'Solo un principal global puede modificar roles globales', 403);
        }
        const role = ctx.params.role as ApiRole;
        return ok(requireSecurity(ctx).updateRolePermissions(
          role,
          (ctx.body as Record<string, unknown>).permissions as ApiPermission[],
          ctx.principal!,
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/api-keys`, operation: 'admin.api_keys.list',
      summary: 'API keys sin secretos', permission: 'apikeys:read',
      handler: (ctx) => {
        const keys = requireSecurity(ctx).listApiKeys(queryString(ctx, 'user_id'));
        const scope = ctx.principal!.projects;
        return ok(scope === '*' ? keys : keys.filter((k) => k.projects !== '*' && k.projects.some((p) => scope.includes(p))));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/api-keys`, operation: 'admin.api_keys.create',
      summary: 'Crea API key; el secreto se devuelve una sola vez', permission: 'apikeys:manage',
      risk: 'HIGH', defaultStatus: 201, validateBody: validateApiKeyCreate,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        assertUserVisible(ctx, String(body.user_id));
        return ok(requireSecurity(ctx).createApiKey({
          user_id: String(body.user_id),
          name: String(body.name),
          ...(body.roles ? { roles: body.roles as ApiRole[] } : {}),
          ...(body.projects ? { projects: body.projects as string[] | '*' } : {}),
          ...(body.expires_at ? { expires_at: String(body.expires_at) } : {}),
        }, ctx.principal!), undefined, 201);
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/api-keys/:keyId/revoke`, operation: 'admin.api_keys.revoke',
      summary: 'Revoca una API key', permission: 'apikeys:manage', risk: 'HIGH', validateBody: validateRevoke,
      handler: (ctx) => {
        const security = requireSecurity(ctx);
        const key = security.listApiKeys().find((k) => k.key_id === ctx.params.keyId);
        if (!key) throw new ApiError('NOT_FOUND', `API key no encontrada: ${ctx.params.keyId}`, 404);
        const scope = ctx.principal!.projects;
        if (scope !== '*' && key.projects !== '*' && !key.projects.some((p) => scope.includes(p))) {
          throw new ApiError('NOT_FOUND', `API key no encontrada: ${ctx.params.keyId}`, 404);
        }
        return ok(security.revokeApiKey(
          ctx.params.keyId,
          ctx.principal!,
          String((ctx.body as Record<string, unknown>).reason),
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/sessions`, operation: 'admin.sessions.list',
      summary: 'Sesiones activas/revocadas', permission: 'sessions:read',
      handler: (ctx) => {
        const security = requireSecurity(ctx);
        const sessions = security.listSessions({ actor: ctx.principal!, user_id: queryString(ctx, 'user_id'), status: queryString(ctx, 'status') });
        const scope = ctx.principal!.projects;
        if (scope === '*') return ok(sessions);
        const visibleUsers = new Set(security.listUsers()
          .filter((u) => u.project_scopes !== '*' && u.project_scopes.some((p) => scope.includes(p)))
          .map((u) => u.user_id));
        return ok(sessions.filter((s) => visibleUsers.has(s.user_id)));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/sessions/:sessionId/revoke`, operation: 'admin.sessions.revoke',
      summary: 'Revoca una sesion', permission: 'sessions:revoke', risk: 'HIGH', validateBody: validateRevoke,
      handler: (ctx) => {
        const security = requireSecurity(ctx);
        const session = security.listSessions({ actor: ctx.principal!, user_id: queryString(ctx, 'user_id') })
          .find((s) => s.session_id === ctx.params.sessionId);
        if (!session) throw new ApiError('NOT_FOUND', `Sesion no encontrada: ${ctx.params.sessionId}`, 404);
        const scope = ctx.principal!.projects;
        if (scope !== '*') {
          const visibleUsers = new Set(security.listUsers()
            .filter((u) => u.project_scopes !== '*' && u.project_scopes.some((p) => scope.includes(p)))
            .map((u) => u.user_id));
          if (!visibleUsers.has(session.user_id)) throw new ApiError('NOT_FOUND', `Sesion no encontrada: ${ctx.params.sessionId}`, 404);
        }
        return ok(security.revokeSession(
          ctx.params.sessionId,
          ctx.principal!,
          String((ctx.body as Record<string, unknown>).reason),
        ));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/policies`, operation: 'admin.policies.list',
      summary: 'Politicas globales y del proyecto', permission: 'policies:read',
      handler: (ctx) => {
        const policies = requireSecurity(ctx).listPolicies(queryString(ctx, 'project_id'));
        const scope = ctx.principal!.projects;
        return ok(scope === '*' ? policies : policies.filter((p) => p.scope === 'GLOBAL' || (p.project_id ? scope.includes(p.project_id) : false)));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/policies`, operation: 'admin.policies.upsert',
      summary: 'Crea/actualiza politica; puede devolver 202 si requiere aprobacion', permission: 'policies:manage',
      risk: 'HIGH', validateBody: validatePolicyUpsert,
      handler: (ctx) => {
        const body = ctx.body as Record<string, unknown>;
        if (body.scope === 'GLOBAL' && ctx.principal!.projects !== '*') {
          throw new ApiError('FORBIDDEN', 'Solo un principal global puede modificar politicas GLOBAL', 403);
        }
        if (body.scope === 'PROJECT' && body.project_id) requireProjectAccess(ctx, String(body.project_id));
        const result = requireSecurity(ctx).upsertPolicy({
          ...(body.policy_id ? { policy_id: String(body.policy_id) } : {}),
          name: String(body.name),
          scope: body.scope as 'GLOBAL' | 'PROJECT',
          ...(body.project_id ? { project_id: String(body.project_id) } : {}),
          ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
          rules: body.rules as Record<string, never>,
          reason: String(body.reason),
        }, ctx.principal!, body.approval_id as string | undefined);
        return ok(result, undefined, result.approval_required ? 202 : 200);
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/approvals`, operation: 'admin.approvals.list',
      summary: 'Aprobaciones administrativas M-34', permission: 'security:read',
      handler: (ctx) => {
        const items = requireSecurity(ctx).listAdminApprovals({
          project_id: queryString(ctx, 'project_id'),
          status: queryString(ctx, 'status'),
        });
        const scope = ctx.principal!.projects;
        return ok(scope === '*' ? items : items.filter((a) => a.project_id !== 'GLOBAL' && scope.includes(a.project_id)));
      },
    }),
    route({
      method: 'POST', pattern: `/api/${API_VERSION}/admin/approvals/:approvalId/resolve`, operation: 'admin.approvals.resolve',
      summary: 'Resuelve una aprobacion administrativa', permission: 'approvals:admin', risk: 'HIGH', validateBody: validateApproval,
      handler: (ctx) => {
        const security = requireSecurity(ctx);
        const approval = security.listAdminApprovals().find((a) => a.approval_id === ctx.params.approvalId);
        if (!approval) throw new ApiError('NOT_FOUND', `Aprobacion no encontrada: ${ctx.params.approvalId}`, 404);
        const scope = ctx.principal!.projects;
        if (scope !== '*' && (approval.project_id === 'GLOBAL' || !scope.includes(approval.project_id))) {
          throw new ApiError('FORBIDDEN', 'Sin acceso al proyecto/alcance de la aprobacion', 403);
        }
        const body = ctx.body as Record<string, unknown>;
        return ok(security.resolveAdminApproval(ctx.params.approvalId, {
          approved: Boolean(body.approved),
          reason: String(body.reason),
          actor: ctx.principal!,
        }));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/security`, operation: 'admin.security.summary',
      summary: 'Resumen de identidad, roles, politicas, sesiones y eventos', permission: 'security:read',
      handler: (ctx) => {
        const requested = queryString(ctx, 'project_id');
        const projectId = requested ?? (ctx.principal!.projects === '*' ? ctx.services.projectIds()[0] : ctx.principal!.projects[0]);
        if (!projectId) throw new ApiError('VALIDATION_ERROR', 'project_id es obligatorio', 400);
        requireProjectAccess(ctx, projectId);
        return ok(requireSecurity(ctx).securitySummary(projectId));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/security/events`, operation: 'admin.security.events',
      summary: 'Eventos de seguridad persistentes', permission: 'security:read',
      handler: (ctx) => {
        const projectFilter = queryString(ctx, 'project_id');
        if (projectFilter) requireProjectAccess(ctx, projectFilter);
        return ok(requireSecurity(ctx).listEvents({
          project_id: projectFilter,
          actor: queryString(ctx, 'actor'),
          result: queryString(ctx, 'result'),
          action: queryString(ctx, 'action'),
          limit: queryInt(ctx, 'limit'),
          offset: queryInt(ctx, 'offset'),
        }));
      },
    }),
    route({
      method: 'GET', pattern: `/api/${API_VERSION}/admin/security/agents`, operation: 'admin.security.agents',
      summary: 'Matriz de permisos efectivos por agente y politica', permission: 'security:read',
      handler: (ctx) => {
        const requested = queryString(ctx, 'project_id');
        const projectId = requested ?? (ctx.principal!.projects === '*' ? ctx.services.projectIds()[0] : ctx.principal!.projects[0]);
        if (!projectId) throw new ApiError('VALIDATION_ERROR', 'project_id es obligatorio', 400);
        requireProjectAccess(ctx, projectId);
        const agents = ctx.services.project(projectId).listAgents();
        return ok(requireSecurity(ctx).agentSecurityMatrix(agents, projectId));
      },
    }),
  ];
  return routes;
}

// ---------------------------------------------------------------------------
// SSE sobre el EventStore de M-29
// ---------------------------------------------------------------------------

async function streamEvents(ctx: RouteContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const projectServices = project(ctx);
  const pollMs = Math.max(100, ctx.config.sse_poll_ms ?? 500);
  const heartbeatMs = Math.max(1000, ctx.config.sse_heartbeat_ms ?? 15000);
  const since = ctx.query.get('since') ?? new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let lastTimestamp = since;
  const seen = new Set<string>();
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(`retry: 1000\n: connected ${new Date().toISOString()} project=${projectServices.projectId}\n\n`);

  const poll = (): void => {
    if (res.writableEnded) return;
    let hasMore = true;
    let guard = 0;
    while (hasMore && guard < 10) {
      guard += 1;
      const result = projectServices.observability.events.query({
        project_id: projectServices.projectId,
        since: lastTimestamp,
        limit: 500,
      });
      const ordered = result.items.slice().sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.event_id.localeCompare(b.event_id));
      for (const event of ordered) {
        if (seen.has(event.event_id)) continue;
        seen.add(event.event_id);
        lastTimestamp = event.timestamp;
        res.write(`id: ${event.event_id}\nevent: qa-event\ndata: ${JSON.stringify(event)}\n\n`);
      }
      hasMore = result.has_more;
    }
  };
  poll();
  const timer = setInterval(poll, pollMs);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
  }, heartbeatMs);
  await new Promise<void>((resolvePromise) => {
    req.on('close', () => {
      clearInterval(timer);
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
      resolvePromise();
    });
  });
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

export class QaApiServer {
  readonly config: ApiServerConfig;
  readonly services: QaApiServices;
  readonly audit: AuditLog;
  private readonly routes: ApiRoute[];
  private readonly limiter: RateLimiter;
  private readonly security?: SecurityService;
  private readonly identity?: IdentityService;
  /** M-47: servicio de multi-tenancy para derivar el contexto de organizacion/equipo. */
  private readonly tenantService?: TenantService;
  /** M-48: registro unificado de integraciones (extiende M-25/M-38). */
  private readonly integrationRegistry?: IntegrationRegistry;
  /** M-50: servicio de entitlements y limites comerciales. */
  private readonly commercialService?: CommercialService;
  /** M-50: proveedor de facturacion sandbox local. */
  private readonly sandboxBillingProvider?: SandboxBillingProvider;
  private server?: Server;

  constructor(options: QaApiServerOptions) {
    this.config = options.config;
    this.services = options.services ?? new QaApiServices({
      repoRoot: options.config.repo_root,
      rootDir: options.config.root_dir,
      projects: options.config.projects,
      ...(options.pipeline ? { pipeline: options.pipeline } : {}),
    });
    this.audit = new AuditLog(`${options.config.root_dir.replace(/[\\/]+$/, '')}/audit`);
    this.limiter = new RateLimiter(options.config.rate_limit.window_ms, options.config.rate_limit.max_requests);
    this.routes = buildRoutes();
    this.security = options.security;
    this.identity = options.identity ?? (this.security && options.identityConfig ? new IdentityService(this.security, options.identityConfig, { ...(options.oidcFetch ? { fetchFn: options.oidcFetch } : {}) }) : undefined);
    this.tenantService = options.tenantService;
    this.integrationRegistry = options.integrationRegistry;
    this.commercialService = options.commercialService;
    this.sandboxBillingProvider = options.sandboxBillingProvider;
    if (this.security) {
      this.security.setEventSink((event) => {
        if (!event.project_id || !this.services.projectConfig(event.project_id)) return;
        this.services.project(event.project_id).observability.emit({
          project_id: event.project_id,
          event_type: `SECURITY_${event.action.replace(/\./g, '_').toUpperCase()}`,
          source: 'm34-security',
          severity: event.result === 'DENIED' ? 'HIGH' : 'INFO',
          status: event.result,
          metadata: {
            actor: event.actor,
            resource: event.resource,
            reason: event.reason,
            ...(event.correlation ?? {}),
          },
        });
      });
    }
  }

  async start(): Promise<QaApiServerAddress> {
    assertTransportConfig(this.config);
    if (this.server) throw new Error('La API ya esta iniciada');
    const tls = this.config.tls;
    this.server = tls
      ? createHttpsServer({
        key: readFileSync(resolvePath(this.config.repo_root, tls.key_path)),
        cert: readFileSync(resolvePath(this.config.repo_root, tls.cert_path)),
        ...(tls.ca_path ? { ca: readFileSync(resolvePath(this.config.repo_root, tls.ca_path)) } : {}),
      }, (req, res) => { void this.handle(req, res); })
      : createServer((req, res) => { void this.handle(req, res); });
    await new Promise<void>((resolvePromise, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.config.port, this.config.host, () => resolvePromise());
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') throw new Error('Direccion de API invalida');
    return { host: this.config.host, port: address.port, base_url: `${this.config.tls ? 'https' : 'http'}://${this.config.host}:${address.port}` };
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    server.closeAllConnections?.();
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
  }

  private match(method: string, path: string): { route?: ApiRoute; params: Record<string, string>; pathMatched: boolean } {
    let pathMatched = false;
    for (const route of this.routes) {
      const match = route.regex.exec(path);
      if (!match) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((key, index) => { params[key] = decodeURIComponent(match[index + 1]); });
      return { route, params, pathMatched };
    }
    return { params: {}, pathMatched };
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const requestId = randomUUID();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const reasonHeader = typeof req.headers['x-qa-reason'] === 'string' ? req.headers['x-qa-reason'] : null;

    res.setHeader('x-request-id', requestId);
    // M-45.7.5: headers centralizados (HSTS solo sobre conexion TLS efectiva).
    for (const [name, value] of Object.entries(securityHeaders(Boolean((req.socket as { encrypted?: boolean }).encrypted)))) {
      res.setHeader(name, value);
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const allowedOrigin = origin && (this.config.cors_allowed_origins ?? []).includes(origin)
      ? origin
      : undefined;
    if (allowedOrigin) {
      res.setHeader('access-control-allow-origin', allowedOrigin);
      res.setHeader('vary', 'Origin');
      res.setHeader('access-control-expose-headers', 'x-request-id, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, retry-after');
    }
    if (method === 'OPTIONS') {
      if (!allowedOrigin) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ api_version: API_VERSION, request_id: requestId, error: { code: 'FORBIDDEN', message: 'Origen CORS no permitido', retryable: false } }));
        return;
      }
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type, x-qa-reason',
        'access-control-max-age': '600',
      });
      res.end();
      return;
    }

    let route: ApiRoute | undefined;
    let principal: ApiPrincipal | null = null;
    /** M-47: contexto de tenant derivado en servidor (nunca del cliente). */
    let tenantContext: TenantContext | undefined;
    let projectId: string | null = null;
    let status = 500;
    let errorCode: string | undefined;
    let decision: 'ALLOW' | 'DENY' = 'DENY';
    let body: unknown = {};
    let operation = 'UNKNOWN_ROUTE';
    let risk: Risk = 'LOW';

    try {
      const rate = this.limiter.check(req.socket.remoteAddress ?? 'unknown');
      res.setHeader('x-ratelimit-limit', String(this.config.rate_limit.max_requests));
      res.setHeader('x-ratelimit-remaining', String(rate.remaining));
      res.setHeader('x-ratelimit-reset', rate.reset_at);
      if (!rate.allowed) {
        res.setHeader('retry-after', String(Math.ceil(rate.retry_after_ms / 1000)));
        throw new ApiError('RATE_LIMITED', 'Limite de solicitudes excedido', 429, { details: { retry_after_ms: rate.retry_after_ms }, retryable: true });
      }

      const matched = this.match(method, path);
      route = matched.route;
      if (!route) {
        throw new ApiError(
          matched.pathMatched ? 'VALIDATION_ERROR' : 'NOT_FOUND',
          matched.pathMatched ? `Metodo ${method} no permitido en ${path}` : `Ruta no encontrada: ${path}`,
          matched.pathMatched ? 405 : 404,
        );
      }
      operation = route.operation;
      risk = route.risk ?? 'LOW';
      if (route.projectScoped) projectId = matched.params.projectId;

      if (route.auth !== false) {
        if (this.security) {
          const attempt = this.security.authenticate(req.headers.authorization);
          if (!attempt.principal) {
            res.setHeader('www-authenticate', 'Bearer');
            const message = attempt.error === 'MISSING'
              ? 'Falta Authorization: Bearer <api-key|session>'
              : attempt.error === 'EXPIRED'
                ? 'Sesion expirada'
                : attempt.error === 'BLOCKED'
                  ? 'Usuario bloqueado o inactivo'
                  : 'Credencial invalida';
            throw new ApiError(attempt.error === 'BLOCKED' ? 'FORBIDDEN' : 'UNAUTHENTICATED', message, attempt.error === 'BLOCKED' ? 403 : 401);
          }
          principal = attempt.principal;
        } else {
          const auth = authenticateBearer(req.headers.authorization, this.config.auth.keys);
          if (!auth.principal) {
            res.setHeader('www-authenticate', 'Bearer');
            throw new ApiError(
              'UNAUTHENTICATED',
              auth.error === 'MISSING' ? 'Falta Authorization: Bearer <api-key>' : 'API key invalida',
              401,
            );
          }
          principal = auth.principal;
        }
        if (route.permission && !principalCan(principal, route.permission as ApiPermission)) {
          throw new ApiError('FORBIDDEN', `Permiso insuficiente: ${route.permission}`, 403);
        }
        if (route.projectScoped && projectId) {
          if (!this.services.projectConfig(projectId)) {
            throw new ApiError('NOT_FOUND', `Proyecto no encontrado: ${projectId}`, 404);
          }
          if (!principalCanAccessProject(principal, projectId, this.services.projectIds())) {
            throw new ApiError('FORBIDDEN', `Sin acceso al proyecto ${projectId}`, 403);
          }
        }
      }

      // M-47/M-58: deriva el contexto de organizacion/equipo en servidor desde
      // la identidad autenticada. Para rutas de proyecto, el tenant se deriva de
      // la organizacion dueña del proyecto si existe (nunca de IDs del cliente).
      if (this.tenantService && principal?.user_id) {
        const scopedConfig = route.projectScoped && projectId ? this.services.projectConfig(projectId) : undefined;
        tenantContext = await this.tenantService.deriveTenantContext(
          principal.user_id,
          scopedConfig?.organization_id ? { organization_id: scopedConfig.organization_id } : {},
        );
      }
      if (route.projectScoped && projectId && this.tenantService) {
        const projectCfg = this.services.projectConfig(projectId);
        if (projectCfg?.organization_id) {
          if (!tenantContext?.membership || tenantContext.organization_id !== projectCfg.organization_id) {
            throw new ApiError('FORBIDDEN', `El proyecto ${projectId} no pertenece a una organizacion activa del usuario`, 403, {
              details: { project_id: projectId, organization_id: projectCfg.organization_id },
            });
          }
        }
      }

      if (method === 'POST') body = await this.readJsonBody(req);
      if (route.validateBody) body = route.validateBody(body);

      const context: RouteContext = {
        requestId, method, path, params: matched.params, query: url.searchParams, body,
        principal, services: this.services, config: this.config, audit: this.audit,
        security: this.security, identity: this.identity, tenantContext,
        tenantService: this.tenantService,
        integrationRegistry: this.integrationRegistry,
        commercialService: this.commercialService,
        sandboxBillingProvider: this.sandboxBillingProvider,
        client_ip: req.socket.remoteAddress,
        user_agent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      };
      if (route.stream) {
        status = 200;
        decision = 'ALLOW';
        await route.stream(context, req, res);
        return;
      }
      if (!route.handler) throw new ApiError('INTERNAL_ERROR', 'Ruta sin handler', 500);
      const payload = await route.handler(context);
      status = payload.status ?? route.defaultStatus ?? 200;
      decision = 'ALLOW';
      this.sendJson(res, status, {
        api_version: API_VERSION,
        request_id: requestId,
        data: payload.data,
        ...(payload.meta ? { meta: payload.meta } : {}),
      });
    } catch (error) {
      const apiError = error instanceof ApiError
        ? error
        : error instanceof OidcValidationError
          ? new ApiError(
            error.code === 'PROVIDER_DISABLED' ? 'DEPENDENCY_NOT_CONFIGURED' : error.code === 'EXPIRED' || error.code === 'NOT_YET_VALID' ? 'UNAUTHENTICATED' : 'FORBIDDEN',
            error.message,
            error.code === 'PROVIDER_DISABLED' ? 503 : 401,
          )
          : error instanceof OidcFlowError
            ? new ApiError(
              error.code === 'NETWORK' || error.code === 'TOKEN_HTTP' ? 'DEPENDENCY_NOT_CONFIGURED' : 'UNAUTHENTICATED',
              error.message,
              error.code === 'NETWORK' || error.code === 'TOKEN_HTTP' ? 503 : 401,
              { details: error.details, retryable: error.code === 'NETWORK' },
            )
            : error instanceof SecurityError
          ? new ApiError(
            error.code === 'APPROVAL_REQUIRED' ? 'CONFLICT' : error.code === 'NOT_AVAILABLE' ? 'DEPENDENCY_NOT_CONFIGURED' : error.code,
            error.message,
            error.status,
            { details: error.details, retryable: error.code === 'RATE_LIMITED' },
          )
          : error instanceof QualityError
            ? new ApiError(
              error.code === 'NOT_AVAILABLE' ? 'DEPENDENCY_NOT_CONFIGURED' : error.code,
              error.message,
              error.status,
              { details: error.details },
            )
            : error instanceof AssistantConversationError
              ? new ApiError(error.code, error.message, error.status, { details: error.details })
              : error instanceof TenantError
              ? new ApiError(
                error.code === 'ALREADY_MEMBER' ? 'CONFLICT'
                  : error.code === 'INVITATION_INVALID' || error.code === 'CANNOT_REVOKE_OWNER' ? 'FORBIDDEN'
                    : error.code,
                error.message,
                error.status,
                { details: error.details },
              )
              : error instanceof IntegrationContractError
                ? new ApiError(
                  error.code === 'BLOCKED' ? 'CONFLICT' : error.code === 'PROVIDER_UNAVAILABLE' ? 'DEPENDENCY_NOT_CONFIGURED' : error.code,
                  error.message,
                  error.status,
                  { details: error.details },
                )
                : error instanceof EnterpriseIntegrationError
              ? new ApiError(
                error.code === 'BLOCKED' ? 'CONFLICT' : error.code,
                error.message,
                error.status,
                { details: error.details },
              )
              : error instanceof AgentRuntimeError
                ? new ApiError(
                  error.code === 'NOT_AVAILABLE' ? 'DEPENDENCY_NOT_CONFIGURED' : error.code,
                  error.message,
                  error.status,
                  { details: error.details },
                )
                : error instanceof CatalogError
                  ? new ApiError(error.code, error.message, error.status, { details: error.details })
                  : error instanceof TestManagementError
                    ? new ApiError(error.code, error.message, error.status, { details: error.details })
                    : new ApiError('INTERNAL_ERROR', 'Error interno controlado', 500);
      status = apiError.status;
      errorCode = apiError.code;
      decision = 'DENY';
      if (!res.headersSent) {
        this.sendJson(res, status, {
          api_version: API_VERSION,
          request_id: requestId,
          error: {
            code: apiError.code,
            message: apiError.message,
            ...(apiError.details !== undefined ? { details: apiError.details } : {}),
            retryable: apiError.retryable,
          },
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      if (route?.auth !== false) {
        const bodyRecord = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
        const reason = reasonHeader ?? (typeof bodyRecord.reason === 'string' ? bodyRecord.reason : null);
        const record: ApiAuditRecord = {
          audit_id: `AUD-${requestId}`,
          timestamp: new Date().toISOString(),
          request_id: requestId,
          subject: principal?.subject ?? 'anonymous',
          key_id: principal?.key_id ?? 'none',
          roles: principal?.roles ?? [],
          method,
          path,
          project_id: projectId,
          operation,
          reason,
          scope: projectId ? `${method} ${path} project=${projectId}` : `${method} ${path}`,
          risk,
          decision,
          http_status: status,
          result: status < 400 ? 'SUCCESS' : 'ERROR',
          ...(errorCode ? { error_code: errorCode } : {}),
          ...(operation.endsWith('.resolve') && principal ? { approver: principal.subject } : {}),
          ...(typeof bodyRecord.approved === 'boolean' ? { approval_decision: bodyRecord.approved ? 'APPROVED' : 'REJECTED' } : {}),
          duration_ms: Date.now() - started,
        };
        try { this.audit.append(record); } catch (auditError) {
          console.error(`[M-31] No se pudo persistir auditoria: ${auditError instanceof Error ? auditError.message : String(auditError)}`);
        }
      }
    }
  }

  private async readJsonBody(req: IncomingMessage): Promise<unknown> {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (Number.isFinite(declared) && declared > this.config.max_body_bytes) {
      throw new ApiError('VALIDATION_ERROR', `Cuerpo mayor a ${this.config.max_body_bytes} bytes`, 413);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > this.config.max_body_bytes) {
        throw new ApiError('VALIDATION_ERROR', `Cuerpo mayor a ${this.config.max_body_bytes} bytes`, 413);
      }
      chunks.push(buffer);
    }
    if (total === 0) return {};
    const contentType = String(req.headers['content-type'] ?? '');
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new ApiError('VALIDATION_ERROR', 'Content-Type debe ser application/json', 415);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new ApiError('VALIDATION_ERROR', 'JSON invalido', 400);
    }
  }

  private sendJson(res: ServerResponse, status: number, payload: unknown): void {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
    });
    res.end(body);
  }
}

/** Config de ejemplo para CLI/tests (sin tokens en claro). */
export function routesMetadata(): OpenApiRoute[] {
  return buildRoutes().map(({ method, pattern, operation, summary, permission, projectScoped, risk }) => ({
    method, pattern, operation, summary, permission, projectScoped, risk,
  }));
}

