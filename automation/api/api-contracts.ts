/**
 * M-31 - Contratos de la API central de servicios QA.
 *
 * La API es una capa de acceso: valida, autoriza, normaliza y audita. No
 * reimplementa motores QA. Los contratos son versionados y los recursos nunca
 * exponen credenciales.
 */

export const API_VERSION = 'v1' as const;
export type ApiVersion = typeof API_VERSION;

export const API_ROLES = ['viewer', 'tester', 'lead', 'admin'] as const;
export type ApiRole = (typeof API_ROLES)[number];

export const API_PERMISSIONS = [
  'project:read',
  'mission:read',
  'mission:create',
  'mission:cancel',
  'execution:read',
  'execution:create',
  'execution:cancel',
  'automation:read',
  'automation:generate',
  'automation:validate',
  'automation:execute',
  'automation:maintenance',
  'automation:approve',
  'metrics:read',
  'trace:read',
  'evidence:read',
  'integration:read',
  'approval:read',
  'approval:resolve',
  'pipeline:read',
  'event:read',
  'audit:read',
  'agent:read',
  'skill:read',
  'mcp:read',
  'memory:read',
  'knowledge:read',
  'evals:read',
  'budget:read',
  'config:read',
  'users:read',
  'users:manage',
  'roles:read',
  'roles:manage',
  'apikeys:read',
  'apikeys:manage',
  'sessions:read',
  'sessions:revoke',
  'policies:read',
  'policies:manage',
  'security:read',
  'security:manage',
  'approvals:admin',
  'quality:read',
  'quality:manage',
  'alerts:manage',
  'agent-eval:read',
  'agent-eval:run',
  'agent-eval:manage',
  'agent-eval:approve',
  'integration:manage',
  'audit:package',
  'audit:export',
  'audit:controls',
  'audit:retention',
  'agent:execute',
  'catalog:read',
  'catalog:manage',
  'project:manage',
] as const;
export type ApiPermission = (typeof API_PERMISSIONS)[number];

const BASE_READ_PERMISSIONS: ApiPermission[] = [
  'project:read', 'mission:read', 'execution:read', 'automation:read',
  'metrics:read', 'trace:read', 'evidence:read', 'integration:read',
  'approval:read', 'pipeline:read', 'event:read', 'agent:read',
  'skill:read', 'mcp:read', 'memory:read', 'knowledge:read',
  'evals:read', 'budget:read', 'config:read', 'quality:read', 'agent-eval:read', 'catalog:read',
];

export const ROLE_PERMISSIONS: Record<ApiRole, ApiPermission[]> = {
  viewer: [...BASE_READ_PERMISSIONS],
  tester: [
    ...BASE_READ_PERMISSIONS,
    'mission:create', 'execution:create', 'automation:generate',
    'automation:validate', 'automation:execute', 'agent-eval:run', 'agent:execute',
  ],
  lead: [
    ...BASE_READ_PERMISSIONS,
    'mission:create', 'mission:cancel', 'execution:create', 'execution:cancel',
    'automation:generate', 'automation:validate', 'automation:execute',
    'automation:maintenance', 'automation:approve', 'approval:resolve',
    'audit:read', 'users:read', 'roles:read', 'policies:read', 'security:read',
    'quality:manage', 'alerts:manage', 'agent-eval:run', 'agent-eval:manage', 'agent:execute',
    'audit:package', 'audit:export',
  ],
  admin: [...API_PERMISSIONS],
};

export interface ApiPrincipal {
  key_id: string;
  subject: string;
  roles: ApiRole[];
  /** Proyectos autorizados; `*` = todos los configurados. */
  projects: string[] | '*';
  permissions: ApiPermission[];
  /** M-34: identidad persistente cuando la solicitud uso el security service. */
  user_id?: string;
  auth_type?: 'API_KEY' | 'SESSION';
  session_id?: string;
}

export interface ApiRequest {
  request_id: string;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  principal: ApiPrincipal | null;
  received_at: string;
}

export interface ApiPagination {
  limit: number;
  offset: number;
  total: number;
  has_more: boolean;
}

export interface ApiResponse<T = unknown> {
  api_version: ApiVersion;
  request_id: string;
  data: T;
  meta?: {
    pagination?: ApiPagination;
    [key: string]: unknown;
  };
}

