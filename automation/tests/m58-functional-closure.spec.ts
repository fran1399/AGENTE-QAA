/**
 * M-58 - Cierre funcional: organizaciones (503/401 -> auth + RBAC real),
 * persistencia/aislamiento del Asistente, contexto conversacional y registro
 * de integraciones cableado con autenticacion.
 *
 * Todo se ejecuta contra QaApiServer real con stores temporales. No se usan
 * mocks de red. Las integraciones externas se validan como NOT_VERIFIED cuando
 * no hay credenciales configuradas (nunca se declaran operativas).
 */
import { test, expect } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hashApiToken } from '../api/api-auth.js';
import { QaApiServer } from '../api/api-server.js';
import { QaApiServices } from '../api/api-services.js';
import type { ApiKeyConfig, ApiProjectConfig, ApiServerConfig } from '../api/api-contracts.js';
import { SecurityStore } from '../security/security-store.js';
import { TenantStore } from '../security/tenant-store.js';
import { SecurityService } from '../security/security-service.js';
import { TenantService } from '../security/multitenant-service.js';
import { IntegrationManager } from '../integrations/integration-manager.js';
import { EnterpriseIntegrationService } from '../integrations/enterprise/enterprise-service.js';
import { IntegrationRegistry } from '../integrations/integration-registry.js';
import { CommercialService, CommercialStore } from '../commercial/commercial-service.js';
import { SandboxBillingProvider } from '../commercial/commercial-billing.js';
import { AssistantConversationStore, AssistantConversationError } from '../assistant/assistant-conversations.js';
import { AgentRuntimeTaskExecutor } from '../agents/agent-runtime-executor.js';
import type { AgentRuntimeService } from '../agents/agent-runtime.js';

const TOKENS = {
  ownerA: 'm58-owner-a-token',
  aliceA: 'm58-alice-a-token',
  carolA: 'm58-carol-a-token',
  leadA: 'm58-lead-a-token',
  newA: 'm58-new-a-token',
  ownerB: 'm58-owner-b-token',
  bobB: 'm58-bob-b-token',
};

function makeKey(keyId: string, token: string, userId: string, roles: ApiKeyConfig['roles'], projects: string[]) {
  const now = new Date().toISOString();
  return {
    key_id: keyId, user_id: userId, name: `${keyId}-key`, token_sha256: hashApiToken(token),
    roles, projects, created_at: now, created_by: userId,
  };
}

