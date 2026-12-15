/**
 * M-34 - Contratos de identidad, RBAC, API keys, sesiones, politicas y aprobaciones.
 *
 * No contienen secretos en claro: solo hashes y metadatos.
 */
import type { ApiPermission, ApiRole } from '../api/api-contracts.js';

export type UserStatus = 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
export type SessionStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';
export type AdminApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'CONSUMED';
export type PolicyScope = 'GLOBAL' | 'PROJECT';

export interface PasswordCredential {
  algorithm: 'scrypt';
  salt_hex: string;
  hash_hex: string;
  key_length: number;
  n: number;
  r: number;
  p: number;
}

export interface UserRecord {
  user_id: string;
  username: string;
  display_name: string;
  email?: string;
  status: UserStatus;
  roles: ApiRole[];
  project_scopes: string[] | '*';
  password?: PasswordCredential;
  created_at: string;
  updated_at: string;
  last_login_at?: string;
  failed_login_count: number;
  locked_until?: string;
}

export interface SessionRecord {
  session_id: string;
  user_id: string;
  token_sha256: string;
  status: SessionStatus;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
  revoked_at?: string;
  revoked_by?: string;
  revoke_reason?: string;
  ip?: string;
  user_agent?: string;
}

export interface ManagedApiKey {
  key_id: string;
  user_id: string;
  name: string;
  token_sha256: string;
  roles: ApiRole[];
  projects: string[] | '*';
  created_at: string;
  created_by: string;
  expires_at?: string;
  revoked_at?: string;
  revoked_by?: string;
  revoke_reason?: string;
  last_used_at?: string;
}

export interface RoleDefinition {
  role: ApiRole;
  description: string;
  permissions: ApiPermission[];
  updated_at: string;
  updated_by: string;
}

export interface PolicyRules {
  max_execution_ms?: number;
  max_budget_resource_units?: number;
  allowed_agent_actions?: string[];
  prohibited_actions: string[];
  approval_required_for: string[];
  approval_ttl_ms: number;
  prevent_self_approval: boolean;
  require_content_binding: boolean;
  max_retries?: number;
  max_concurrency?: number;
  evidence_access: 'PROJECT_ONLY' | 'DENY';
  integration_write: 'DENY' | 'APPROVAL';
  external_publication: 'DENY' | 'APPROVAL';
}

export interface PolicyRecord {
  policy_id: string;
  name: string;
  scope: PolicyScope;
  project_id?: string;
  enabled: boolean;
  rules: PolicyRules;
  created_at: string;
  updated_at: string;
  updated_by: string;
  reason: string;
}

export interface AdminApproval {
  approval_id: string;
  project_id: string;
  operation: string;
  payload_hash: string;
  payload_summary: Record<string, unknown>;
  requested_by: string;
  requested_at: string;
  expires_at: string;
  status: AdminApprovalStatus;
  policy_id: string;
  resolved_by?: string;
  resolved_at?: string;
  resolution_reason?: string;
  consumed_at?: string;
}

export interface SecurityEvent {
  event_id: string;
  timestamp: string;
  actor: string;
  project_id: string | null;
  action: string;
  resource: string;
  result: 'SUCCESS' | 'DENIED' | 'ERROR';
  reason: string;
  correlation?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface SecurityState {
  schema_version: 1;
  users: UserRecord[];
  sessions: SessionRecord[];
  api_keys: ManagedApiKey[];
  roles: RoleDefinition[];
  policies: PolicyRecord[];
  admin_approvals: AdminApproval[];
  events: SecurityEvent[];
  updated_at: string;
}

export interface PublicUser {
  user_id: string;
  username: string;
  display_name: string;
  email?: string;
  status: UserStatus;
  roles: ApiRole[];
  project_scopes: string[] | '*';
  created_at: string;
  updated_at: string;
  last_login_at?: string;
  locked_until?: string;
  has_password: boolean;
}

export interface PublicSession {
  session_id: string;
  user_id: string;
  status: SessionStatus;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
  revoked_at?: string;
  revoke_reason?: string;
}

export interface PublicApiKey {
  key_id: string;
  user_id: string;
  name: string;
  roles: ApiRole[];
  projects: string[] | '*';
  created_at: string;
  expires_at?: string;
  revoked_at?: string;
  revoke_reason?: string;
  last_used_at?: string;
}

export interface PolicyDecision {
  decision: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL';
  operation: string;
  project_id: string;
  policy_id: string;
  reasons: string[];
  rules: PolicyRules;
}