export interface ApiErrorBody {
  code:
    | 'VALIDATION_ERROR'
    | 'UNAUTHENTICATED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'RATE_LIMITED'
    | 'DEPENDENCY_NOT_CONFIGURED'
    | 'INTERNAL_ERROR';
  message: string;
  details?: unknown;
  retryable: boolean;
}

export interface ApiErrorResponse {
  api_version: ApiVersion;
  request_id: string;
  error: ApiErrorBody;
}

export interface ApiKeyConfig {
  key_id: string;
  /** SHA-256 hex del token. Nunca se almacena el token en claro. */
  token_sha256: string;
  subject: string;
  roles: ApiRole[];
  projects?: string[] | '*';
}

export interface ApiIntegrationConfig {
  adapter_id: string;
  /** Configuracion NO sensible (URLs, project keys, nombres). Sin credenciales. */
  config: Record<string, unknown>;
}

export interface ApiProjectConfig {
  project_id: string;
  name: string;
  description?: string;
  repository?: string;
  /** Estado de ciclo de vida; un proyecto archivado conserva historial. */
  status?: 'ACTIVE' | 'ARCHIVED';
  /** Identificador de la organización propietaria del proyecto (M-47). Vacío = proyecto legado sin organización. */
  organization_id?: string;
  /** Raiz de datos de este proyecto (stores M-12/M-20/M-21/M-25/M-26/M-28/M-29). */
  data_root: string;
  /** Proyecto equivalente en M-30 (si la API expone CI/CD). */
  pipeline_project_id?: string;
  suite_ids?: string[];
  integrations?: ApiIntegrationConfig[];
  tags?: string[];
  /** Sujetos habilitados para aprobar acciones de este proyecto. */
  authorized_approvers?: string[];
}

export interface ApiRateLimitConfig {
  window_ms: number;
  max_requests: number;
}

export interface ApiServerConfig {
  host: string;
  port: number;
  api_version: ApiVersion;
  repo_root: string;
  root_dir: string;
  projects: ApiProjectConfig[];
  auth: { keys: ApiKeyConfig[] };
  rate_limit: ApiRateLimitConfig;
  max_body_bytes: number;
  /** Origenes de navegador permitidos explicitamente (CORS). Empty = solo same-origin. */
  cors_allowed_origins?: string[];
  sse_poll_ms?: number;
  /** Intervalo de inactividad de SSE; no cambia eventos, solo mantiene la conexion. */
  sse_heartbeat_ms?: number;
  /**
   * M-43 (Fase F): TLS opcional servido por el propio proceso API.
   * Las rutas se resuelven relativas a `repo_root` si son relativas.
   * Sin este bloque el servidor escucha HTTP (solo desarrollo/local).
   */
  tls?: {
    cert_path: string;
    key_path: string;
    ca_path?: string;
  };
  /**
   * M-45.7.5 / M-46: perfil de despliegue.
   * - `development` (defecto): loopback, sin TLS obligatorio. Solo local.
   * - `testing`: CI efimero, loopback, sin TLS obligatorio. No usarse fuera de CI.
   * - `staging`: equivalente a produccion. TLS obligatorio, fail-closed, CORS sin wildcard.
   * - `production`: equivalente a staging. TLS obligatorio, fail-closed, CORS sin wildcard.
   * `staging` y `production` nunca hereden valores inseguros de `development`/`testing`.
   */
  profile?: 'development' | 'testing' | 'staging' | 'production';
  /** true solo cuando un reverse proxy termina TLS delante de este proceso (M-43). */
  tls_terminated_by_proxy?: boolean;
}

export interface ApiAuditRecord {
  audit_id: string;
  timestamp: string;
  request_id: string;
  subject: string;
  key_id: string;
  roles: ApiRole[];
  method: string;
  path: string;
  project_id: string | null;
  operation: string;
  /** Motivo declarado por el cliente (`x-qa-reason`); nunca credenciales. */
  reason: string | null;
  scope: string | null;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  decision: 'ALLOW' | 'DENY';
  http_status: number;
  result: 'SUCCESS' | 'ERROR';
  error_code?: string;
  approver?: string | null;
  approval_decision?: string | null;
  duration_ms: number;
}