async function makeHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'm58-closure-'));
  const securityRoot = join(dir, 'security');
  const securityStore = new SecurityStore(securityRoot);
  const tenantStore = new TenantStore(securityRoot);
  const security = new SecurityService({ rootDir: securityRoot, repoRoot: dir, bootstrapKeys: [], knownProjects: ['PROJ-A', 'PROJ-B'] });
  const tenants = new TenantService({ tenantStore, securityStore });

  const users: Array<{ id: string; username: string; roles: ApiKeyConfig['roles'] }> = [
    { id: 'USR-OWNER-A', username: 'owner-a', roles: ['tester'] },
    { id: 'USR-ALICE-A', username: 'alice-a', roles: ['tester'] },
    { id: 'USR-CAROL-A', username: 'carol-a', roles: ['viewer'] },
    { id: 'USR-LEAD-A', username: 'lead-a', roles: ['tester'] },
    { id: 'USR-NEW-A', username: 'new-a', roles: ['tester'] },
    { id: 'USR-OWNER-B', username: 'owner-b', roles: ['tester'] },
    { id: 'USR-BOB-B', username: 'bob-b', roles: ['tester'] },
  ];
  const now = new Date().toISOString();
  securityStore.update((state) => {
    for (const user of users) {
      state.users.push({
        user_id: user.id, username: user.username, display_name: user.username, status: 'ACTIVE',
        roles: user.roles, project_scopes: [], created_at: now, updated_at: now, failed_login_count: 0,
      });
    }
    state.api_keys.push(
      makeKey('KEY-OWNER-A', TOKENS.ownerA, 'USR-OWNER-A', ['tester'], ['PROJ-A']),
      makeKey('KEY-ALICE-A', TOKENS.aliceA, 'USR-ALICE-A', ['tester'], ['PROJ-A']),
      makeKey('KEY-CAROL-A', TOKENS.carolA, 'USR-CAROL-A', ['viewer'], ['PROJ-A']),
      makeKey('KEY-LEAD-A', TOKENS.leadA, 'USR-LEAD-A', ['tester'], ['PROJ-A']),
      makeKey('KEY-NEW-A', TOKENS.newA, 'USR-NEW-A', ['tester'], ['PROJ-A']),
      makeKey('KEY-OWNER-B', TOKENS.ownerB, 'USR-OWNER-B', ['tester'], ['PROJ-B']),
      makeKey('KEY-BOB-B', TOKENS.bobB, 'USR-BOB-B', ['tester'], ['PROJ-B']),
    );
  });

  const orgA = tenants.createOrganization({ name: 'Org A M58' }, 'USR-OWNER-A');
  const orgB = tenants.createOrganization({ name: 'Org B M58' }, 'USR-OWNER-B');
  tenants.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-ALICE-A', role: 'tester' }, 'USR-OWNER-A');
  tenants.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-CAROL-A', role: 'viewer' }, 'USR-OWNER-A');
  tenants.createMembership({ organization_id: orgA.organization_id, user_id: 'USR-LEAD-A', role: 'lead' }, 'USR-OWNER-A');
  tenants.createMembership({ organization_id: orgB.organization_id, user_id: 'USR-BOB-B', role: 'tester' }, 'USR-OWNER-B');

  const projects: ApiProjectConfig[] = [
    {
      project_id: 'PROJ-A', name: 'Proyecto A M58', repository: 'local/a', data_root: join(dir, 'data', 'PROJ-A'),
      pipeline_project_id: 'PROJ-A', suite_ids: [], organization_id: orgA.organization_id, authorized_approvers: ['USR-OWNER-A'],
    },
    {
      project_id: 'PROJ-B', name: 'Proyecto B M58', repository: 'local/b', data_root: join(dir, 'data', 'PROJ-B'),
      pipeline_project_id: 'PROJ-B', suite_ids: [], organization_id: orgB.organization_id, authorized_approvers: ['USR-OWNER-B'],
    },
  ];
  const config: ApiServerConfig = {
    host: '127.0.0.1', port: 0, api_version: 'v1', repo_root: dir, root_dir: join(dir, 'api'),
    projects, auth: { keys: [] }, rate_limit: { window_ms: 60_000, max_requests: 1000 }, max_body_bytes: 1_000_000,
  };
  const services = new QaApiServices({ repoRoot: dir, rootDir: config.root_dir, projects });
  const integrations = new IntegrationManager({ rootDir: join(dir, 'integrations'), persist: false });
  const enterpriseFor = (projectId: string) => new EnterpriseIntegrationService({
    rootDir: join(dir, 'enterprise', projectId), projectId, repoRoot: dir, integrations,
  });
  const integrationRegistry = new IntegrationRegistry({
    enterprise: enterpriseFor('PROJ-A'), resolveEnterprise: enterpriseFor, security,
  });
  const commercialStore = new CommercialStore(securityRoot);
  const commercialService = new CommercialService({ store: commercialStore, tenantStore, securityStore });
  const sandboxBillingProvider = new SandboxBillingProvider(commercialService);
  const server = new QaApiServer({
    config, services, security, tenantService: tenants, integrationRegistry,
    commercialService, sandboxBillingProvider,
  });
  const address = await server.start();
  return {
    dir, orgA, orgB, tenants, server, baseUrl: address.base_url, config,
    cleanup: async () => { await server.stop(); rmSync(dir, { recursive: true, force: true }); },
  };
}

async function call(
  baseUrl: string,
  method: 'GET' | 'POST',
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; data: any; error: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, data: json?.data, error: json?.error };
}

