/**
 * M-47 - Servicio de multi-tenancy (organizaciones, equipos, membresías).
 *
 * Extiende M-34 (SecurityService / SecurityStore) sin duplicar autenticación,
 * RBAC ni persistencia de usuarios/sesiones. Toda la derivación de contexto de
 * tenant se hace en servidor a partir de la identidad y sesión validadas; nunca
 * se confía en un `organization_id` o `team_id` enviado por el cliente.
 *
 * Persistencia:
 *  - Datos de tenant: `TenantStore` -> `automation/.security/tenants.json`
 *  - Roles/usuarios de M-34: `SecurityStore` -> `automation/.security/security.json`
 * No se crea un segundo store de seguridad ni se duplica el modelo de M-34.
 */
import { randomUUID, createHash } from 'node:crypto';

import type { ApiPermission, ApiRole } from '../api/api-contracts.js';
import type { SecurityState } from './security-contracts.js';
import type { SecurityStore } from './security-store.js';
import type { TenantStore } from './tenant-store.js';
import {
  TenantError,
  DEFAULT_MEMBERSHIP_ROLE,
  DEFAULT_ORGANIZATION_TIER,
} from './multitenant-contracts.js';
import type {
  OrganizationRecord,
  TeamRecord,
  MembershipRecord,
  InvitationRecord,
  TenantState,
  TenantContext,
  PublicOrganization,
  PublicTeam,
  PublicMembership,
  PublicInvitation,
  CreateOrganizationInput,
  CreateTeamInput,
  CreateMembershipInput,
  InviteUserInput,
  TenantListFilter,
  OrganizationStatus,
  TeamStatus,
  MembershipStatus,
  InvitationStatus,
} from './multitenant-contracts.js';

function nowIso(): string { return new Date().toISOString(); }

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function emailAllowedByOrg(email: string, allowedDomains: string[]): boolean {
  if (allowedDomains.length === 0) return true;
  const domain = email.split('@').pop() ?? '';
  return allowedDomains.some((d) => d.toLowerCase() === domain.toLowerCase());
}

export class TenantService {
  readonly tenantStore: TenantStore;
  readonly securityStore: SecurityStore;
  private now: () => string;

  constructor(options: { tenantStore: TenantStore; securityStore: SecurityStore; now?: () => string }) {
    this.tenantStore = options.tenantStore;
    this.securityStore = options.securityStore;
    this.now = options.now ?? nowIso;
    this.bootstrap();
  }

  // ---------------------------------------------------------------------------
  // Persistencia de tenant (TenantStore, mismo patrón que SecurityStore M-34)
  // ---------------------------------------------------------------------------

  private readTenantState(): TenantState {
    return this.tenantStore.read();
  }

  private writeTenantState(state: TenantState): void {
    this.tenantStore.update((s) => {
      s.organizations = state.organizations;
      s.teams = state.teams;
      s.memberships = state.memberships;
      s.invitations = state.invitations;
      s.updated_at = this.now();
    });
  }

  private bootstrap(): void {
    const state = this.readTenantState();
    let changed = false;
    if (!state.organizations) { state.organizations = []; changed = true; }
    if (!state.teams) { state.teams = []; changed = true; }
    if (!state.memberships) { state.memberships = []; changed = true; }
    if (!state.invitations) { state.invitations = []; changed = true; }
    if (changed) this.writeTenantState(state);
  }

  // ---------------------------------------------------------------------------
  // Contexto de tenant derivado en servidor (punto central de aislamiento)
  // ---------------------------------------------------------------------------

