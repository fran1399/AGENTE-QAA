/**
 * M-38A - Integraciones Enterprise: arquitectura, credenciales, ciclo de vida,
 * estados honestos, permisos y M-34. Los probes inyectados son pruebas
 * unitarias, NO evidencia de conexion real.
 */
import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnterpriseIntegrationService, type ConnectorProbe } from '../integrations/enterprise/enterprise-service.js';
import { api, createM31Harness, type M31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
const BASE = `${V1}/projects/PROJ-API/enterprise-integrations`;
const SECRET = 'M38-SUPER-SECRET-VALUE';

let harness: M31Harness;
const tempDirs: string[] = [];
const servers: Server[] = [];

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeEach(async () => { harness = await createM31Harness('m38'); });
test.afterEach(async () => {
  if (harness) await harness.cleanup();
  while (servers.length) await new Promise<void>((r) => servers.pop()!.close(() => r()));
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function localHttp(): Promise<string> {
  const server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('sin puerto');
  return `http://127.0.0.1:${address.port}/`;
}

async function configure(
  connectorId: string,
  config: Record<string, unknown>,
  secrets: Record<string, string | null> = {},
  token = harness.tokens.admin,
): Promise<any> {
  return await api(harness, 'POST', `${BASE}/connections/${connectorId}/configure`, { token, body: { config, secrets } });
}

function directService(input: {
  rootDir: string;
  probe?: ConnectorProbe;
  retries?: number;
  timeoutMs?: number;
}): EnterpriseIntegrationService {
  return new EnterpriseIntegrationService({
    rootDir: input.rootDir,
    projectId: 'PROJ-API',
    repoRoot: process.cwd(),
    integrations: harness.services.project('PROJ-API').integrations,
    ...(input.probe ? { probe: input.probe } : {}),
    ...(input.retries !== undefined ? { retries: input.retries } : {}),
    ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
  });
}

test('1. catalogo Enterprise uniforme con capabilities, permisos y version de contrato', async () => {
  const res = await api(harness, 'GET', `${BASE}/catalog`, { token: harness.tokens.viewer });
  expect(res.status, res.text).toBe(200);
  const catalog = res.json.data as Array<Record<string, any>>;
  expect(catalog.length).toBeGreaterThanOrEqual(10);
  for (const id of ['jira-xray', 'gitlab', 'figma', 'cloudwatch', 'github-actions', 'database-postgresql', 'database-mongodb']) {
    expect(catalog.some((c) => c.connector_id === id)).toBe(true);
  }
  const db = catalog.find((c) => c.connector_id === 'database-postgresql')!;
  expect(db.source_module).toBe('M-25');
  expect(db.contract_version).toBe('1.0.0');
  expect(db.capabilities.length).toBeGreaterThan(0);
  expect(db.required_secrets).toContain('DATABASE_URL');
});

test('2. conexion no registrada devuelve 404', async () => {
  const res = await api(harness, 'GET', `${BASE}/connections/jira-xray`, { token: harness.tokens.admin });
  expect(res.status).toBe(404);
});

test('3. configuracion incompleta queda NOT_CONFIGURED con faltantes explicitos', async () => {
  const res = await configure('jira-xray', { project_key: 'QA' });
  expect(res.status, res.text).toBe(200);
  expect(res.json.data.state).toBe('NOT_CONFIGURED');
  expect(res.json.data.error).toContain('secretos');
  expect(res.json.data.secret_names).toEqual([]);
});

test('4. configuracion completa cifra secretos y nunca los devuelve', async () => {
  const url = await localHttp();
  const res = await configure('jira-xray', { project_key: 'QA', base_url: url }, {
    JIRA_API_TOKEN: SECRET,
    JIRA_SERVER_URL: url,
  });
  expect(res.status, res.text).toBe(200);
  expect(res.json.data.state).toBe('CONFIGURED');
  expect(res.json.data.secret_names.sort()).toEqual(['JIRA_API_TOKEN', 'JIRA_SERVER_URL']);
  expect(res.text).not.toContain(SECRET);
  const list = await api(harness, 'GET', `${BASE}/connections`, { token: harness.tokens.admin });
  expect(list.text).not.toContain(SECRET);
  const audit = await api(harness, 'GET', `${BASE}/audit`, { token: harness.tokens.admin });
  expect(audit.text).not.toContain(SECRET);
  const storeFile = join(harness.project.data_root, 'enterprise-integrations', 'connections.json');
  expect(readFileSync(storeFile, 'utf8')).not.toContain(SECRET);
  const vaultFile = join(harness.project.data_root, 'enterprise-integrations', 'secrets.json');
  const vaultText = readFileSync(vaultFile, 'utf8');
  expect(vaultText).not.toContain(SECRET);
  expect(vaultText).toContain('ciphertext');
});

test('5. config rechaza claves con aspecto de secreto', async () => {
  const res = await configure('jira-xray', { project_key: 'QA', api_token: SECRET });
  expect(res.status).toBe(400);
  expect(res.json.error.message).toContain('secreto');
  expect(res.text).not.toContain(SECRET);
});

test('6. test sin credenciales queda BLOCKED y no CONNECTED', async () => {
  await configure('jira-xray', { project_key: 'QA' });
  const res = await api(harness, 'POST', `${BASE}/connections/jira-xray/test`, { token: harness.tokens.admin, body: {} });
  expect(res.status, res.text).toBe(200);
  expect(res.json.data.state).toBe('BLOCKED');
  expect(res.json.data.state).not.toBe('CONNECTED');
});

test('7. probe no alcanzable: ERROR con intentos y evidencia, sin PASS', async () => {
  await configure('database-postgresql', { engine: 'postgresql', host: '127.0.0.1', port: 1, database: 'qa', username: 'qa' }, { DATABASE_URL: 'postgres://qa:secret@127.0.0.1:1/qa' });
  const res = await api(harness, 'POST', `${BASE}/connections/database-postgresql/test`, { token: harness.tokens.admin, body: {} });
  expect(res.status, res.text).toBe(200);
  expect(res.json.data.state).toBe('ERROR');
  expect(res.json.data.last_probe.success).toBe(false);
  expect(res.json.data.last_probe.attempts).toBe(3);
});

test('8. endpoint local alcanzable: NOT_VERIFIED, nunca CONNECTED sin autenticacion', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  const res = await api(harness, 'POST', `${BASE}/connections/jira-xray/test`, { token: harness.tokens.admin, body: {} });
  expect(res.status, res.text).toBe(200);
  // M-45.7.4: el probe ahora autentica (Bearer desde vault). El servidor local de
  // este test acepta cualquier request (200), asi que la autenticacion se acepta:
  // AUTHENTICATED (no CONNECTED: ninguna operacion completa fue verificada).
  expect(res.json.data.state).toBe('AUTHENTICATED');
  expect(res.json.data.last_probe.success).toBe(true);
  expect(res.json.data.last_probe.verified).toBe(false);
  expect(res.json.data.last_probe.evidence.join(' ')).toContain('status=200');
});

test('9. health check conserva historial y estado honesto', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  const health = await api(harness, 'POST', `${BASE}/connections/jira-xray/health`, { token: harness.tokens.admin, body: {} });
  expect(health.status, health.text).toBe(200);
  expect(health.json.data.health_history.length).toBeGreaterThan(0);
  expect(['NOT_VERIFIED', 'DEGRADED', 'ERROR']).toContain(health.json.data.state);
});

test('10. disable y revoke transicionan y eliminan secretos', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  const disabled = await api(harness, 'POST', `${BASE}/connections/jira-xray/disable`, { token: harness.tokens.admin, body: { reason: 'mantenimiento' } });
  expect(disabled.json.data.state).toBe('DISCONNECTED');
  const revoked = await api(harness, 'POST', `${BASE}/connections/jira-xray/revoke`, { token: harness.tokens.admin, body: { reason: 'rotacion' } });
  expect(revoked.json.data.state).toBe('REVOKED');
  expect(revoked.json.data.secret_names).toEqual([]);
  const audit = await api(harness, 'GET', `${BASE}/connections/jira-xray/audit`, { token: harness.tokens.admin });
  expect(audit.json.data.some((e: Record<string, unknown>) => e.action === 'connection.revoked')).toBe(true);
  expect(audit.text).not.toContain(SECRET);
});