test.describe('M-58 Organizaciones: autenticacion, autorizacion y aislamiento', () => {
  test('1. rutas de organizaciones exigen autenticacion real (sin 503 ni auth:false)', async () => {
    const h = await makeHarness();
    try {
      for (const [method, path, body] of [
        ['GET', '/api/v1/organizations', undefined],
        ['POST', '/api/v1/organizations', { name: 'Sin auth' }],
        ['GET', `/api/v1/organizations/${h.orgA.organization_id}`, undefined],
        ['GET', `/api/v1/organizations/${h.orgA.organization_id}/memberships`, undefined],
        ['POST', `/api/v1/organizations/${h.orgA.organization_id}/memberships`, { user_id: 'USR-BOB-B', role: 'tester' }],
        ['GET', `/api/v1/organizations/${h.orgA.organization_id}/teams`, undefined],
        ['GET', `/api/v1/organizations/${h.orgA.organization_id}/invitations`, undefined],
        ['POST', `/api/v1/organizations/${h.orgA.organization_id}/invitations`, { email: 'x@example.com', role: 'tester' }],
        ['POST', `/api/v1/invitations/INV-x/accept`, { token: 'x' }],
        ['GET', `/api/v1/commercial/organizations/${h.orgA.organization_id}/plan`, undefined],
        ['GET', `/api/v1/commercial/organizations/${h.orgA.organization_id}/entitlements`, undefined],
        ['GET', `/api/v1/commercial/organizations/${h.orgA.organization_id}/subscription`, undefined],
        ['POST', `/api/v1/commercial/organizations/${h.orgA.organization_id}/subscription`, { planId: 'free' }],
        ['GET', `/api/v1/commercial/organizations/${h.orgA.organization_id}/invoices`, undefined],
      ] as Array<[('GET' | 'POST'), string, unknown]>) {
        const res = await call(h.baseUrl, method, path, undefined, body);
        expect(res.status, `${method} ${path}`).toBe(401);
        expect(res.error?.code, `${method} ${path}`).toBe('UNAUTHENTICATED');
      }
    } finally {
      await h.cleanup();
    }
  });

  test('2. aislamiento entre organizaciones y permisos de gestion (memberships/teams)', async () => {
    const h = await makeHarness();
    try {
      const orgA = h.orgA.organization_id;
      const orgB = h.orgB.organization_id;

      const ownList = await call(h.baseUrl, 'GET', '/api/v1/organizations', TOKENS.aliceA);
      expect(ownList.status).toBe(200);
      expect(ownList.data.organizations.map((o: any) => o.organization_id)).toEqual([orgA]);

      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgB}`, TOKENS.aliceA)).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgB}/memberships`, TOKENS.aliceA)).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgB}/teams`, TOKENS.aliceA)).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgA}/memberships`, TOKENS.aliceA)).status).toBe(200);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgA}/teams`, TOKENS.aliceA)).status).toBe(200);

      // Un miembro tester no puede gestionar miembros/equipos.
      const testerAdd = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/memberships`, TOKENS.aliceA, { user_id: 'USR-BOB-B', role: 'tester' });
      expect(testerAdd.status).toBe(403);
      const testerTeam = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/teams`, TOKENS.aliceA, { name: 'Equipo no autorizado' });
      expect(testerTeam.status).toBe(403);

      // Lead no puede asignar admin (evita escalada); owner si.
      const leadAdmin = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/memberships`, TOKENS.leadA, { user_id: 'USR-NEW-A', role: 'admin' });
      expect(leadAdmin.status).toBe(403);
      const leadTester = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/memberships`, TOKENS.leadA, { user_id: 'USR-NEW-A', role: 'tester' });
      expect(leadTester.status).toBe(201);
      const ownerAdmin = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/memberships`, TOKENS.ownerA, { user_id: 'USR-BOB-B', role: 'admin' });
      expect(ownerAdmin.status).toBe(201);
      const invalidRole = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/memberships`, TOKENS.ownerA, { user_id: 'USR-CAROL-A', role: 'superadmin' });
      expect(invalidRole.status).toBe(400);

      const team = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/teams`, TOKENS.ownerA, { name: 'Equipo QA M58' });
      expect(team.status).toBe(201);
      const badAdmin = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/teams`, TOKENS.ownerA, { name: 'Equipo invalido', admin_user_id: 'USR-NO-EXISTE' });
      expect(badAdmin.status).toBe(400);

      // Proyecto de otra organizacion sigue bloqueado (403), propio permitido (200).
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-B', TOKENS.aliceA)).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A', TOKENS.aliceA)).status).toBe(200);
    } finally {
      await h.cleanup();
    }
  });

  test('3. invitaciones: gestion autorizada, sin exponer token y aceptacion real', async () => {
    const h = await makeHarness();
    try {
      const orgA = h.orgA.organization_id;
      const orgB = h.orgB.organization_id;

      expect((await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/invitations`, TOKENS.aliceA, { email: 'x@example.com', role: 'tester' })).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgA}/invitations`, TOKENS.aliceA)).status).toBe(403);
      expect((await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/invitations`, TOKENS.ownerA, { email: 'invalido', role: 'tester' })).status).toBe(400);
      expect((await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/invitations`, TOKENS.leadA, { email: 'admin@example.com', role: 'admin' })).status).toBe(403);

      const created = await call(h.baseUrl, 'POST', `/api/v1/organizations/${orgA}/invitations`, TOKENS.ownerA, { email: 'invitado@example.com', role: 'tester' });
      expect(created.status).toBe(201);
      expect(created.data.invitation.status).toBe('PENDING');
      expect(JSON.stringify(created.data)).not.toMatch(/accept_token|acceptToken/);
      expect(created.data.delivery?.status).toBe('NOT_CONFIGURED');

      const invId = created.data.invitation.invitation_id;
      const listed = await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgA}/invitations`, TOKENS.ownerA);
      expect(listed.status).toBe(200);
      expect(listed.data.invitations.some((inv: any) => inv.invitation_id === invId)).toBe(true);
      expect((await call(h.baseUrl, 'GET', `/api/v1/organizations/${orgA}/invitations`, TOKENS.bobB)).status).toBe(403);
      expect((await call(h.baseUrl, 'POST', `/api/v1/invitations/${invId}/revoke`, TOKENS.ownerB, {})).status).toBe(403);
      const revoked = await call(h.baseUrl, 'POST', `/api/v1/invitations/${invId}/revoke`, TOKENS.ownerA, { reason: 'prueba M58' });
      expect(revoked.status).toBe(200);
      expect(revoked.data.status).toBe('REVOKED');

      // Aceptacion con token real generado por el servicio (flujo out-of-band).
      const direct = h.tenants.inviteUser({ organization_id: orgB, email: 'nuevo@example.com', role: 'tester' }, 'USR-OWNER-B');
      const accepted = await call(h.baseUrl, 'POST', `/api/v1/invitations/${direct.invitation.invitation_id}/accept`, TOKENS.newA, { token: direct.acceptToken });
      expect(accepted.status).toBe(201);
      expect(accepted.data.user_id).toBe('USR-NEW-A');
      expect(accepted.data.status).toBe('ACTIVE');
      const badToken = h.tenants.inviteUser({ organization_id: orgA, email: 'otro@example.com', role: 'viewer' }, 'USR-OWNER-A');
      expect((await call(h.baseUrl, 'POST', `/api/v1/invitations/${badToken.invitation.invitation_id}/accept`, TOKENS.newA, { token: 'token-falso' })).status).toBe(403);
    } finally {
      await h.cleanup();
    }
  });

  test('4. comerciales por organizacion: lectura de miembro y mutacion solo owner/admin/lead', async () => {
    const h = await makeHarness();
    try {
      const orgA = h.orgA.organization_id;
      expect((await call(h.baseUrl, 'GET', `/api/v1/commercial/organizations/${orgA}/entitlements`, TOKENS.bobB)).status).toBe(403);
      expect((await call(h.baseUrl, 'GET', `/api/v1/commercial/organizations/${orgA}/entitlements`, TOKENS.aliceA)).status).toBe(200);
      const testerSub = await call(h.baseUrl, 'POST', `/api/v1/commercial/organizations/${orgA}/subscription`, TOKENS.aliceA, { planId: 'free' });
      expect(testerSub.status).toBe(403);
      const ownerSub = await call(h.baseUrl, 'POST', `/api/v1/commercial/organizations/${orgA}/subscription`, TOKENS.ownerA, { planId: 'free' });
      expect(ownerSub.status).toBe(201);
      expect((await call(h.baseUrl, 'GET', `/api/v1/commercial/organizations/${orgA}/invoices`, TOKENS.aliceA)).status).toBe(200);
      expect((await call(h.baseUrl, 'GET', `/api/v1/commercial/organizations/${orgA}/invoices`, TOKENS.bobB)).status).toBe(403);
    } finally {
      await h.cleanup();
    }
  });
});