// ---------------------------------------------------------------------------
// Recursos normalizados
// ---------------------------------------------------------------------------

export interface ProjectResource {
  project_id: string;
  name: string;
  description?: string;
  repository?: string;
  status: 'ACTIVE' | 'ARCHIVED' | 'UNKNOWN';
  context_available: boolean;
  pipeline_project_id?: string;
  suites: string[];
  tags: string[];
}

export interface MissionTaskResource {
  task_id: string;
  objective: string;
  work_type: string;
  status: string;
  assigned_agent: string | null;
  depends_on: string[];
  attempts: number;
  max_attempts: number;
}

export interface MissionResource {
  mission_id: string;
  project_id: string;
  objective: string;
  status: string;
  priority: string;
  progress: { completed: number; total: number; percent: number };
  assigned_agents: string[];
  tasks: MissionTaskResource[];
  approvals_pending: number;
  trace_node_ids: string[];
  /** M-58: contexto persistido de la mision (origen, conversacion, pedidos previos). */
  context?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ExecutionResource {
  execution_id: string;
  project_id: string;
  event_id: string;
  policy_id: string;
  suite_id?: string;
  browsers?: string[];
  status: string;
  result_status?: string;
  exit_code?: number;
  attempt: number;
  summary: Record<string, number> | null;
  tests: Array<{
    test_case_id: string;
    status: string;
    duration_ms: number;
    evidence_count: number;
    failure_classification?: string;
    runner_artifacts?: Record<string, unknown>;
  }>;
  evidence_paths: string[];
  report_paths: string[];
  trace_id?: string;
  mission_id?: string;
  started_at: string;
  ended_at?: string;
  error?: string;
}

export interface AutomationVersionResource {
  version: number;
  state: string;
  approved_by?: string | null;
  created_at: string;
}

export interface AutomationResource {
  automation_id: string;
  project_id: string;
  title: string;
  current_version?: number;
  state: string;
  versions: AutomationVersionResource[];
  latest_validation?: string;
  last_execution?: string;
}

export interface MetricsResource {
  project_id: string;
  scope: 'PROJECT' | 'MISSION' | 'AGENT' | 'AUTOMATION' | 'SUITE';
  subject_id?: string;
  generated_at: string;
  metrics: Record<string, unknown>;
  source: string;
  data_sufficiency: 'SUFFICIENT' | 'INSUFFICIENT' | 'UNKNOWN';
}

export interface EvidenceResource {
  evidence_id: string;
  project_id: string;
  path: string;
  exists: boolean;
  type: string;
  execution_id?: string;
  test_case_id?: string;
  sha256?: string;
}

export interface EvidenceContentResource {
  artifact_id: string;
  type: string;
  path: string;
  exists: boolean;
  size_bytes: number;
  mime: string;
  encoding: 'utf8' | 'base64';
  content: string;
  truncated: boolean;
}

export interface IntegrationResource {
  adapter_id: string;
  name: string;
  platform: string;
  state: string;
  available: boolean;
  capabilities: string[];
  missing_config: string[];
  missing_credentials: string[];
  last_checked?: string;
  note: string;
}

export interface ApprovalResource {
  approval_id: string;
  source: 'MISSION' | 'PIPELINE';
  project_id: string;
  action: string;
  scope: string;
  status: string;
  requested_by: string;
  approver: string | null;
  reason: string;
  risk?: string;
  created_at: string;
  resolved_at?: string;
  mission_id?: string;
  execution_id?: string;
}

export interface PipelineResource {
  execution_id: string;
  project_id: string;
  event_id: string;
  event_type: string;
  provider: string;
  policy_id: string;
  status: string;
  result_status?: string;
  exit_code?: number;
  attempt: number;
  mission_id?: string;
  started_at: string;
  ended_at?: string;
  summary?: Record<string, number>;
}

export interface EventResource {
  event_id: string;
  project_id: string;
  event_type: string;
  timestamp: string;
  source: string;
  severity: string;
  status?: string;
  mission_id?: string;
  execution_id?: string;
  correlation_id?: string;
  trace_id?: string;
}