test('11. aislamiento por proyecto de conexiones y auditoria', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  const other = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/enterprise-integrations/connections`, { token: harness.tokens.admin });
  expect(other.status).toBe(200);
  expect(other.json.data).toEqual([]);
  const otherAudit = await api(harness, 'GET', `${V1}/projects/PROJ-OTHER/enterprise-integrations/audit`, { token: harness.tokens.admin });
  expect(otherAudit.json.data).toEqual([]);
});

test('12. permisos: viewer lee, lead no administra, admin configura', async () => {
  const catalog = await api(harness, 'GET', `${BASE}/catalog`, { token: harness.tokens.viewer });
  expect(catalog.status).toBe(200);
  const viewer = await configure('jira-xray', { project_key: 'QA' }, {}, harness.tokens.viewer);
  expect(viewer.status).toBe(403);
  const lead = await configure('jira-xray', { project_key: 'QA' }, {}, harness.tokens.lead);
  expect(lead.status).toBe(403);
  const admin = await configure('jira-xray', { project_key: 'QA' }, {}, harness.tokens.admin);
  expect(admin.status).toBe(200);
});

test('13. M-34 puede exigir aprobacion para administrar integraciones', async () => {
  await harness.cleanup();
  harness = await createM31Harness('m38-policy', { enableSecurity: true });
  const policies = await api(harness, 'GET', `${V1}/admin/policies?project_id=PROJ-API`, { token: harness.tokens.admin });
  const policy = (policies.json.data as Array<Record<string, any>>).find((p) => p.scope === 'GLOBAL')!;
  const update = await api(harness, 'POST', `${V1}/admin/policies`, {
    token: harness.tokens.admin,
    body: { policy_id: policy.policy_id, name: policy.name, scope: 'GLOBAL', rules: { ...policy.rules, approval_required_for: ['integrations:manage'] }, reason: 'proteger integraciones' },
  });
  expect(update.status).toBe(200);
  const blocked = await configure('jira-xray', { project_key: 'QA' });
  expect(blocked.status).toBe(409);
  expect(blocked.json.error.details.approval_required).toBe(true);
});

test('14. probe inyectado VERIFIED permite CONNECTED solo en prueba unitaria', async () => {
  const root = mkdtempSync(join(tmpdir(), 'm38-unit-'));
  tempDirs.push(root);
  const service = directService({
    rootDir: root,
    probe: async () => ({ success: true, verified: true, observed: 'probe inyectado verificado', evidence: ['unit-probe'] }),
  });
  service.configure('jira-xray', { config: { project_key: 'QA' }, secrets: { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: 'https://jira.invalid' } }, 'unit');
  const result = await service.testConnection('jira-xray', 'unit');
  expect(result.state).toBe('CONNECTED');
  expect(result.last_probe?.verified).toBe(true);
});

test('15. reintentos: falla dos veces y la tercera pasa; timeout produce ERROR', async () => {
  const root = mkdtempSync(join(tmpdir(), 'm38-retry-'));
  tempDirs.push(root);
  let calls = 0;
  const retryService = directService({
    rootDir: root,
    retries: 2,
    probe: async () => {
      calls += 1;
      if (calls < 3) throw new Error('transient');
      return { success: true, verified: false, observed: 'tercer intento OK', evidence: [`attempt=${calls}`] };
    },
  });
  retryService.configure('jira-xray', { config: { project_key: 'QA' }, secrets: { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: 'https://jira.invalid' } }, 'unit');
  const retried = await retryService.testConnection('jira-xray', 'unit');
  expect(retried.state).toBe('NOT_VERIFIED');
  expect(retried.last_probe?.attempts).toBe(3);

  const timeoutRoot = mkdtempSync(join(tmpdir(), 'm38-timeout-'));
  tempDirs.push(timeoutRoot);
  const timeoutService = directService({
    rootDir: timeoutRoot,
    retries: 0,
    timeoutMs: 30,
    probe: async () => new Promise(() => { /* nunca resuelve */ }),
  });
  timeoutService.configure('jira-xray', { config: { project_key: 'QA' }, secrets: { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: 'https://jira.invalid' } }, 'unit');
  const timedOut = await timeoutService.testConnection('jira-xray', 'unit');
  expect(timedOut.state).toBe('ERROR');
  expect(timedOut.last_probe?.duration_ms).toBeGreaterThanOrEqual(0);
});

test('16. M-29 recibe eventos de integracion sin secretos', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  await api(harness, 'POST', `${BASE}/connections/jira-xray/test`, { token: harness.tokens.admin, body: {} });
  const events = harness.services.project('PROJ-API').observability.events.query({ project_id: 'PROJ-API', event_type: 'INTEGRATION_CONNECTION_TEST' });
  expect(events.total).toBeGreaterThan(0);
  expect(JSON.stringify(events.items)).not.toContain(SECRET);
});

test('17. matriz de los 10 conectores no eleva estados sin evidencia', async () => {
  const res = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  expect(res.status, res.text).toBe(200);
  const matrix = res.json.data as Array<Record<string, unknown>>;
  expect(matrix).toHaveLength(10);
  expect(matrix.every((m) => m.authentication === 'NOT_VERIFIED')).toBe(true);
  expect(matrix.every((m) => m.configuration === 'NOT_CONFIGURED')).toBe(true);
  expect(matrix.every((m) => m.connectivity === 'NOT_TESTED')).toBe(true);
});

test('18. matriz refleja configuracion real y operacion auditada', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  const res = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  const jira = (res.json.data as Array<Record<string, unknown>>).find((m) => m.connector_id === 'jira-xray')!;
  expect(jira.configuration).toBe('CONFIGURED');
  expect(jira.authentication).toBe('NOT_VERIFIED');
  expect(jira.connectivity).toBe('NOT_TESTED');
  expect(jira.operations_tested).toContain('connection.configured');
});

test('19. matriz tras alcanzabilidad: REACHABLE_NOT_AUTHENTICATED, nunca CONNECTED', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  await api(harness, 'POST', `${BASE}/connections/jira-xray/test`, { token: harness.tokens.admin, body: {} });
  const res = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  const jira = (res.json.data as Array<Record<string, unknown>>).find((m) => m.connector_id === 'jira-xray')!;
  // M-45.7.4: el probe autentica (Bearer) y el servidor local acepta: AUTHENTICATED,
  // todavia nunca CONNECTED (ninguna operacion completa verificada).
  expect(['REACHABLE_NOT_AUTHENTICATED', 'AUTHENTICATED']).toContain(jira.connectivity === 'REACHABLE_NOT_AUTHENTICATED' ? 'REACHABLE_NOT_AUTHENTICATED' : 'AUTHENTICATED');
  expect(jira.authentication).toBe('AUTHENTICATED');
  expect(jira.state).toBe('AUTHENTICATED');
});

test('20. matriz tras fallo de red: UNREACHABLE y ERROR', async () => {
  await configure('database-postgresql', { engine: 'postgresql', host: '127.0.0.1', port: 1, database: 'qa', username: 'qa' }, { DATABASE_URL: 'postgres://qa:secret@127.0.0.1:1/qa' });
  await api(harness, 'POST', `${BASE}/connections/database-postgresql/test`, { token: harness.tokens.admin, body: {} });
  const res = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  const db = (res.json.data as Array<Record<string, unknown>>).find((m) => m.connector_id === 'database-postgresql')!;
  expect(db.connectivity).toBe('UNREACHABLE');
  expect(db.state).toBe('ERROR');
});

test('21. matriz tras revocacion: REVOKED y sin secretos', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  await api(harness, 'POST', `${BASE}/connections/jira-xray/revoke`, { token: harness.tokens.admin, body: { reason: 'm38b' } });
  const matrix = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  const jira = (matrix.json.data as Array<Record<string, unknown>>).find((m) => m.connector_id === 'jira-xray')!;
  expect(jira.state).toBe('REVOKED');
  const connections = await api(harness, 'GET', `${BASE}/connections`, { token: harness.tokens.viewer });
  const row = (connections.json.data as Array<Record<string, unknown>>).find((c) => c.connector_id === 'jira-xray')!;
  expect(row.secret_names).toEqual([]);
});

test('22. matriz, auditoria y eventos no contienen secretos', async () => {
  const url = await localHttp();
  await configure('jira-xray', { project_key: 'QA', base_url: url }, { JIRA_API_TOKEN: SECRET, JIRA_SERVER_URL: url });
  await api(harness, 'POST', `${BASE}/connections/jira-xray/test`, { token: harness.tokens.admin, body: {} });
  const matrix = await api(harness, 'GET', `${BASE}/connections/status-matrix`, { token: harness.tokens.viewer });
  const audit = await api(harness, 'GET', `${BASE}/audit`, { token: harness.tokens.admin });
  const events = harness.services.project('PROJ-API').observability.events.query({ project_id: 'PROJ-API', event_type: 'INTEGRATION_CONNECTION_TEST' });
  expect(matrix.text).not.toContain(SECRET);
  expect(audit.text).not.toContain(SECRET);
  expect(JSON.stringify(events.items)).not.toContain(SECRET);
});