/**
 * M-47 - Contratos de multi-tenancy (organizaciones, equipos, membresías).
 *
 * Extiende M-34 (identidad/RBAC) y M-10 (proyectos) sin duplicar
 * autenticación, RBAC ni persistencia. Todos los identificadores de tenant
 * se derivan del servidor a partir de la identidad/sesión validada; nunca se
 * confía en un `organization_id` enviado por el cliente.
 */
import type { ApiPermission, ApiRole } from '../api/api-contracts.js';
import type { UserStatus } from './security-contracts.js';

export type OrganizationStatus = 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
export type TeamStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type MembershipStatus = 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'REVOKED';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
export type TenantScope = 'GLOBAL' | 'ORGANIZATION' | 'TEAM';

/** Un propietario de organización es siempre un usuario del sistema (M-34). */
export interface OrganizationRecord {
  organization_id: string;
  name: string;
  description?: string;
  status: OrganizationStatus;
  /** Usuario M-34 que creó y es propietario inicial de la organización. */
  owner_user_id: string;
  /** Dominios de correo autorizados para invitaciones automáticas (vacío = sin restricción). */
  allowed_email_domains: string[];
  /** Plan/nivel de la organización (usado para límites de recursos). */
  tier: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export interface TeamRecord {
  team_id: string;
  organization_id: string;
  name: string;
  description?: string;
  status: TeamStatus;
  /** Usuario M-34 que administra el equipo (no es propietario global de la org). */
  admin_user_id?: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

/** Relación usuario <-> organización. Un usuario puede pertenecer a varias organizaciones. */
export interface MembershipRecord {
  membership_id: string;
  user_id: string;
  organization_id: string;
  team_id?: string;
  /** Rol dentro de la organización (adapta M-34 ApiRole; no duplica permisos). */
  role: ApiRole;
  /** Permisos efectivos derivados del rol + alcance de equipo (cálculo en servidor). */
  permissions: ApiPermission[];
  status: MembershipStatus;
  /** Proyecto al que está vinculado por defecto al entrar en la organización. */
  default_project_id?: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
}

/** Invitación para que un usuario se una a una organización (o a un equipo de ella). */
export interface InvitationRecord {
  invitation_id: string;
  organization_id: string;
  team_id?: string;
  email: string;
  role: ApiRole;
  status: InvitationStatus;
  invited_by: string;
  invited_at: string;
  expires_at: string;
  accepted_at?: string;
  accepted_by?: string;
  revoked_at?: string;
  revoked_by?: string;
  revoke_reason?: string;
  /** Token de un solo uso para aceptar la invitación (nunca el token de sesión). */
  accept_token_sha256: string;
}

/** Contexto de tenant derivado en servidor para una sesión/request dado. */
export interface TenantContext {
  organization_id: string | null;
  organization: OrganizationRecord | null;
  team_id: string | null;
  team: TeamRecord | null;
  membership: MembershipRecord | null;
  permissions: ApiPermission[];
  /** Alcance efectivo de la operación actual. */
  scope: TenantScope;
}

/** Estado persistente de multi-tenancy (almacenado junto al SecurityStore de M-34). */
export interface TenantState {
  schema_version: 1;
  organizations: OrganizationRecord[];
  teams: TeamRecord[];
  memberships: MembershipRecord[];
  invitations: InvitationRecord[];
  updated_at: string;
}

/** Resultado público de organización (sin secretos internos). */
export interface PublicOrganization {
  organization_id: string;
  name: string;
  description?: string;
  status: OrganizationStatus;
  owner_user_id: string;
  tier: string;
  member_count: number;
  team_count: number;
  created_at: string;
  updated_at: string;
}

/** Resultado público de equipo. */
export interface PublicTeam {
  team_id: string;
  organization_id: string;
  name: string;
  description?: string;
  status: TeamStatus;
  admin_user_id?: string;
  member_count: number;
  created_at: string;
  updated_at: string;
}

/** Resultado público de membresía. */
export interface PublicMembership {
  membership_id: string;
  user_id: string;
  username: string;
  organization_id: string;
  team_id?: string;
  role: ApiRole;
  status: MembershipStatus;
  default_project_id?: string;
  created_at: string;
  updated_at: string;
}

/** Resultado público de invitación (sin accept_token). */
export interface PublicInvitation {
  invitation_id: string;
  organization_id: string;
  team_id?: string;
  email: string;
  role: ApiRole;
  status: InvitationStatus;
  invited_by: string;
  invited_at: string;
  expires_at: string;
  accepted_at?: string;
}

/** Datos de entrada para crear una organización. */
export interface CreateOrganizationInput {
  name: string;
  description?: string;
  tier?: string;
  allowed_email_domains?: string[];
}

/** Datos de entrada para crear un equipo. */
export interface CreateTeamInput {
  name: string;
  description?: string;
  admin_user_id?: string;
}

/** Datos de entrada para crear una membresía (administrador). */
export interface CreateMembershipInput {
  user_id: string;
  organization_id: string;
  team_id?: string;
  role: ApiRole;
  default_project_id?: string;
}

/** Datos de entrada para invitar a un usuario. */
export interface InviteUserInput {
  organization_id: string;
  team_id?: string;
  email: string;
  role: ApiRole;
}

/** Filtro de listado de membresías/invitaciones. */
export interface TenantListFilter {
  organization_id?: string;
  team_id?: string;
  user_id?: string;
  status?: string;
  role?: ApiRole;
}

/** Error de operación de tenant. */
export class TenantError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'ALREADY_MEMBER' | 'INVITATION_INVALID' | 'CANNOT_REVOKE_OWNER',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'TenantError';
  }
}

/** Rol por defecto para nuevos miembros de organización. */
export const DEFAULT_MEMBERSHIP_ROLE: ApiRole = 'viewer';

/** Nivel por defecto de una organización nueva. */
export const DEFAULT_ORGANIZATION_TIER = 'standard';
