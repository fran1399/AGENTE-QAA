/**
 * M-34 - Identidad, RBAC, sesiones, API keys, politicas, aprobaciones y auditoria.
 *
 * Usa M-31 real con el SecurityService habilitado sobre stores temporales.
 */
import { test, expect } from '@playwright/test';

import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
const PASSWORD = 'Password-12345';
const APPROVAL_RULES = { approval_required_for: ['policies:manage'] };
const APPROVAL_REASON = 'segundo cambio requiere aprobacion';

let harness: M31Harness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

test.beforeEach(async () => {
  harness = await createM31Harness('m34', { enableSecurity: true });
});

test.afterEach(async () => {
  if (harness) await harness.cleanup();
});

async function createUser(
  h: M31Harness,
  overrides: Record<string, unknown> = {},
): Promise<Record<string, any>> {
  const res = await api(h, 'POST', `${V1}/admin/users`, {
    token: h.tokens.admin,
    body: {
      username: 'usuario.m34',
      display_name: 'Usuario M34',
      password: PASSWORD,
      roles: ['tester'],
      project_scopes: ['PROJ-API'],
      ...overrides,
    },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

async function loginSession(
  h: M31Harness,
  username: string,
  password = PASSWORD,
): Promise<Record<string, any>> {
  const res = await api(h, 'POST', `${V1}/auth/login`, { body: { username, password } });
  expect(res.status, res.text).toBe(200);
  return res.json.data;
}

async function createApiKey(
  h: M31Harness,
  userId: string,
  overrides: Record<string, unknown> = {},
): Promise<{ key: Record<string, any>; secret: string }> {
  const res = await api(h, 'POST', `${V1}/admin/api-keys`, {
    token: h.tokens.admin,
    body: { user_id: userId, name: 'clave-m34', ...overrides },
  });
  expect(res.status, res.text).toBe(201);
  return res.json.data;
}

test('1. autenticacion correcta con usuario/password y sesion Bearer', async () => {
  const user = await createUser(harness);
  const session = await loginSession(harness, user.username);
  expect(session.token).toMatch(/^qaa_sess_/);
  expect(session.expires_at).toBeTruthy();
  const me = await api(harness, 'GET', `${V1}/me`, { token: session.token });
  expect(me.status).toBe(200);
  expect(me.json.data.user_id).toBe(user.user_id);
  expect(me.json.data.auth_type).toBe('SESSION');
  expect(me.json.data.session_id).toBe(session.session_id);
  expect(me.text).not.toContain(session.token);
});

test('2. autenticacion incorrecta no revela si el usuario existe', async () => {
  const user = await createUser(harness);
  const wrong = await api(harness, 'POST', `${V1}/auth/login`, { body: { username: user.username, password: 'incorrecta' } });
  const missing = await api(harness, 'POST', `${V1}/auth/login`, { body: { username: 'no.existe', password: 'incorrecta' } });
  expect(wrong.status).toBe(401);
  expect(missing.status).toBe(401);
  expect(wrong.json.error.message).toBe(missing.json.error.message);
});

test('3. sesion expirada devuelve 401', async () => {
  const user = await createUser(harness);
  const session = await loginSession(harness, user.username);
  harness.security!.store.update((state) => {
    const record = state.sessions.find((s) => s.session_id === session.session_id);
    record!.expires_at = '2000-01-01T00:00:00.000Z';
  });
  const res = await api(harness, 'GET', `${V1}/projects`, { token: session.token });
  expect(res.status).toBe(401);
  expect(res.json.error.message).toContain('expirada');
});

test('4. revocacion de sesion invalida el token', async () => {
  const user = await createUser(harness);
  const session = await loginSession(harness, user.username);
  const revoked = await api(harness, 'POST', `${V1}/auth/sessions/${session.session_id}/revoke`, {
    token: session.token,
    body: { reason: 'prueba de revocacion' },
  });
  expect(revoked.status).toBe(200);
  expect(revoked.json.data.status).toBe('REVOKED');
  const after = await api(harness, 'GET', `${V1}/projects`, { token: session.token });
  expect(after.status).toBe(401);
});

test('5. API key valida autentica y se lista sin secreto', async () => {
  const user = await createUser(harness);
  const { key, secret } = await createApiKey(harness, user.user_id);
  const me = await api(harness, 'GET', `${V1}/me`, { token: secret });
  expect(me.status).toBe(200);
  expect(me.json.data.auth_type).toBe('API_KEY');
  expect(me.json.data.key_id).toBe(key.key_id);
  const list = await api(harness, 'GET', `${V1}/admin/api-keys`, { token: harness.tokens.admin });
  expect(list.status).toBe(200);
  expect(list.text).not.toContain(secret);
  expect(list.text).not.toContain(harness.tokens.admin);
});

test('6. API key revocada deja de autenticar', async () => {
  const user = await createUser(harness);
  const { key, secret } = await createApiKey(harness, user.user_id);
  const revoked = await api(harness, 'POST', `${V1}/admin/api-keys/${key.key_id}/revoke`, {
    token: harness.tokens.admin,
    body: { reason: 'rotacion' },
  });
  expect(revoked.status).toBe(200);
  expect(revoked.json.data.revoked_at).toBeTruthy();
  const after = await api(harness, 'GET', `${V1}/projects`, { token: secret });
  expect(after.status).toBe(401);
});

async function createSecondAdmin(h: M31Harness): Promise<{ user: Record<string, any>; token: string }> {
  const user = await createUser(h, { username: 'admin.dos', display_name: 'Admin Dos', roles: ['admin'], project_scopes: '*' });
  const session = await loginSession(h, user.username);
  return { user, token: session.token as string };
}

async function defaultPolicy(h: M31Harness): Promise<Record<string, any>> {
  const res = await api(h, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: h.tokens.admin });
  expect(res.status).toBe(200);
  return (res.json.data as Array<Record<string, any>>).find((p) => p.scope === 'GLOBAL')!;
}

async function updatePolicy(
  h: M31Harness,
  rules: Record<string, unknown>,
  options: { token?: string; approvalId?: string; reason?: string; name?: string } = {},
): Promise<any> {
  const policy = await defaultPolicy(h);
  return await api(h, 'POST', `${V1}/admin/policies`, {
    token: options.token ?? h.tokens.admin,
    body: {
      policy_id: policy.policy_id,
      name: options.name ?? policy.name,
      scope: 'GLOBAL',
      rules,
      reason: options.reason ?? 'prueba M-34',
      ...(options.approvalId ? { approval_id: options.approvalId } : {}),
    },
  });
}

async function createPendingPolicyApproval(h: M31Harness): Promise<Record<string, any>> {
  const enable = await updatePolicy(h, APPROVAL_RULES, { reason: 'habilitar aprobacion de politicas' });
  expect(enable.status).toBe(200);
  const pending = await updatePolicy(h, APPROVAL_RULES, { reason: APPROVAL_REASON });
  expect(pending.status).toBe(202);
  expect(pending.json.data.approval_required).toBe(true);
  return pending.json.data.approval;
}

async function resolveApproval(h: M31Harness, approvalId: string, token: string, approved = true): Promise<any> {
  return await api(h, 'POST', `${V1}/admin/approvals/${approvalId}/resolve`, {
    token,
    body: { approved, reason: approved ? 'aprobado por segundo administrador' : 'rechazado por segundo administrador' },
  });
}

test('7. permisos por rol: viewer lee, no crea misiones', async () => {
  const viewer = await api(harness, 'GET', `${V1}/projects`, { token: harness.tokens.viewer });
  expect(viewer.status).toBe(200);
  const denied = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: harness.tokens.viewer,
    body: { objective: 'no autorizado' },
  });
  expect(denied.status).toBe(403);
});