  /**
   * Deriva el TenantContext para un usuario dado su user_id y (opcional)
   * organization_id/team_id solicitados. Valida que el usuario sea miembro de
   * la organización y del equipo, y devuelve los permisos efectivos.
   *
   * Nunca se confía en organization_id/team_id enviados por el cliente: se
   * comprueba la membresía real en servidor.
   */
  async deriveTenantContext(
    userId: string,
    opts: { organization_id?: string; team_id?: string } = {},
  ): Promise<TenantContext> {
    const state = this.readTenantState();
    const securityState = this.securityStore.read();
    const user = securityState.users.find((u) => u.user_id === userId);
    if (!user) {
      return { organization_id: null, organization: null, team_id: null, team: null, membership: null, permissions: [], scope: 'GLOBAL' };
    }

    const globalPermissions = this.permissionsFromSecurityState(securityState, user.roles);
    const memberships = state.memberships.filter((m) => m.user_id === userId && m.status === 'ACTIVE');

    let targetOrg: OrganizationRecord | null = null;
    let targetTeam: TeamRecord | null = null;
    let targetMembership: MembershipRecord | null = null;
    let scope: TenantContext['scope'] = 'GLOBAL';

    if (opts.organization_id) {
      targetOrg = state.organizations.find((o) => o.organization_id === opts.organization_id) ?? null;
      if (!targetOrg) {
        return { organization_id: null, organization: null, team_id: null, team: null, membership: null, permissions: [], scope: 'GLOBAL' };
      }
      if (targetOrg.status !== 'ACTIVE') {
        return { organization_id: targetOrg.organization_id, organization: targetOrg, team_id: null, team: null, membership: null, permissions: [], scope: 'ORGANIZATION' };
      }
      targetMembership = memberships.find((m) => m.organization_id === opts.organization_id) ?? null;
      if (!targetMembership) {
        return { organization_id: targetOrg.organization_id, organization: targetOrg, team_id: null, team: null, membership: null, permissions: [], scope: 'ORGANIZATION' };
      }
      scope = 'ORGANIZATION';

      if (opts.team_id) {
        targetTeam = state.teams.find((t) => t.team_id === opts.team_id && t.organization_id === opts.organization_id) ?? null;
        if (!targetTeam || targetTeam.status !== 'ACTIVE') {
          return { organization_id: targetOrg.organization_id, organization: targetOrg, team_id: null, team: null, membership: null, permissions: [], scope: 'ORGANIZATION' };
        }
        if (targetMembership.team_id && targetMembership.team_id !== opts.team_id) {
          return { organization_id: targetOrg.organization_id, organization: targetOrg, team_id: targetTeam.team_id, team: targetTeam, membership: targetMembership, permissions: [], scope: 'TEAM' };
        }
        targetMembership = memberships.find((m) => m.organization_id === opts.organization_id && m.team_id === opts.team_id) ?? targetMembership;
        scope = 'TEAM';
      }
    } else {
      const defaultMembership = memberships[0];
      if (defaultMembership) {
        targetOrg = state.organizations.find((o) => o.organization_id === defaultMembership.organization_id) ?? null;
        targetMembership = defaultMembership;
        if (targetOrg && targetOrg.status === 'ACTIVE') {
          scope = 'ORGANIZATION';
          if (defaultMembership.team_id) {
            targetTeam = state.teams.find((t) => t.team_id === defaultMembership.team_id && t.organization_id === defaultMembership.organization_id) ?? null;
            if (targetTeam && targetTeam.status === 'ACTIVE') scope = 'TEAM';
          }
        }
      }
    }

    const permissions: ApiPermission[] = targetMembership ? [...targetMembership.permissions] : [...globalPermissions];

    return {
      organization_id: targetOrg?.organization_id ?? null,
      organization: targetOrg,
      team_id: targetTeam?.team_id ?? null,
      team: targetTeam,
      membership: targetMembership,
      permissions,
      scope,
    };
  }

  /** Deriva el contexto de tenant para una sesión M-34 (user_id conocido). */
  async deriveTenantContextFromSession(sessionUserId: string, opts: { organization_id?: string; team_id?: string } = {}): Promise<TenantContext> {
    return this.deriveTenantContext(sessionUserId, opts);
  }

  /** Verifica que el contexto de tenant tenga un permiso dado; si no, lanza TenantError FORBIDDEN. */
  requirePermission(ctx: TenantContext, permission: ApiPermission): void {
    if (!ctx.permissions.includes(permission)) {
      throw new TenantError('FORBIDDEN', `Permiso denegado: ${permission}`, 403, { permission, scope: ctx.scope, organization_id: ctx.organization_id, team_id: ctx.team_id });
    }
  }

  /** Verifica que el contexto pertenezca a una organización activa. */
  requireOrganization(ctx: TenantContext): void {
    if (!ctx.organization || ctx.organization.status !== 'ACTIVE') {
      throw new TenantError('FORBIDDEN', 'Organización requerida y activa', 403, { organization_id: ctx.organization_id });
    }
  }

  // ---------------------------------------------------------------------------
  // Organizaciones
  // ---------------------------------------------------------------------------

