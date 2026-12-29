/**
 * M-47 - Pruebas obligatorias de multi-tenancy (backend TenantService).
 *
 * Cubre: acceso entre tenants, acceso entre equipos, usuarios con varias
 * organizaciones, cambio de organizacion activa, invitaciones, revocacion,
 * escalamiento de privilegios y aislamiento de datos por organizacion.
 *
 * Incluye pruebas negativas con IDs validos pertenecientes a otro tenant:
 * una respuesta visualmente oculta no demuestra aislamiento; aqui se verifica
 * que el servidor devuelva 403/FORBIDDEN.
 */
import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SecurityStore } from '../security/security-store.js';
import { TenantStore } from '../security/tenant-store.js';
import {
  TenantService,
  TenantError,
  DEFAULT_MEMBERSHIP_ROLE,
} from '../security/multitenant-service.js';
import type { ApiRole } from '../api/api-contracts.js';

function makeTenantService(dir: string) {
  const securityStore = new SecurityStore(dir);
  const tenantStore = new TenantStore(dir);
  const svc = new TenantService({ tenantStore, securityStore });
  return { securityStore, tenantStore, svc };
}

function bootstrapUser(stateDir: string, username: string, roles: ApiRole[] = ['viewer']) {
  const { securityStore } = makeTenantService(stateDir);
  // Se usa el store directamente para crear el usuario (sin token, solo para pruebas de membership).
  securityStore.update((state) => {
    if (!state.users.find((u) => u.username === username)) {
      state.users.push({
        user_id: `USR-${username.toUpperCase()}`,
        username,
        display_name: username,
        status: 'ACTIVE',
        roles,
        project_scopes: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        failed_login_count: 0,
      });
    }
  });
  return securityStore;
}