test('8. permisos por proyecto: key scoped no accede a otro proyecto', async () => {
  const user = await createUser(harness, { username: 'scoped.user', roles: ['admin'], project_scopes: ['PROJ-API'] });
  const { secret } = await createApiKey(harness, user.user_id);
  const allowed = await api(harness, 'GET', `${V1}/projects/PROJ-API`, { token: secret });
  const denied = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER`, { token: secret });
  expect(allowed.status).toBe(200);
  expect(denied.status).toBe(403);
});

test('9. acceso cruzado administrativo: scoped admin no consulta otro proyecto', async () => {
  const user = await createUser(harness, { username: 'scoped.admin', roles: ['admin'], project_scopes: ['PROJ-API'] });
  const { secret } = await createApiKey(harness, user.user_id);
  const allowed = await api(harness, 'GET', `${V1}/admin/security?project_id=PROJ-API`, { token: secret });
  const denied = await api(harness, 'GET', `${V1}/admin/security?project_id=PROJ-OTHER`, { token: secret });
  expect(allowed.status).toBe(200);
  expect(denied.status).toBe(403);
});

test('10. denegacion por defecto: key sin roles no accede a proyectos', async () => {
  const user = await createUser(harness, { username: 'no.roles' });
  const { secret } = await createApiKey(harness, user.user_id, { roles: [] });
  const res = await api(harness, 'GET', `${V1}/projects`, { token: secret });
  expect(res.status).toBe(403);
});

test('11. escalamiento de privilegios: lead no administra usuarios ni roles', async () => {
  const user = await api(harness, 'POST', `${V1}/admin/users`, {
    token: harness.tokens.lead,
    body: { username: 'escalate.user', display_name: 'x', password: PASSWORD, roles: ['admin'], project_scopes: '*' },
  });
  expect(user.status).toBe(403);
  const role = await api(harness, 'POST', `${V1}/admin/roles/viewer/permissions`, {
    token: harness.tokens.lead,
    body: { permissions: ['users:manage'] },
  });
  expect(role.status).toBe(403);
});

test('12. modificacion real de roles afecta la autorizacion del servidor', async () => {
  const rolesRes = await api(harness, 'GET', `${V1}/admin/roles`, { token: harness.tokens.admin });
  const viewerRole = (rolesRes.json.data as Array<Record<string, any>>).find((r) => r.role === 'viewer')!;
  const updated = await api(harness, 'POST', `${V1}/admin/roles/viewer/permissions`, {
    token: harness.tokens.admin,
    body: { permissions: [...viewerRole.permissions, 'mission:create'] },
  });
  expect(updated.status).toBe(200);
  const mission = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: harness.tokens.viewer,
    body: { objective: 'Mision creada por viewer tras cambio de rol' },
  });
  expect(mission.status).toBe(201);
});

test('13. modificacion de politica se aplica a una operacion real', async () => {
  const updated = await updatePolicy(harness, { prohibited_actions: ['executions:run'] }, { reason: 'prohibir ejecucion en prueba' });
  expect(updated.status).toBe(200);
  const denied = await api(harness, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: harness.tokens.tester,
    body: { policy_id: 'POLICY-FULL', event_type: 'REGRESSION_REQUEST', requested_actions: ['RUN_FULL'] },
  });
  expect(denied.status).toBe(403);
  expect(denied.json.error.details.policy_id).toBe(updated.json.data.policy.policy_id);
});

test('14. solicitud de aprobacion administrativa cuando la politica la exige', async () => {
  const approval = await createPendingPolicyApproval(harness);
  expect(approval.approval_id).toMatch(/^APR-/);
  expect(approval.status).toBe('PENDING');
  expect(approval.operation).toBe('policies:manage');
  expect(approval.requested_by).toBe('api-admin');
  const list = await api(harness, 'GET', `${V1}/admin/approvals`, { token: harness.tokens.admin });
  expect(list.json.data.some((a: Record<string, unknown>) => a.approval_id === approval.approval_id)).toBe(true);
});
test('15. autoaprobacion prohibida por politica', async () => {
  const approval = await createPendingPolicyApproval(harness);
  const denied = await resolveApproval(harness, approval.approval_id, harness.tokens.admin);
  expect(denied.status).toBe(403);
  expect(denied.json.error.message).toContain('Autoaprobacion');
});

test('16. aprobacion valida habilita la operacion y no se reutiliza', async () => {
  const approval = await createPendingPolicyApproval(harness);
  const second = await createSecondAdmin(harness);
  const resolved = await resolveApproval(harness, approval.approval_id, second.token);
  expect(resolved.status).toBe(200);
  expect(resolved.json.data.status).toBe('APPROVED');
  const applied = await updatePolicy(harness, APPROVAL_RULES, { reason: APPROVAL_REASON, approvalId: approval.approval_id });
  expect(applied.status).toBe(200);
  const reused = await updatePolicy(harness, APPROVAL_RULES, { reason: APPROVAL_REASON, approvalId: approval.approval_id });
  expect(reused.status).toBe(409);
  expect(reused.json.error.message).toContain('CONSUMED');
});

test('17. rechazo de aprobacion impide la operacion', async () => {
  const approval = await createPendingPolicyApproval(harness);
  const second = await createSecondAdmin(harness);
  const rejected = await resolveApproval(harness, approval.approval_id, second.token, false);
  expect(rejected.status).toBe(200);
  expect(rejected.json.data.status).toBe('REJECTED');
  const denied = await updatePolicy(harness, APPROVAL_RULES, { reason: APPROVAL_REASON, approvalId: approval.approval_id });
  expect(denied.status).toBe(409);
});

test('18. aprobacion expirada no puede resolverse', async () => {
  const approval = await createPendingPolicyApproval(harness);
  harness.security!.store.update((state) => {
    const record = state.admin_approvals.find((a) => a.approval_id === approval.approval_id);
    record!.expires_at = '2000-01-01T00:00:00.000Z';
  });
  const second = await createSecondAdmin(harness);
  const expired = await resolveApproval(harness, approval.approval_id, second.token);
  expect(expired.status).toBe(409);
  const persisted = harness.security!.store.read().admin_approvals.find((a) => a.approval_id === approval.approval_id);
  expect(persisted?.status).toBe('EXPIRED');
});

test('19. contenido modificado invalida la aprobacion', async () => {
  const approval = await createPendingPolicyApproval(harness);
  const second = await createSecondAdmin(harness);
  await resolveApproval(harness, approval.approval_id, second.token);
  const changed = await updatePolicy(harness, { approval_required_for: ['policies:manage', 'users:manage'] }, {
    reason: APPROVAL_REASON, approvalId: approval.approval_id,
  });
  expect(changed.status).toBe(409);
  expect(changed.json.error.message).toContain('contenido');
});

test('20. auditoria persistente de acciones administrativas', async () => {
  const user = await createUser(harness, { username: 'audit.user' });
  const events = await api(harness, 'GET', `${V1}/admin/security/events?action=admin.user.created`, { token: harness.tokens.admin });
  expect(events.status).toBe(200);
  const created = events.json.data.items.find((e: Record<string, unknown>) => e.resource === `user:${user.user_id}`);
  expect(created).toBeTruthy();
  expect(created.actor).toBe('api-admin');
  expect(created.result).toBe('SUCCESS');
  expect(JSON.stringify(events.json.data)).not.toContain(harness.tokens.admin);
});

test('21. proteccion de secretos: password y API key nunca se devuelven', async () => {
  const user = await createUser(harness, { username: 'secret.user' });
  const { secret } = await createApiKey(harness, user.user_id);
  const detail = await api(harness, 'GET', `${V1}/admin/users/${user.user_id}`, { token: harness.tokens.admin });
  const keys = await api(harness, 'GET', `${V1}/admin/api-keys`, { token: harness.tokens.admin });
  expect(detail.text).not.toContain(PASSWORD);
  expect(detail.text).not.toContain('hash_hex');
  expect(detail.text).not.toContain('salt_hex');
  expect(keys.text).not.toContain(secret);
});

test('22. politica de acceso a evidencias DENY se aplica', async () => {
  const started = await api(harness, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: harness.tokens.tester,
    body: { policy_id: 'POLICY-FULL', event_type: 'REGRESSION_REQUEST', requested_actions: ['RUN_FULL'] },
  });
  expect(started.status).toBe(201);
  const executionId = started.json.data.execution_id as string;
  const evidence = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence`, { token: harness.tokens.tester });
  const artifact = evidence.json.data.find((e: Record<string, any>) => e.exists && e.type !== 'EVIDENCE_PATH');
  const before = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence/${artifact.evidence_id}/content`, { token: harness.tokens.tester });
  expect(before.status).toBe(200);
  const policy = await updatePolicy(harness, { evidence_access: 'DENY' }, { reason: 'denegar evidencia en prueba' });
  expect(policy.status).toBe(200);
  const after = await api(harness, 'GET', `${V1}/projects/PROJ-API/executions/${executionId}/evidence/${artifact.evidence_id}/content`, { token: harness.tokens.tester });
  expect(after.status).toBe(403);
});

test('23. acceso a SSE exige autenticacion y proyecto autorizado', async () => {
  const missing = await api(harness, 'GET', `${V1}/projects/PROJ-API/events/stream`);
  expect(missing.status).toBe(401);
  const cross = await api(harness, 'GET', `${V1}/projects/PROJ-API/events/stream`, { token: harness.tokens.other });
  expect(cross.status).toBe(403);
});

test('24. administracion de usuarios: roles, bloqueo, password y sesiones', async () => {
  const user = await createUser(harness, { username: 'admin.user' });
  const session = await loginSession(harness, user.username);
  const roles = await api(harness, 'POST', `${V1}/admin/users/${user.user_id}/roles`, {
    token: harness.tokens.admin,
    body: { add: ['lead'], remove: ['tester'] },
  });
  expect(roles.status).toBe(200);
  expect(roles.json.data.roles).toContain('lead');
  const blocked = await api(harness, 'POST', `${V1}/admin/users/${user.user_id}/status`, {
    token: harness.tokens.admin,
    body: { status: 'BLOCKED', reason: 'prueba de bloqueo' },
  });
  expect(blocked.status).toBe(200);
  const afterBlock = await api(harness, 'GET', `${V1}/projects`, { token: session.token });
  expect(afterBlock.status).toBe(401);
  const loginBlocked = await api(harness, 'POST', `${V1}/auth/login`, { body: { username: user.username, password: PASSWORD } });
  expect(loginBlocked.status).toBe(403);
  const unblock = await api(harness, 'POST', `${V1}/admin/users/${user.user_id}/status`, {
    token: harness.tokens.admin,
    body: { status: 'ACTIVE', reason: 'reactivar' },
  });
  expect(unblock.status).toBe(200);
  const reset = await api(harness, 'POST', `${V1}/admin/users/${user.user_id}/password`, {
    token: harness.tokens.admin,
    body: { password: 'NewPassword-12345' },
  });
  expect(reset.status).toBe(200);
  const oldLogin = await api(harness, 'POST', `${V1}/auth/login`, { body: { username: user.username, password: PASSWORD } });
  expect(oldLogin.status).toBe(401);
  const newLogin = await api(harness, 'POST', `${V1}/auth/login`, { body: { username: user.username, password: 'NewPassword-12345' } });
  expect(newLogin.status).toBe(200);
});

test('25. integracion M-31 + M-33 + M-34: sesion, mision, ejecucion y workspace', async () => {
  const users = await api(harness, 'GET', `${V1}/admin/users`, { token: harness.tokens.admin });
  const tester = (users.json.data as Array<Record<string, any>>).find((u) => u.username === 'api-tester')!;
  expect(tester).toBeTruthy();
  const reset = await api(harness, 'POST', `${V1}/admin/users/${tester.user_id}/password`, {
    token: harness.tokens.admin,
    body: { password: PASSWORD },
  });
  expect(reset.status).toBe(200);
  const session = await loginSession(harness, 'api-tester');
  const me = await api(harness, 'GET', `${V1}/me`, { token: session.token });
  expect(me.json.data.auth_type).toBe('SESSION');
  const mission = await api(harness, 'POST', `${V1}/projects/PROJ-API/missions`, {
    token: session.token,
    body: { objective: 'Integracion M34-M33-M31' },
  });
  expect(mission.status).toBe(201);
  const missionId = mission.json.data.mission_id as string;
  const execution = await api(harness, 'POST', `${V1}/projects/PROJ-API/executions`, {
    token: session.token,
    body: { policy_id: 'POLICY-FULL', event_type: 'REGRESSION_REQUEST', requested_actions: ['RUN_FULL'], idempotency_key: 'm34-integration' },
  });
  expect(execution.status).toBe(201);
  expect(execution.json.data.result_status).toBe('PASS');
  const workspace = await api(harness, 'GET', `${V1}/projects/PROJ-API/missions/${missionId}/plan`, { token: session.token });
  expect(workspace.status).toBe(200);
  expect(workspace.json.data.plan.tasks.length).toBeGreaterThan(0);
  const securityEvents = await api(harness, 'GET', `${V1}/admin/security/events`, { token: harness.tokens.admin });
  expect(securityEvents.json.data.items.some((e: Record<string, unknown>) => e.action === 'admin.user.password_reset')).toBe(true);
});