  listOrganizations(filter?: TenantListFilter): PublicOrganization[] {
    const state = this.readTenantState();
    const membershipsByOrg = new Map<string, number>();
    const teamsByOrg = new Map<string, number>();
    for (const m of state.memberships) {
      if (m.status === 'ACTIVE') membershipsByOrg.set(m.organization_id, (membershipsByOrg.get(m.organization_id) ?? 0) + 1);
    }
    for (const t of state.teams) {
      if (t.status === 'ACTIVE') teamsByOrg.set(t.organization_id, (teamsByOrg.get(t.organization_id) ?? 0) + 1);
    }
    let orgs = state.organizations.map((o) => this.publicOrganization(o));
    if (filter?.organization_id) orgs = orgs.filter((o) => o.organization_id === filter.organization_id);
    if (filter?.status) orgs = orgs.filter((o) => o.status === filter.status);
    return orgs;
  }

  getOrganization(organizationId: string): OrganizationRecord | null {
    return this.readTenantState().organizations.find((o) => o.organization_id === organizationId) ?? null;
  }

  createOrganization(input: CreateOrganizationInput, createdBy: string): PublicOrganization {
    const state = this.readTenantState();
    const organizationId = `ORG-${randomUUID().slice(0, 12)}`;
    const at = this.now();
    const org: OrganizationRecord = {
      organization_id: organizationId,
      name: input.name.trim(),
      description: input.description,
      status: 'ACTIVE',
      owner_user_id: createdBy,
      allowed_email_domains: input.allowed_email_domains ?? [],
      tier: input.tier ?? DEFAULT_ORGANIZATION_TIER,
      created_at: at,
      updated_at: at,
      updated_by: createdBy,
    };
    state.organizations.push(org);
    const membership: MembershipRecord = {
      membership_id: `MEM-${randomUUID().slice(0, 12)}`,
      user_id: createdBy,
      organization_id: organizationId,
      team_id: undefined,
      role: 'lead',
      permissions: this.permissionsForRoleFromSecurity('lead'),
      status: 'ACTIVE',
      default_project_id: undefined,
      created_at: at,
      updated_at: at,
      created_by: createdBy,
      updated_by: createdBy,
    };
    state.memberships.push(membership);
    this.writeTenantState(state);
    return this.publicOrganization(org);
  }