test.describe('M-58 Asistente IA: persistencia, continuidad y aislamiento', () => {
  test('5. conversaciones persistentes por usuario/tenant con contexto de pedidos previos', async () => {
    const h = await makeHarness();
    try {
      const base = '/api/v1/projects/PROJ-A/assistant/conversations';
      const conv = await call(h.baseUrl, 'POST', base, TOKENS.aliceA, {});
      expect(conv.status).toBe(201);
      const convId = conv.data.conversation_id;
      expect(convId).toMatch(/^CONV-/);
      expect(conv.data.organization_id).toBe(h.orgA.organization_id);

      const first = await call(h.baseUrl, 'POST', `${base}/${convId}/messages`, TOKENS.aliceA, { role: 'user', text: 'Primer pedido de la conversación' });
      expect(first.status).toBe(201);
      expect(first.data.context.previous_requests).toEqual([]);
      const second = await call(h.baseUrl, 'POST', `${base}/${convId}/messages`, TOKENS.aliceA, { role: 'user', text: 'Segundo pedido con contexto' });
      expect(second.status).toBe(201);
      expect(second.data.context.previous_requests).toEqual(['Primer pedido de la conversación']);
      expect(second.data.context.conversation_id).toBe(convId);

      const assistant = await call(h.baseUrl, 'POST', `${base}/${convId}/messages`, TOKENS.aliceA, { role: 'assistant', text: 'Procesando tu pedido...', status: 'processing', target_label: 'Asignación automática' });
      expect(assistant.status).toBe(201);
      const messageId = assistant.data.message.message_id;
      const updated = await call(h.baseUrl, 'POST', `${base}/${convId}/messages/${messageId}`, TOKENS.aliceA, { status: 'done', job_kind: 'mission', job_id: 'MIS-TEST-1' });
      expect(updated.status).toBe(200);
      expect(updated.data.status).toBe('done');
      expect(updated.data.job_kind).toBe('mission');
      expect(updated.data.job_id).toBe('MIS-TEST-1');
      expect((await call(h.baseUrl, 'POST', `${base}/${convId}/messages/${messageId}`, TOKENS.aliceA, { status: 'raro' })).status).toBe(400);
      expect((await call(h.baseUrl, 'POST', `${base}/${convId}/messages/${messageId}`, TOKENS.aliceA, { job_kind: 'mission' })).status).toBe(400);
      expect((await call(h.baseUrl, 'POST', `${base}/${convId}/messages`, TOKENS.aliceA, { role: 'user', text: 'x', status: 'processing' })).status).toBe(400);

      // Lista y recuperacion propias.
      const list = await call(h.baseUrl, 'GET', base, TOKENS.aliceA);
      expect(list.status).toBe(200);
      expect(list.data.conversations).toHaveLength(1);
      expect(list.data.conversations[0].message_count).toBe(3);
      const got = await call(h.baseUrl, 'GET', `${base}/${convId}`, TOKENS.aliceA);
      expect(got.status).toBe(200);
      expect(got.data.messages).toHaveLength(3);
      expect(got.data.messages[2].job_id).toBe('MIS-TEST-1');

      // Persistencia real en disco (JSON por proyecto).
      const file = join(h.dir, 'data', 'PROJ-A', 'assistant', 'conversations.json');
      expect(existsSync(file)).toBe(true);
      const persisted = JSON.parse(readFileSync(file, 'utf8'));
      expect(persisted.conversations[0].conversation_id).toBe(convId);
      const reloaded = new AssistantConversationStore({ rootDir: join(h.dir, 'data', 'PROJ-A', 'assistant') });
      const scope = { project_id: 'PROJ-A', organization_id: h.orgA.organization_id, user_id: 'USR-ALICE-A' };
      expect(reloaded.get(scope, convId).messages).toHaveLength(3);

      // Aislamiento por usuario: Carol (misma org y proyecto) no ve la conversacion.
      const carolList = await call(h.baseUrl, 'GET', base, TOKENS.carolA);
      expect(carolList.status).toBe(200);
      expect(carolList.data.conversations).toEqual([]);
      expect((await call(h.baseUrl, 'GET', `${base}/${convId}`, TOKENS.carolA)).status).toBe(404);
      expect((await call(h.baseUrl, 'POST', `${base}/${convId}/messages`, TOKENS.carolA, { role: 'user', text: 'intrusión' })).status).toBe(404);
      expect((await call(h.baseUrl, 'POST', `${base}/${convId}/messages/${messageId}`, TOKENS.carolA, { status: 'error' })).status).toBe(404);

      // Aislamiento por organizacion/proyecto: Bob (Org B) no accede ni al proyecto A ni a la conversacion.
      expect((await call(h.baseUrl, 'GET', base, TOKENS.bobB)).status).toBe(403);
      const bobConv = await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-B/assistant/conversations', TOKENS.bobB);
      expect(bobConv.status).toBe(200);
      expect(bobConv.data.conversations).toEqual([]);
      expect((await call(h.baseUrl, 'GET', `/api/v1/projects/PROJ-B/assistant/conversations/${convId}`, TOKENS.bobB)).status).toBe(404);

      // Nueva conversacion + titulo automatico desde el primer mensaje.
      const conv2 = await call(h.baseUrl, 'POST', base, TOKENS.aliceA, {});
      expect(conv2.status).toBe(201);
      expect(conv2.data.conversation_id).not.toBe(convId);
      await call(h.baseUrl, 'POST', `${base}/${conv2.data.conversation_id}/messages`, TOKENS.aliceA, { role: 'user', text: 'Título automático de prueba' });
      const got2 = await call(h.baseUrl, 'GET', `${base}/${conv2.data.conversation_id}`, TOKENS.aliceA);
      expect(got2.data.title).toBe('Título automático de prueba');

      // El contexto de la conversacion viaja a la mision real.
      const mission = await call(h.baseUrl, 'POST', '/api/v1/projects/PROJ-A/missions', TOKENS.aliceA, {
        objective: 'Misión con contexto conversacional M58',
        priority: 'MEDIUM',
        context: { source: 'assistant', requested_from: 'dashboard', conversation_id: convId, previous_requests: second.data.context.previous_requests },
      });
      expect(mission.status).toBe(201);
      const missionDetail = await call(h.baseUrl, 'GET', `/api/v1/projects/PROJ-A/missions/${mission.data.mission_id}`, TOKENS.aliceA);
      expect(missionDetail.status).toBe(200);
      expect(missionDetail.data.context?.conversation_id).toBe(convId);
      expect(missionDetail.data.context?.source).toBe('assistant');
      expect(missionDetail.data.context?.previous_requests).toEqual(['Primer pedido de la conversación']);
    } finally {
      await h.cleanup();
    }
  });

  test('6. store del Asistente no sobrescribe un historial corrupto', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm58-assistant-store-'));
    try {
      const store = new AssistantConversationStore({ rootDir: dir });
      const scope = { project_id: 'PROJ-X', organization_id: null, user_id: 'USR-X' };
      const conv = store.create(scope, { title: 'Conversacion M58' });
      store.appendMessage(scope, conv.conversation_id, { role: 'user', text: 'hola' });
      const file = join(dir, 'conversations.json');
      writeFileSync(file, '{ corrupto', 'utf8');
      expect(() => store.list(scope)).toThrow(AssistantConversationError);
      expect(readFileSync(file, 'utf8')).toBe('{ corrupto');
      // Otro usuario del mismo ambito tampoco puede leer una conversacion ajena.
      const otherDir = mkdtempSync(join(tmpdir(), 'm58-assistant-scope-'));
      try {
        const otherStore = new AssistantConversationStore({ rootDir: otherDir });
        const own = otherStore.create(scope, {});
        expect(() => otherStore.get({ ...scope, user_id: 'USR-OTRO' }, own.conversation_id)).toThrow(AssistantConversationError);
        expect(() => otherStore.get({ ...scope, organization_id: 'ORG-OTRA' }, own.conversation_id)).toThrow(AssistantConversationError);
      } finally {
        rmSync(otherDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe('M-58 Contexto conversacional hacia subagentes', () => {
  test('8. el executor incluye los pedidos previos de la conversacion en el prompt del subagente', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'm58-executor-context-'));
    try {
      let capturedPrompt = '';
      const runtime = {
        start(input: { prompt: string }) {
          capturedPrompt = input.prompt;
          return { task_id: 'AGT-CTX-1', agent_id: 'qa-lead', state: 'COMPLETED' };
        },
        async waitFor() {
          return {
            task_id: 'AGT-CTX-1', agent_id: 'qa-lead', state: 'COMPLETED', output_text: JSON.stringify({
              summary: 'ok', findings: [], evidence: [], confidence: 'MEDIUM', blocked: false,
            }), error: null, exit_code: 0, duration_ms: 10, session_id: 'ses-ctx',
          };
        },
      } as unknown as AgentRuntimeService;
      const executor = new AgentRuntimeTaskExecutor(runtime, { evidenceDir: join(dir, 'runtime-evidence'), actor: 'USR-TEST' });
      const priorEvidence = join(dir, 'dep-evidence.json');
      writeFileSync(priorEvidence, JSON.stringify({
        agent_id: 'test-designer',
        output_redacted: '{"summary":"Diseno previo","findings":["Hallazgo de diseno previo TC-01"]}',
      }), 'utf8');
      const mission = {
        mission_id: 'MIS-CTX-1', project_id: 'PROJ-A', objective: 'Revisar calidad',
        context: { source: 'assistant', conversation_id: 'CONV-CTX', previous_requests: ['Pedido previo uno', 'Pedido previo dos'] },
        plan: {
          tasks: [{ task_id: 't-0', objective: 'Disenar', status: 'COMPLETED' }],
          dependencies: [], created_at: new Date().toISOString(),
        },
        results: {
          't-0': {
            status: 'SUCCESS', observed: 'Diseno previo completado',
            evidence: [{ evidence_id: 'EV-0', type: 'LOG', path_or_reference: priorEvidence, summary: 'Runtime', exists_on_disk: true, produced_by_execution: true }],
          },
        },
      } as any;
      const task = {
        task_id: 't-1', mission_id: 'MIS-CTX-1', objective: 'Analizar contexto', work_type: 'COORDINATION',
        status: 'PENDING', assigned_agent: { agent_id: 'qa-lead' }, inputs: {}, expected_results: [],
        acceptance_criteria: [], required_evidence: ['LOG'], execution_limit_ms: 300_000,
        max_attempts: 1, attempts: 0, depends_on: ['t-0'], resource_locks: [], sensitive_action: null,
      } as any;
      const result = await executor.execute(task, mission);
      expect(result.status).toBe('SUCCESS');
      expect(capturedPrompt).toContain('Contexto conversacional previo del usuario');
      expect(capturedPrompt).toContain('Pedido previo uno');
      expect(capturedPrompt).toContain('Pedido previo dos');
      expect(capturedPrompt).toContain('prior_agent_output');
      expect(capturedPrompt).toContain('Hallazgo de diseno previo TC-01');
      expect(capturedPrompt).toContain('UNICAMENTE con el JSON del contrato');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe('M-58 Integraciones: registro cableado, auth y estado honesto', () => {
  test('7. catalogo/estado requieren auth y acceso al proyecto; sin credenciales queda NOT_VERIFIED', async () => {
    const h = await makeHarness();
    try {
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/catalog')).status).toBe(401);
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/catalog', TOKENS.aliceA)).status).toBe(200);
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/catalog', TOKENS.bobB)).status).toBe(403);

      const catalog = await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/catalog', TOKENS.aliceA);
      const ids = catalog.data.map((item: any) => item.adapter_id);
      expect(ids).toContain('jira-xray');
      expect(ids).toContain('gitlab');
      expect(ids).toContain('cloudwatch');
      expect(catalog.data.length).toBe(10);

      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/jira-xray/status')).status).toBe(401);
      expect((await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/jira-xray/status', TOKENS.bobB)).status).toBe(403);
      const status = await call(h.baseUrl, 'GET', '/api/v1/projects/PROJ-A/integrations/jira-xray/status', TOKENS.aliceA);
      expect(status.status).toBe(200);
      expect(status.data.connector_id).toBe('jira-xray');
      expect(status.data.configuration).toBe('INCOMPLETE');
      expect(status.data.authentication).toBe('NOT_VERIFIED');
      expect(status.data.connectivity).toBe('NOT_TESTED');
      expect(status.data.m25_state).toBe('NOT_CONFIGURED');

      // Operacion inexistente: error de contrato mapeado a 404 (no 500).
      const missing = await call(h.baseUrl, 'POST', '/api/v1/projects/PROJ-A/integrations/jira-xray/execute', TOKENS.aliceA, { operation_id: 'operacion_inexistente' });
      expect(missing.status).toBe(404);
      expect(missing.error?.code).toBe('NOT_FOUND');
      // Escritura sin aprobacion humana: 403.
      const write = await call(h.baseUrl, 'POST', '/api/v1/projects/PROJ-A/integrations/jira-xray/execute', TOKENS.aliceA, { operation_id: 'jira.create_issue' });
      expect([403, 404]).toContain(write.status);
    } finally {
      await h.cleanup();
    }
  });
});
