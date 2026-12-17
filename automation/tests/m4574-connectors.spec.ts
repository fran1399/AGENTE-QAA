/**
 * M-45.7.4 - Matriz de conectores y autenticacion real de probes.
 *
 * Los servidores HTTP locales de esta suite representan proveedores/offprints:
 * los tokens se validan alli EXACTAMENTE (header correcto → 200, incorrecto →
 * 401, rate-limit → 429). Eso demuestra el mecanismo HTTP real del conector;
 * **no** es autenticacion contra Jira/GitLab/Figma/CloudWatch reales, que
 * siguen NOT VERIFIED por falta de cuentas autorizadas.
 */
import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  assertSafeConnectorUrl, authHeadersForConnector, EnterpriseIntegrationService,
} from '../integrations/enterprise/enterprise-service.js';
import { IntegrationManager } from '../integrations/integration-manager.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

interface FakeProvider {
  server: Server;
  baseUrl: string;
  mode: 'ok' | 'unauthorized' | 'ratelimit' | 'error500';
  lastAuthHeader: string | null;
  lastPrivateToken: string | null;
}

async function startFakeProvider(expectedToken: string): Promise<FakeProvider> {
  const fake: FakeProvider = {
    server: undefined as unknown as Server,
    baseUrl: '',
    mode: 'ok',
    lastAuthHeader: null,
    lastPrivateToken: null,
  };
  fake.server = createServer((req, res) => {
    fake.lastAuthHeader = (req.headers.authorization as string | undefined) ?? null;
    fake.lastPrivateToken = (req.headers['private-token'] as string | undefined) ?? null;
    const bearerOk = fake.lastAuthHeader === `Bearer ${expectedToken}`;
    const privateOk = fake.lastPrivateToken === expectedToken;
    if (fake.mode === 'ratelimit') { res.writeHead(429); res.end('{}'); return; }
    if (fake.mode === 'error500') { res.writeHead(503); res.end('{}'); return; }
    if (fake.mode === 'unauthorized' || !(bearerOk || privateOk)) { res.writeHead(401); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolvePromise) => fake.server.listen(0, '127.0.0.1', resolvePromise));
  const address = fake.server.address();
  if (!address || typeof address === 'string') throw new Error('proveedor fake sin direccion');
  fake.baseUrl = `http://127.0.0.1:${address.port}`;
  return fake;
}

function makeService(dir: string, sub: string): EnterpriseIntegrationService {
  return new EnterpriseIntegrationService({
    rootDir: join(dir, sub),
    projectId: sub.toUpperCase(),
    repoRoot: process.cwd(),
    integrations: new IntegrationManager({ rootDir: join(dir, `${sub}-int`) }),
  });
}

function configure(service: EnterpriseIntegrationService, connectorId: string, config: Record<string, unknown>, secrets: Record<string, string>): void {
  service.configure(connectorId, { name: `test-${connectorId}`, config, secrets }, 'tester');
}

test.afterEach(async () => { /* cleanup en cada test */ });

test('1. matriz: los 10 conectores existen con familia/config/secretos y sin duplicados', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-matrix-'));
  try {
    const service = makeService(dir, 'matrix');
    const catalog = service.catalog();
    const ids = catalog.map((c) => c.connector_id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const expected of ['jira-xray', 'gitlab', 'figma', 'cloudwatch', 'database-postgresql', 'database-mysql', 'database-mariadb', 'database-sqlserver', 'database-mongodb', 'github-actions']) {
      const connector = catalog.find((c) => c.connector_id === expected);
      expect(connector, `falta ${expected}`).toBeTruthy();
      expect(connector!.required_config.length).toBeGreaterThan(0);
      expect(connector!.required_secrets.length).toBeGreaterThan(0);
      expect(connector!.capabilities.length).toBeGreaterThan(0);
    }
    const jira = catalog.find((c) => c.connector_id === 'jira-xray')!;
    expect(jira.family).toBe('JIRA');
    expect(jira.required_secrets).toContain('JIRA_API_TOKEN');
    const gitlab = catalog.find((c) => c.connector_id === 'gitlab')!;
    expect(gitlab.required_secrets).toContain('GITLAB_API_TOKEN');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. auth real contra proveedor local: token correcto AUTHENTICATED, incorrecto/401 rechazado, 429 bloqueado', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-auth-'));
  const provider = await startFakeProvider('token-real-jira');
  try {
    const service = makeService(dir, 'proj-a');
    configure(service, 'jira-xray', { base_url: provider.baseUrl, project_key: 'QA' }, { JIRA_API_TOKEN: 'token-real-jira', JIRA_SERVER_URL: provider.baseUrl });

    const ok = await service.testConnection('jira-xray', 'tester');
    expect(ok.state).toBe('AUTHENTICATED');
    expect(ok.last_probe?.authenticated).toBe(true);
    expect(provider.lastAuthHeader).toBe('Bearer token-real-jira');
    expect(JSON.stringify(ok)).not.toContain('token-real-jira');

    // Token incorrecto (rotado/invalido en el proveedor) → 401 honesto.
    configure(service, 'jira-xray', { base_url: provider.baseUrl, project_key: 'QA' }, { JIRA_API_TOKEN: 'token-falso', JIRA_SERVER_URL: provider.baseUrl });
    const denied = await service.testConnection('jira-xray', 'tester');
    expect(denied.state).not.toBe('CONNECTED');
    expect(denied.state).not.toBe('AUTHENTICATED');
    expect(denied.last_probe?.success).toBe(false);
    expect(JSON.stringify(denied)).not.toContain('token-falso');

    // Rate limit → bloqueado explicito (no AUTHENTICATED).
    provider.mode = 'ratelimit';
    const limited = await service.testConnection('jira-xray', 'tester');
    expect(limited.state).toBe('BLOCKED');
    expect(limited.last_probe?.error ?? '').toContain('429');
    provider.mode = 'ok';
  } finally {
    await new Promise<void>((resolvePromise) => provider.server.close(() => resolvePromise()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. GitLab usa PRIVATE-TOKEN; headers por familia nunca incluyen secreto equivocado', async () => {
  const provider = await startFakeProvider('glpat-real');
  try {
    const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-gitlab-'));
    try {
      const service = makeService(dir, 'proj-gl');
      configure(service, 'gitlab', { base_url: provider.baseUrl, project_id: '42' }, { GITLAB_API_TOKEN: 'glpat-real' });
      const ok = await service.testConnection('gitlab', 'tester');
      expect(ok.state).toBe('AUTHENTICATED');
      expect(provider.lastPrivateToken).toBe('glpat-real');
      expect(JSON.stringify(ok)).not.toContain('glpat-real');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(authHeadersForConnector('FIGMA', (n) => (n === 'FIGMA_API_TOKEN' ? 'fig-token' : null))['x-figma-token']).toBe('fig-token');
    expect(authHeadersForConnector('JIRA', () => null).authorization).toBeUndefined();
  } finally {
    await new Promise<void>((resolvePromise) => provider.server.close(() => resolvePromise()));
  }
});

test('4. SSRF guard: bloquea privados/internos y credenciales embebidas; permite loopback de prueba', async () => {
  expect(() => assertSafeConnectorUrl('https://10.0.0.5/api')).toThrow(/privado|no permitido/);
  expect(() => assertSafeConnectorUrl('https://192.168.1.10/api')).toThrow(/privado|no permitido/);
  expect(() => assertSafeConnectorUrl('https://svc.internal/api')).toThrow(/privado|no permitido/);
  expect(() => assertSafeConnectorUrl('https://user:pass@example.com/api')).toThrow(/credenciales embebidas/);
  expect(() => assertSafeConnectorUrl('file:///etc/passwd')).toThrow(/Esquema/);
  expect(assertSafeConnectorUrl('http://127.0.0.1:9999/api').hostname).toBe('127.0.0.1');
  expect(assertSafeConnectorUrl('https://jira.example.com/rest').hostname).toBe('jira.example.com');

  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-ssrf-'));
  try {
    const service = makeService(dir, 'proj-ssrf');
    configure(service, 'jira-xray', { base_url: 'https://10.0.0.5/jira', project_key: 'QA' }, { JIRA_API_TOKEN: 'x', JIRA_SERVER_URL: 'https://10.0.0.5' });
    const blocked = await service.testConnection('jira-xray', 'tester');
    expect(blocked.state).toBe('BLOCKED');
    expect(blocked.last_probe?.error ?? '').toContain('privado');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. aislamiento: secreto de un proyecto no resuelve en otro; revocacion borra el vault', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-iso-'));
  try {
    const a = makeService(dir, 'proj-iso-a');
    const b = makeService(dir, 'proj-iso-b');
    configure(a, 'jira-xray', { base_url: 'https://jira.example.com', project_key: 'QA' }, { JIRA_API_TOKEN: 'secreto-a', JIRA_SERVER_URL: 'https://jira.example.com' });
    const bVault = (b as unknown as { vault: { has(c: string, n: string): boolean; resolve(c: string, n: string): string | null } }).vault;
    expect(bVault.has('jira-xray', 'JIRA_API_TOKEN')).toBe(false);
    expect(bVault.resolve('jira-xray', 'JIRA_API_TOKEN')).toBeNull();
    const revoked = a.revoke('jira-xray', 'admin', 'rotacion de credencial m4574');
    expect(revoked.state).toBe('REVOKED');
    const aVault = (a as unknown as { vault: { has(c: string, n: string): boolean } }).vault;
    expect(aVault.has('jira-xray', 'JIRA_API_TOKEN')).toBe(false);
    const afterRevoke = await a.testConnection('jira-xray', 'tester').catch((e: Error) => e);
    expect(afterRevoke).toBeInstanceOf(Error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. base de datos: probe TCP honesto (alcanzable != autenticado) y secreto nunca en la respuesta', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4574-db-'));
  try {
    const service = makeService(dir, 'proj-db');
    configure(service, 'database-postgresql', {
      engine: 'postgresql', host: '127.0.0.1', port: 1, database: 'app', username: 'qa',
    }, { DATABASE_URL: 'postgres://qa:secreto-db@127.0.0.1:1/app' });
    const result = await service.testConnection('database-postgresql', 'tester');
    expect(result.state).not.toBe('CONNECTED');
    expect(JSON.stringify(result)).not.toContain('secreto-db');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