  updateOrganization(organizationId: string, updates: Partial<CreateOrganizationInput>, updatedBy: string): PublicOrganization {
    const state = this.readTenantState();
    const org = state.organizations.find((o) => o.organization_id === organizationId);
    if (!org) throw new TenantError('NOT_FOUND', 'Organización no encontrada', 404, { organization_id: organizationId });
    if (org.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Organización no activa', 403, { organization_id: organizationId });
    if (updates.name) org.name = updates.name.trim();
    if (updates.description !== undefined) org.description = updates.description;
    if (updates.tier) org.tier = updates.tier;
    if (updates.allowed_email_domains !== undefined) org.allowed_email_domains = updates.allowed_email_domains;
    org.updated_at = this.now();
    org.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicOrganization(org);
  }

  suspendOrganization(organizationId: string, suspendedBy: string, reason?: string): PublicOrganization {
    return this.setOrganizationStatus(organizationId, 'SUSPENDED', suspendedBy, reason);
  }

  reactivateOrganization(organizationId: string, reactivatedBy: string): PublicOrganization {
    return this.setOrganizationStatus(organizationId, 'ACTIVE', reactivatedBy, 'Reactivación de organización');
  }

  archiveOrganization(organizationId: string, archivedBy: string, reason?: string): PublicOrganization {
    return this.setOrganizationStatus(organizationId, 'ARCHIVED', archivedBy, reason);
  }

  private setOrganizationStatus(organizationId: string, status: OrganizationStatus, updatedBy: string, reason?: string): PublicOrganization {
    const state = this.readTenantState();
    const org = state.organizations.find((o) => o.organization_id === organizationId);
    if (!org) throw new TenantError('NOT_FOUND', 'Organización no encontrada', 404, { organization_id: organizationId });
    if (org.status === status) throw new TenantError('CONFLICT', `Organización ya está ${status}`, 409, { organization_id: organizationId });
    org.status = status;
    org.updated_at = this.now();
    org.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicOrganization(org);
  }

  // ---------------------------------------------------------------------------
  // Equipos
  // ---------------------------------------------------------------------------

  listTeams(filter?: TenantListFilter): PublicTeam[] {
    const state = this.readTenantState();
    const membershipsByTeam = new Map<string, number>();
    for (const m of state.memberships) {
      if (m.status === 'ACTIVE' && m.team_id) membershipsByTeam.set(m.team_id, (membershipsByTeam.get(m.team_id) ?? 0) + 1);
    }
    let teams = state.teams.map((t) => this.publicTeam(t));
    if (filter?.organization_id) teams = teams.filter((t) => t.organization_id === filter.organization_id);
    if (filter?.team_id) teams = teams.filter((t) => t.team_id === filter.team_id);
    if (filter?.status) teams = teams.filter((t) => t.status === filter.status);
    return teams;
  }

  getTeam(teamId: string): TeamRecord | null {
    return this.readTenantState().teams.find((t) => t.team_id === teamId) ?? null;
  }

  createTeam(input: CreateTeamInput & { organization_id: string }, createdBy: string): PublicTeam {
    const state = this.readTenantState();
    const org = state.organizations.find((o) => o.organization_id === input.organization_id);
    if (!org) throw new TenantError('NOT_FOUND', 'Organización no encontrada', 404, { organization_id: input.organization_id });
    if (org.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Organización no activa', 403, { organization_id: org.organization_id });
    const teamId = `TM-${randomUUID().slice(0, 12)}`;
    const at = this.now();
    const team: TeamRecord = {
      team_id: teamId,
      organization_id: org.organization_id,
      name: input.name.trim(),
      description: input.description,
      status: 'ACTIVE',
      admin_user_id: input.admin_user_id,
      created_at: at,
      updated_at: at,
      updated_by: createdBy,
    };
    state.teams.push(team);
    this.writeTenantState(state);
    return this.publicTeam(team);
  }

  updateTeam(teamId: string, updates: Partial<CreateTeamInput>, updatedBy: string): PublicTeam {
    const state = this.readTenantState();
    const team = state.teams.find((t) => t.team_id === teamId);
    if (!team) throw new TenantError('NOT_FOUND', 'Equipo no encontrado', 404, { team_id: teamId });
    if (team.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Equipo no activo', 403, { team_id: teamId });
    if (updates.name) team.name = updates.name.trim();
    if (updates.description !== undefined) team.description = updates.description;
    if (updates.admin_user_id !== undefined) team.admin_user_id = updates.admin_user_id;
    team.updated_at = this.now();
    team.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicTeam(team);
  }

  suspendTeam(teamId: string, suspendedBy: string): PublicTeam {
    return this.setTeamStatus(teamId, 'INACTIVE', suspendedBy);
  }

  activateTeam(teamId: string, activatedBy: string): PublicTeam {
    return this.setTeamStatus(teamId, 'ACTIVE', activatedBy);
  }

  archiveTeam(teamId: string, archivedBy: string): PublicTeam {
    return this.setTeamStatus(teamId, 'ARCHIVED', archivedBy);
  }

  private setTeamStatus(teamId: string, status: TeamStatus, updatedBy: string): PublicTeam {
    const state = this.readTenantState();
    const team = state.teams.find((t) => t.team_id === teamId);
    if (!team) throw new TenantError('NOT_FOUND', 'Equipo no encontrado', 404, { team_id: teamId });
    if (team.status === status) throw new TenantError('CONFLICT', `Equipo ya está ${status}`, 409, { team_id: teamId });
    team.status = status;
    team.updated_at = this.now();
    team.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicTeam(team);
  }

  // ---------------------------------------------------------------------------
  // Membresías
  // ---------------------------------------------------------------------------

  listMemberships(filter?: TenantListFilter): PublicMembership[] {
    const state = this.readTenantState();
    const securityState = this.securityStore.read();
    const usersByIdMap = new Map(securityState.users.map((u) => [u.user_id, u.username]));
    let mems = state.memberships.map((m) => this.publicMembership(m, usersByIdMap.get(m.user_id) ?? m.user_id));
    if (filter?.organization_id) mems = mems.filter((m) => m.organization_id === filter.organization_id);
    if (filter?.team_id) mems = mems.filter((m) => m.team_id === filter.team_id);
    if (filter?.user_id) mems = mems.filter((m) => m.user_id === filter.user_id);
    if (filter?.status) mems = mems.filter((m) => m.status === filter.status);
    if (filter?.role) mems = mems.filter((m) => m.role === filter.role);
    return mems;
  }

  getMembership(membershipId: string): MembershipRecord | null {
    return this.readTenantState().memberships.find((m) => m.membership_id === membershipId) ?? null;
  }

  createMembership(input: CreateMembershipInput & { organization_id: string }, createdBy: string): PublicMembership {
    const state = this.readTenantState();
    const org = state.organizations.find((o) => o.organization_id === input.organization_id);
    if (!org) throw new TenantError('NOT_FOUND', 'Organización no encontrada', 404, { organization_id: input.organization_id });
    if (org.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Organización no activa', 403, { organization_id: org.organization_id });
    if (input.team_id) {
      const team = state.teams.find((t) => t.team_id === input.team_id && t.organization_id === org.organization_id);
      if (!team || team.status !== 'ACTIVE') throw new TenantError('NOT_FOUND', 'Equipo no encontrado o no activo', 404, { team_id: input.team_id });
    }
    const existing = state.memberships.find((m) => m.user_id === input.user_id && m.organization_id === input.organization_id && m.status === 'ACTIVE');
    if (existing) throw new TenantError('ALREADY_MEMBER', 'El usuario ya es miembro activo de esta organización', 409, { user_id: input.user_id, organization_id: input.organization_id });
    const membershipId = `MEM-${randomUUID().slice(0, 12)}`;
    const at = this.now();
    const membership: MembershipRecord = {
      membership_id: membershipId,
      user_id: input.user_id,
      organization_id: input.organization_id,
      team_id: input.team_id,
      role: input.role,
      permissions: this.permissionsForRoleFromSecurity(input.role),
      status: 'ACTIVE',
      default_project_id: input.default_project_id,
      created_at: at,
      updated_at: at,
      created_by: createdBy,
      updated_by: createdBy,
    };
    state.memberships.push(membership);
    this.writeTenantState(state);
    return this.publicMembership(membership, input.user_id);
  }

  updateMembershipRole(membershipId: string, role: ApiRole, updatedBy: string): PublicMembership {
    const state = this.readTenantState();
    const membership = state.memberships.find((m) => m.membership_id === membershipId);
    if (!membership) throw new TenantError('NOT_FOUND', 'Membresía no encontrada', 404, { membership_id: membershipId });
    if (membership.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Membresía no activa', 403, { membership_id: membershipId });
    membership.role = role;
    membership.permissions = this.permissionsForRoleFromSecurity(role);
    membership.updated_at = this.now();
    membership.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicMembership(membership, membership.user_id);
  }

  suspendMembership(membershipId: string, suspendedBy: string, reason?: string): PublicMembership {
    return this.setMembershipStatus(membershipId, 'SUSPENDED', suspendedBy, reason);
  }

  private setMembershipStatus(membershipId: string, status: MembershipStatus, updatedBy: string, reason?: string): PublicMembership {
    const state = this.readTenantState();
    const membership = state.memberships.find((m) => m.membership_id === membershipId);
    if (!membership) throw new TenantError('NOT_FOUND', 'Membresía no encontrada', 404, { membership_id: membershipId });
    if (membership.status === status) throw new TenantError('CONFLICT', `Membresía ya está ${status}`, 409, { membership_id: membershipId });
    membership.status = status;
    membership.updated_at = this.now();
    membership.updated_by = updatedBy;
    this.writeTenantState(state);
    return this.publicMembership(membership, membership.user_id);
  }

  revokeMembership(membershipId: string, revokedBy: string, reason?: string): PublicMembership {
    const state = this.readTenantState();
    const membership = state.memberships.find((m) => m.membership_id === membershipId);
    if (!membership) throw new TenantError('NOT_FOUND', 'Membresía no encontrada', 404, { membership_id: membershipId });
    if (membership.status === 'REVOKED') throw new TenantError('CONFLICT', 'Membresía ya revocada', 409, { membership_id: membershipId });
    const org = state.organizations.find((o) => o.organization_id === membership.organization_id);
    if (org && org.owner_user_id === membership.user_id) {
      throw new TenantError('CANNOT_REVOKE_OWNER', 'No se puede revocar la membresía del propietario de la organización', 403, { membership_id: membershipId, organization_id: membership.organization_id });
    }
    membership.status = 'REVOKED';
    membership.updated_at = this.now();
    membership.updated_by = revokedBy;
    this.writeTenantState(state);
    return this.publicMembership(membership, membership.user_id);
  }

  // ---------------------------------------------------------------------------
  // Invitaciones
  // ---------------------------------------------------------------------------

  listInvitations(filter?: TenantListFilter): PublicInvitation[] {
    const state = this.readTenantState();
    let invs = state.invitations.map((i) => this.publicInvitation(i));
    if (filter?.organization_id) invs = invs.filter((i) => i.organization_id === filter.organization_id);
    if (filter?.team_id) invs = invs.filter((i) => i.team_id === filter.team_id);
    if (filter?.status) invs = invs.filter((i) => i.status === filter.status);
    return invs;
  }

  inviteUser(input: InviteUserInput & { organization_id: string }, invitedBy: string): { invitation: PublicInvitation; acceptToken: string } {
    const state = this.readTenantState();
    const org = state.organizations.find((o) => o.organization_id === input.organization_id);
    if (!org) throw new TenantError('NOT_FOUND', 'Organización no encontrada', 404, { organization_id: input.organization_id });
    if (org.status !== 'ACTIVE') throw new TenantError('FORBIDDEN', 'Organización no activa', 403, { organization_id: org.organization_id });
    if (!emailAllowedByOrg(input.email, org.allowed_email_domains)) {
      throw new TenantError('FORBIDDEN', 'Dominio de correo no permitido para esta organización', 403, { email: input.email });
    }
    if (input.team_id) {
      const team = state.teams.find((t) => t.team_id === input.team_id && t.organization_id === org.organization_id);
      if (!team || team.status !== 'ACTIVE') throw new TenantError('NOT_FOUND', 'Equipo no encontrado o no activo', 404, { team_id: input.team_id });
    }
    const existingPending = state.invitations.find((i) => i.email === input.email && i.organization_id === input.organization_id && i.status === 'PENDING');
    if (existingPending) throw new TenantError('CONFLICT', 'Ya existe una invitación pendiente para este correo en la organización', 409, { email: input.email });
    const invitationId = `INV-${randomUUID().slice(0, 12)}`;
    const at = this.now();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const acceptToken = randomUUID();
    const invitation: InvitationRecord = {
      invitation_id: invitationId,
      organization_id: org.organization_id,
      team_id: input.team_id,
      email: input.email.toLowerCase(),
      role: input.role,
      status: 'PENDING',
      invited_by: invitedBy,
      invited_at: at,
      expires_at: expiresAt,
      accepted_at: undefined,
      accepted_by: undefined,
      revoked_at: undefined,
      revoked_by: undefined,
      revoke_reason: undefined,
      accept_token_sha256: sha256(acceptToken),
    };
    state.invitations.push(invitation);
    this.writeTenantState(state);
    // El token de aceptación se entrega por canal fuera de banda (email). Nunca se almacena en claro ni se devuelve en respuestas públicas.
    return { invitation: this.publicInvitation(invitation), acceptToken };
  }

  acceptInvitation(invitationId: string, acceptToken: string, userId: string): PublicMembership {
    const state = this.readTenantState();
    const invitation = state.invitations.find((i) => i.invitation_id === invitationId);
    if (!invitation) throw new TenantError('NOT_FOUND', 'Invitación no encontrada', 404, { invitation_id: invitationId });
    if (invitation.status !== 'PENDING') throw new TenantError('INVITATION_INVALID', 'Invitación no está pendiente', 409, { invitation_id: invitationId, status: invitation.status });
    const at = this.now();
    if (at > invitation.expires_at) {
      invitation.status = 'EXPIRED';
      this.writeTenantState(state);
      throw new TenantError('INVITATION_INVALID', 'Invitación expirada', 410, { invitation_id: invitationId });
    }
    if (sha256(acceptToken) !== invitation.accept_token_sha256) {
      throw new TenantError('INVITATION_INVALID', 'Token de aceptación inválido', 403, { invitation_id: invitationId });
    }
    const existing = state.memberships.find((m) => m.user_id === userId && m.organization_id === invitation.organization_id && m.status === 'ACTIVE');
    if (existing) throw new TenantError('ALREADY_MEMBER', 'El usuario ya es miembro activo de esta organización', 409, { user_id: userId, organization_id: invitation.organization_id });
    const membershipId = `MEM-${randomUUID().slice(0, 12)}`;
    const membership: MembershipRecord = {
      membership_id: membershipId,
      user_id: userId,
      organization_id: invitation.organization_id,
      team_id: invitation.team_id,
      role: invitation.role,
      permissions: this.permissionsForRoleFromSecurity(invitation.role),
      status: 'ACTIVE',
      default_project_id: undefined,
      created_at: at,
      updated_at: at,
      created_by: invitation.invited_by,
      updated_by: userId,
    };
    state.memberships.push(membership);
    invitation.status = 'ACCEPTED';
    invitation.accepted_at = at;
    invitation.accepted_by = userId;
    this.writeTenantState(state);
    return this.publicMembership(membership, userId);
  }

  revokeInvitation(invitationId: string, revokedBy: string, reason?: string): PublicInvitation {
    const state = this.readTenantState();
    const invitation = state.invitations.find((i) => i.invitation_id === invitationId);
    if (!invitation) throw new TenantError('NOT_FOUND', 'Invitación no encontrada', 404, { invitation_id: invitationId });
    if (invitation.status !== 'PENDING') throw new TenantError('CONFLICT', 'Solo se pueden revocar invitaciones pendientes', 409, { invitation_id: invitationId, status: invitation.status });
    invitation.status = 'REVOKED';
    invitation.revoked_at = this.now();
    invitation.revoked_by = revokedBy;
    invitation.revoke_reason = reason;
    this.writeTenantState(state);
    return this.publicInvitation(invitation);
  }

  // ---------------------------------------------------------------------------
  // Utilidades internas
  // ---------------------------------------------------------------------------

  private permissionsFromSecurityState(securityState: SecurityState, roles: ApiRole[]): ApiPermission[] {
    const roleDefs = securityState.roles;
    const set = new Set<ApiPermission>();
    for (const role of roles) {
      const def = roleDefs.find((r) => r.role === role);
      for (const p of def?.permissions ?? []) set.add(p);
    }
    return [...set];
  }

  private permissionsForRoleFromSecurity(role: ApiRole): ApiPermission[] {
    const state = this.securityStore.read();
    return this.permissionsFromSecurityState(state, [role]);
  }

  private publicOrganization(org: OrganizationRecord): PublicOrganization {
    const state = this.readTenantState();
    const memberCount = state.memberships.filter((m) => m.organization_id === org.organization_id && m.status === 'ACTIVE').length;
    const teamCount = state.teams.filter((t) => t.organization_id === org.organization_id && t.status === 'ACTIVE').length;
    return {
      organization_id: org.organization_id,
      name: org.name,
      description: org.description,
      status: org.status,
      owner_user_id: org.owner_user_id,
      tier: org.tier,
      member_count: memberCount,
      team_count: teamCount,
      created_at: org.created_at,
      updated_at: org.updated_at,
    };
  }

  private publicTeam(team: TeamRecord): PublicTeam {
    const state = this.readTenantState();
    const memberCount = state.memberships.filter((m) => m.team_id === team.team_id && m.status === 'ACTIVE').length;
    return {
      team_id: team.team_id,
      organization_id: team.organization_id,
      name: team.name,
      description: team.description,
      status: team.status,
      admin_user_id: team.admin_user_id,
      member_count: memberCount,
      created_at: team.created_at,
      updated_at: team.updated_at,
    };
  }

  private publicMembership(membership: MembershipRecord, username: string): PublicMembership {
    return {
      membership_id: membership.membership_id,
      user_id: membership.user_id,
      username,
      organization_id: membership.organization_id,
      team_id: membership.team_id,
      role: membership.role,
      status: membership.status,
      default_project_id: membership.default_project_id,
      created_at: membership.created_at,
      updated_at: membership.updated_at,
    };
  }

  private publicInvitation(invitation: InvitationRecord): PublicInvitation {
    return {
      invitation_id: invitation.invitation_id,
      organization_id: invitation.organization_id,
      team_id: invitation.team_id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      invited_by: invitation.invited_by,
      invited_at: invitation.invited_at,
      expires_at: invitation.expires_at,
      accepted_at: invitation.accepted_at,
    };
  }
}

export { TenantError, DEFAULT_MEMBERSHIP_ROLE, DEFAULT_ORGANIZATION_TIER };
export type { OrganizationStatus, TeamStatus, MembershipStatus, InvitationStatus, TenantContext };