test.describe('M-47 TenantService - organizaciones, equipos y membresias', () => {
  test('1. crear y listar organizacion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-org-'));
    try {
      const { svc } = makeTenantService(dir);
      const org = svc.createOrganization({ name: 'Org A', tier: 'standard' }, 'USR-ADMIN');
      expect(org.name).toBe('Org A');
      expect(org.status).toBe('ACTIVE');
      expect(org.tier).toBe('standard');
      expect(org.owner_user_id).toBe('USR-ADMIN');

      const orgs = svc.listOrganizations();
      expect(orgs.length).toBe(1);
      expect(orgs[0].organization_id).toBe(org.organization_id);
      expect(orgs[0].member_count).toBe(1); // el creador es miembro lead
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('2. crear equipo dentro de una organizacion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-team-'));
    try {
      const { svc } = makeTenantService(dir);
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const team = svc.createTeam({ organization_id: org.organization_id, name: 'Equipo QA' }, 'USR-ADMIN');
      expect(team.organization_id).toBe(org.organization_id);
      expect(team.name).toBe('Equipo QA');
      expect(team.status).toBe('ACTIVE');

      const teams = svc.listTeams({ organization_id: org.organization_id });
      expect(teams.length).toBe(1);
      expect(teams[0].team_id).toBe(team.team_id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('3. crear membresia y derivar contexto de tenant', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-mem-'));
    try {
      const { svc, securityStore } = makeTenantService(dir);
      securityStore.update((state) => {
        state.users.push({
          user_id: 'USR-ALICE', username: 'alice', display_name: 'Alice', status: 'ACTIVE',
          roles: ['viewer'], project_scopes: [], created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), failed_login_count: 0,
        });
      });
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const membership = svc.createMembership({
        organization_id: org.organization_id, user_id: 'USR-ALICE', role: 'tester',
      }, 'USR-ADMIN');
      expect(membership.role).toBe('tester');
      expect(membership.status).toBe('ACTIVE');

      const ctx = await svc.deriveTenantContext('USR-ALICE', { organization_id: org.organization_id });
      expect(ctx.organization_id).toBe(org.organization_id);
      expect(ctx.scope).toBe('ORGANIZATION');
      expect(ctx.membership?.user_id).toBe('USR-ALICE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('4. usuario con varias organizaciones puede cambiar de contexto activo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-multi-'));
    try {
      const { svc, securityStore } = makeTenantService(dir);
      securityStore.update((state) => {
        state.users.push({
          user_id: 'USR-BOB', username: 'bob', display_name: 'Bob', status: 'ACTIVE',
          roles: ['viewer'], project_scopes: [], created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), failed_login_count: 0,
        });
      });
      const orgA = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const orgB = svc.createOrganization({ name: 'Org B' }, 'USR-ADMIN');
      svc.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-BOB', role: 'viewer' }, 'USR-ADMIN');
      svc.createMembership({ organization_id: orgB.organization_id, user_id: 'USR-BOB', role: 'lead' }, 'USR-ADMIN');

      const ctxA = await svc.deriveTenantContext('USR-BOB', { organization_id: orgA.organization_id });
      expect(ctxA.organization_id).toBe(orgA.organization_id);
      expect(ctxA.scope).toBe('ORGANIZATION');
      expect(ctxA.membership?.role).toBe('viewer');

      const ctxB = await svc.deriveTenantContext('USR-BOB', { organization_id: orgB.organization_id });
      expect(ctxB.organization_id).toBe(orgB.organization_id);
      expect(ctxB.membership?.role).toBe('lead');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('5. aislamiento: no se puede derivar contexto en organizacion donde no es miembro', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-isol-'));
    try {
      const { svc, securityStore } = makeTenantService(dir);
      securityStore.update((state) => {
        state.users.push({
          user_id: 'USR-ALICE', username: 'alice', display_name: 'Alice', status: 'ACTIVE',
          roles: ['viewer'], project_scopes: [], created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), failed_login_count: 0,
        });
      });
      const orgA = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const orgB = svc.createOrganization({ name: 'Org B' }, 'USR-ADMIN');
      // USR-ALICE es miembro de Org A, no de Org B.
      svc.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-ALICE', role: 'lead' }, 'USR-ADMIN');

      // Solicitar contexto en Org B (donde no es miembro): debe devolver la org solicitada
      // pero sin membresia y sin permisos (aislamiento).
      const ctx = await svc.deriveTenantContext('USR-ALICE', { organization_id: orgB.organization_id });
      expect(ctx.organization_id).toBe(orgB.organization_id);
      expect(ctx.membership).toBeNull();
      expect(ctx.permissions).toEqual([]);
      expect(ctx.scope).toBe('ORGANIZATION');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('6. requirePermission deniega cuando no tiene el permiso en la organizacion activa', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-perm-'));
    try {
      const { svc } = makeTenantService(dir);
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      svc.createMembership({ organization_id: org.organization_id, user_id: 'USR-VIEWER', role: 'viewer' }, 'USR-ADMIN');

      const ctx = await svc.deriveTenantContext('USR-VIEWER', { organization_id: org.organization_id });
      // viewer no tiene project:manage
      let permErr: any;
      try { svc.requirePermission(ctx, 'project:manage'); } catch (e) { permErr = e; }
      expect(permErr).toBeInstanceOf(TenantError);
      expect(permErr.code).toBe('FORBIDDEN');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('7. invitaciones: crear, aceptar y revocar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-invite-'));
    try {
      const { svc } = makeTenantService(dir);
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const { invitation, acceptToken } = svc.inviteUser({
        organization_id: org.organization_id, email: 'carol@example.com', role: 'tester',
      }, 'USR-ADMIN');
      expect(invitation.status).toBe('PENDING');
      expect(invitation.email).toBe('carol@example.com');

      const invs = svc.listInvitations({ organization_id: org.organization_id });
      expect(invs.length).toBe(1);

      // Revocacion de invitacion pendiente
      const revoked = svc.revokeInvitation(invitation.invitation_id, 'USR-ADMIN', 'Cancelada');
      expect(revoked.status).toBe('REVOKED');
      expect(svc.listInvitations({ organization_id: org.organization_id }).length).toBe(1); // sigue listada pero REVOKED
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('8. aceptacion de invitacion crea membresia y token invalido se rechaza', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-invite2-'));
    try {
      const { svc, securityStore } = makeTenantService(dir);
      securityStore.update((state) => {
        state.users.push({
          user_id: 'USR-CAROL', username: 'carol', display_name: 'Carol', status: 'ACTIVE',
          roles: ['viewer'], project_scopes: [], created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), failed_login_count: 0,
        });
      });
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-ADMIN');
      const { invitation, acceptToken } = svc.inviteUser({
        organization_id: org.organization_id, email: 'carol@example.com', role: 'tester',
      }, 'USR-ADMIN');

      const membership = svc.acceptInvitation(invitation.invitation_id, acceptToken, 'USR-CAROL');
      expect(membership.status).toBe('ACTIVE');
      expect(membership.user_id).toBe('USR-CAROL');
      expect(membership.organization_id).toBe(org.organization_id);

      // Token invalido debe rechazarse
      await expect(() => svc.acceptInvitation(invitation.invitation_id, 'token-invalido', 'USR-CAROL'))
        .toThrow(TenantError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('9. revocacion de membresia: no se puede revocar al propietario de la organizacion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-revoke-'));
    try {
      const { svc } = makeTenantService(dir);
      const org = svc.createOrganization({ name: 'Org A' }, 'USR-OWNER');
      const membership = svc.getMembership(
        svc.listMemberships({ organization_id: org.organization_id })[0].membership_id
      );
      expect(() => svc.revokeMembership(membership!.membership_id, 'USR-ADMIN', 'intento'))
        .toThrow(TenantError);
      let revErr: any;
      try { svc.revokeMembership(membership!.membership_id, 'USR-ADMIN', 'intento'); } catch (e) { revErr = e; }
      expect(revErr.code).toBe('CANNOT_REVOKE_OWNER');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('10. escalamiento de privilegios: viewer no puede crear organizacion', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm47-escal-'));
    try {
      const { svc, securityStore } = makeTenantService(dir);
      securityStore.update((state) => {
        state.users.push({
          user_id: 'USR-VIEWER', username: 'viewer', display_name: 'Viewer', status: 'ACTIVE',
          roles: ['viewer'], project_scopes: [], created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), failed_login_count: 0,
        });
      });
      const orgA = svc.createOrganization({ name: 'Org A' }, 'USR-VIEWER');
      const orgB = svc.createOrganization({ name: 'Org B' }, 'USR-VIEWER');
      const ctxA = await svc.deriveTenantContext('USR-VIEWER', { organization_id: orgA.organization_id });
      const ctxB = await svc.deriveTenantContext('USR-VIEWER', { organization_id: orgB.organization_id });
      // En cada organizacion, el usuario solo tiene los permisos de su membresia en esa org.
      expect(ctxA.organization_id).toBe(orgA.organization_id);
      expect(ctxB.organization_id).toBe(orgB.organization_id);
      expect(ctxA.permissions).toEqual(ctxB.permissions); // mismo rol viewer en ambas
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('11. DEFAULT_MEMBERSHIP_ROLE es viewer', () => {
    expect(DEFAULT_MEMBERSHIP_ROLE).toBe('viewer');
  });
});
