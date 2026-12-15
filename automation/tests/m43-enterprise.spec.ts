/**
 * M-43 - Enterprise readiness local verificable:
 * claves (rotacion/revocacion/fallos), vault enterprise, OIDC local (IdP de
 * prueba local firmado, NO un IdP externo), TLS autocertificado local,
 * headers HTTP, backup/verificacion/restauracion y traversal.
 * Lo externo (KMS/HSM real, IdP real, conectores reales, CI remoto) queda
 * EXTERNAL VALIDATION PENDING y NO se declara verificado aqui.
 */
import { test, expect } from '@playwright/test';
import {
  createCipheriv, createDecipheriv, createHash, generateKeyPairSync, randomBytes, sign as cryptoSign,
} from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { QaApiServer } from '../api/api-server.js';
import { createDashboardServer } from '../dashboard/server.js';
import { EnterpriseIntegrationService } from '../integrations/enterprise/enterprise-service.js';
import { IntegrationManager } from '../integrations/integration-manager.js';
import { LocalKeyProvider } from '../security/key-provider.js';
import {
  buildAuthorizationUrl, createPkcePair, exchangeCodeForToken, OidcFlowStore,
  validateOidcToken, type OidcJwk, type OidcProviderConfig,
} from '../security/oidc-validator.js';
import { api, createM31Harness } from './m31-helpers.js';

const REPO_ROOT = resolve(process.cwd());
const BACKUP_SCRIPT = join(REPO_ROOT, 'automation', 'scripts', 'backup-restore.mjs');

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function encryptWith(key: Buffer, value: string): { iv: Buffer; tag: Buffer; data: Buffer } {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function decryptWith(key: Buffer, enc: { iv: Buffer; tag: Buffer; data: Buffer }): string {
  const decipher = createDecipheriv('aes-256-gcm', key, enc.iv);
  decipher.setAuthTag(enc.tag);
  return Buffer.concat([decipher.update(enc.data), decipher.final()]).toString('utf8');
}

test('1. claves: rotacion conserva descifrado, revocacion controlada y modos de fallo', async () => {
  const dir = tempDir('agente-qaa-m43-keys-');
  try {
    const provider = new LocalKeyProvider(dir);
    const v1 = provider.activeVersion();
    const encrypted = encryptWith(provider.getKey(v1), 'secreto-m43');
    const rotated = provider.rotate('tester');
    expect(rotated).toEqual({ from: v1, to: v1 + 1 });
    // La clave vieja sigue descifrando datos existentes tras rotar.
    expect(decryptWith(provider.getKey(v1), encrypted)).toBe('secreto-m43');
    // No se revoca la unica activa.
    expect(() => provider.revoke(rotated.to, 'admin')).toThrow(/unica clave activa/);
    // Revocar la vieja borra su material.
    const revoked = provider.revoke(v1, 'admin');
    expect(revoked.status).toBe('REVOKED');
    expect(revoked.revoked_by).toBe('admin');
    expect(() => provider.getKey(v1)).toThrow(/no disponible/);
    expect(() => provider.revoke(v1, 'admin')).toThrow(/ya esta revocada/);
    expect(provider.health().available).toBe(true);
    expect(provider.listVersions().find((v) => v.version === v1)?.status).toBe('REVOKED');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const invalidDir = tempDir('agente-qaa-m43-keys-invalid-');
  try {
    expect(() => new LocalKeyProvider(invalidDir, 'aGVsbG8=')).toThrow(/32 bytes/);
  } finally {
    rmSync(invalidDir, { recursive: true, force: true });
  }

  const corruptDir = tempDir('agente-qaa-m43-keys-corrupt-');
  try {
    writeFileSync(join(corruptDir, 'keys.json'), 'esto-no-es-json{', 'utf8');
    const provider = new LocalKeyProvider(corruptDir);
    expect(provider.health().available).toBe(false);
    expect(() => provider.activeVersion()).toThrow(/No se pudo leer/);
  } finally {
    rmSync(corruptDir, { recursive: true, force: true });
  }
});

test('2. enterprise: revocacion bloqueada con secretos referenciados y conector inalcanzable honesto', async () => {
  const dir = tempDir('agente-qaa-m43-enterprise-');
  try {
    const service = new EnterpriseIntegrationService({
      rootDir: join(dir, 'enterprise'),
      projectId: 'PROJ-M43',
      repoRoot: REPO_ROOT,
      integrations: new IntegrationManager({ rootDir: join(dir, 'integrations') }),
    });
    const vault = (service as unknown as {
      vault: {
        set(connectorId: string, name: string, value: string): void;
        resolve(connectorId: string, name: string): string | null;
      };
    }).vault;
    vault.set('jira-xray', 'token', 'valor-secreto-m43');
    expect(vault.resolve('jira-xray', 'token')).toBe('valor-secreto-m43');
    // v1 aun cifra el secreto: revocar debe fallar.
    expect(() => service.revokeKeyVersion(1, 'tester')).toThrow(/todavia cifra 1 secreto/);
    // Rotar re-cifra y conserva el valor; despues v1 ya se puede revocar.
    service.rotateIntegrationKeys('tester');
    expect(vault.resolve('jira-xray', 'token')).toBe('valor-secreto-m43');
    const revoked = service.revokeKeyVersion(1, 'admin');
    expect((revoked.revoked as { status: string }).status).toBe('REVOKED');

    // Conector configurado contra un endpoint inalcanzable: estado honesto, nunca CONNECTED.
    const jira = service.catalog().find((c) => c.connector_id === 'jira-xray');
    expect(jira, 'conector jira-xray en catalogo').toBeTruthy();
    const secrets = Object.fromEntries((jira!.required_secrets ?? []).map((name) => [name, 'test-value']));
    service.configure('jira-xray', {
      name: 'inalcanzable',
      config: { base_url: 'https://127.0.0.1:9', project_key: 'QA' },
      secrets,
    }, 'tester');
    const tested = await service.testConnection('jira-xray', 'tester');
    expect(tested.state).not.toBe('CONNECTED');
    expect(tested.last_probe?.success).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. API: rotacion y revocacion de claves enterprise (permisos y validacion)', async () => {
  const harness = await createM31Harness('m43keys');
  try {
    const base = '/api/v1/projects/PROJ-API/enterprise-integrations/keys';
    const badVersion = await api(harness, 'POST', `${base}/revoke`, { token: harness.tokens.admin, body: { version: 0, reason: 'm43' } });
    expect(badVersion.status).toBe(400);
    const notFound = await api(harness, 'POST', `${base}/revoke`, { token: harness.tokens.admin, body: { version: 99, reason: 'm43' } });
    expect(notFound.status).toBe(404);
    const viewerRotate = await api(harness, 'POST', `${base}/rotate`, { token: harness.tokens.viewer, body: { reason: 'no' } });
    expect(viewerRotate.status).toBe(403);
    const rotated = await api(harness, 'POST', `${base}/rotate`, { token: harness.tokens.admin, body: { reason: 'rotacion m43' } });
    expect(rotated.status, rotated.text).toBe(200);
    const from = rotated.json.data.from as number;
    const revoked = await api(harness, 'POST', `${base}/revoke`, { token: harness.tokens.admin, body: { version: from, reason: 'revocar v1 m43' } });
    expect(revoked.status, revoked.text).toBe(200);
    expect(revoked.json.data.revoked.status).toBe('REVOKED');
    const status = await api(harness, 'GET', base, { token: harness.tokens.admin });
    expect(status.json.data.versions.some((v: any) => v.version === from && v.status === 'REVOKED')).toBe(true);
    expect(JSON.stringify(status.json.data)).not.toContain('key_base64');
  } finally {
    await harness.cleanup();
  }
});

test('4. OIDC local: Authorization Code + PKCE contra IdP de prueba local firmado (externo sigue pendiente)', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as unknown as OidcJwk), kid: 'm43-kid', alg: 'RS256' } as OidcJwk;
  const ISSUER = 'https://idp.test';
  const signToken = (claims: Record<string, unknown>): string => {
    const enc = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const header = enc({ alg: 'RS256', typ: 'JWT', kid: 'm43-kid' });
    const payload = enc(claims);
    const signature = cryptoSign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
    return `${header}.${payload}.${signature}`;
  };
  let expectedChallenge = '';
  let expectedNonce = '';
  const server = createHttpServer((req, res) => {
    if (req.method === 'POST' && req.url === '/token') {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const form = new URLSearchParams(raw);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (form.get('grant_type') !== 'authorization_code' || form.get('code') !== 'test-code' || challenge !== expectedChallenge) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        const now = Math.floor(Date.now() / 1000);
        const idToken = signToken({
          iss: ISSUER, aud: 'qantera-local', sub: 'user-m43', iat: now, exp: now + 600,
          nonce: expectedNonce, groups: ['qa-team'], preferred_username: 'tester@m43.local',
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id_token: idToken, access_token: 'at-local', token_type: 'Bearer', expires_in: 600 }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IdP local sin direccion');
  try {
    const provider: OidcProviderConfig = {
      provider_id: 'local-test-idp',
      issuer: ISSUER,
      audience: 'qantera-local',
      jwks: { keys: [jwk] },
      enabled: true,
      group_role_map: { 'qa-team': ['tester'] },
    };
    const client = {
      provider_id: 'local-test-idp',
      issuer: ISSUER,
      authorization_endpoint: 'https://idp.test/authorize',
      token_endpoint: `http://127.0.0.1:${address.port}/token`,
      client_id: 'qantera-dashboard',
      redirect_uri: 'http://127.0.0.1:3100/auth/callback',
    };
    const pkce = createPkcePair();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.challenge).not.toContain('=');
    const store = new OidcFlowStore();
    const flow = store.issue(pkce.verifier);
    const authUrl = new URL(buildAuthorizationUrl(client, { state: flow.state, nonce: flow.nonce, codeChallenge: pkce.challenge }));
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('code_challenge')).toBe(pkce.challenge);
    expect(authUrl.searchParams.get('state')).toBe(flow.state);
    expectedChallenge = pkce.challenge;
    expectedNonce = flow.nonce;

    const consumed = store.consume(flow.state);
    expect(consumed.verifier).toBe(pkce.verifier);
    // Replay: el mismo state no puede consumirse dos veces.
    expect(() => store.consume(flow.state)).toThrow(/state desconocido|ya consumido/);

    const result = await exchangeCodeForToken(client, provider, { code: 'test-code', verifier: consumed.verifier, nonce: consumed.nonce });
    expect(result.claims.sub).toBe('user-m43');
    expect(result.roles).toEqual(['tester']);

    // Verifier incorrecto: el IdP rechaza (400) y el cliente lo surfacea como TOKEN_HTTP.
    const flow2 = store.issue(pkce.verifier);
    const consumed2 = store.consume(flow2.state);
    await expect(exchangeCodeForToken(client, provider, { code: 'test-code', verifier: `${consumed2.verifier}x`, nonce: consumed2.nonce }))
      .rejects.toMatchObject({ code: 'TOKEN_HTTP' });

    // Firma manipulada y token expirado se rechazan en la validacion local.
    const now = Math.floor(Date.now() / 1000);
    const good = signToken({ iss: ISSUER, aud: 'qantera-local', sub: 'user-m43', iat: now, exp: now + 600 });
    const tampered = `${good.slice(0, -3)}AAA`;
    expect(() => validateOidcToken(tampered === good ? `${good}x` : tampered, provider)).toThrow(/Firma|Segmento|algoritmo|no encontrado/i);
    const expired = signToken({ iss: ISSUER, aud: 'qantera-local', sub: 'user-m43', iat: now - 7200, exp: now - 3600 });
    expect(() => validateOidcToken(expired, provider)).toThrow(/expirado/i);
  } finally {
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
  }
});

function findOpenSSL(): string {
  const candidates = [process.env.OPENSSL_BIN, 'openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const res = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (res.status === 0) return candidate;
  }
  throw new Error('openssl no disponible en este entorno');
}

function httpsGetText(url: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpsGet(url, { rejectUnauthorized: false }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.once('error', rejectPromise);
  });
}

test('5. TLS local autocertificado + headers seguros (API y Dashboard); sin HSTS en HTTP plano', async () => {
  const openssl = findOpenSSL();
  const dir = tempDir('agente-qaa-m43-tls-');
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert, '-days', '2', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
  const harness = await createM31Harness('m43tls');
  let tlsApi: QaApiServer | undefined;
  let tlsDashboard: ReturnType<typeof createDashboardServer> | undefined;
  try {
    // HTTP plano: permissions-policy si, HSTS no (no es conexion TLS).
    const httpHealth = await fetch(`${harness.baseUrl}/api/v1/health`);
    expect(httpHealth.status).toBe(200);
    expect(httpHealth.headers.get('permissions-policy')).toContain('camera=()');
    expect(httpHealth.headers.get('strict-transport-security')).toBeNull();

    tlsApi = new QaApiServer({
      config: { ...harness.config, tls: { cert_path: cert, key_path: key } },
      services: harness.services,
      pipeline: harness.pipeline,
    });
    const tlsAddress = await tlsApi.start();
    expect(tlsAddress.base_url).toMatch(/^https:/);
    const tlsHealth = await httpsGetText(`${tlsAddress.base_url}/api/v1/health`);
    expect(tlsHealth.status).toBe(200);
    expect(tlsHealth.headers['strict-transport-security']).toContain('max-age=31536000');

    tlsDashboard = createDashboardServer({ repoRoot: REPO_ROOT, tls: { certPath: cert, keyPath: key } });
    const dashAddress = await tlsDashboard.start();
    expect(dashAddress.base_url).toMatch(/^https:/);
    const dash = await httpsGetText(`${dashAddress.base_url}/`);
    expect(dash.status).toBe(200);
    expect(dash.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(dash.headers['content-security-policy']).toContain("default-src 'self'");
  } finally {
    await tlsApi?.stop().catch(() => undefined);
    await tlsDashboard?.stop().catch(() => undefined);
    await harness.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

function runBackup(args: string[]): { status: number; json: any } {
  const res = spawnSync(process.execPath, [BACKUP_SCRIPT, ...args], { encoding: 'utf8', cwd: REPO_ROOT });
  const lines = (res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean);
  let json: any = null;
  try { json = JSON.parse(lines[lines.length - 1] ?? '{}'); } catch { json = null; }
  return { status: res.status ?? -1, json };
}

test('6. backup verificado y restauracion controlada (con deteccion de manipulacion)', async () => {
  const dir = tempDir('agente-qaa-m43-backup-');
  try {
    const srcA = join(dir, 'srcA');
    const srcB = join(dir, 'srcB');
    mkdirSync(join(srcA, 'nested'), { recursive: true });
    mkdirSync(srcB, { recursive: true });
    writeFileSync(join(srcA, 'a.txt'), 'contenido-a', 'utf8');
    writeFileSync(join(srcA, 'nested', 'b.json'), '{"k":1}', 'utf8');
    writeFileSync(join(srcB, 'c.txt'), 'contenido-c', 'utf8');
    const backupDir = join(dir, 'backup1');

    const backed = runBackup(['backup', backupDir, srcA, srcB]);
    expect(backed.status, JSON.stringify(backed.json)).toBe(0);
    expect(backed.json.ok).toBe(true);
    expect(backed.json.files).toBe(3);
    expect(existsSync(join(backupDir, 'manifest.json'))).toBe(true);

    const verified = runBackup(['verify', backupDir]);
    expect(verified.status).toBe(0);
    expect(verified.json.checked).toBe(3);

    const target = join(dir, 'restore1');
    const restored = runBackup(['restore', backupDir, target]);
    expect(restored.status, JSON.stringify(restored.json)).toBe(0);
    expect(readFileSync(join(target, 'srcA', 'a.txt'), 'utf8')).toBe('contenido-a');
    expect(readFileSync(join(target, 'srcA', 'nested', 'b.json'), 'utf8')).toBe('{"k":1}');
    expect(readFileSync(join(target, 'srcB', 'c.txt'), 'utf8')).toBe('contenido-c');

    // Restaurar sobre destino no vacio sin --force: rechazado.
    const refused = runBackup(['restore', backupDir, target]);
    expect(refused.status).toBe(2);

    // Manipulacion de un archivo almacenado: verify debe fallar (exit 1).
    const stored = join(backupDir, 'files', 'srcA', 'a.txt');
    writeFileSync(stored, 'contenido-a-MANIPULADO', 'utf8');
    const tampered = runBackup(['verify', backupDir]);
    expect(tampered.status).toBe(1);
    expect(tampered.json.ok).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('7. traversal en el servidor estatico del Dashboard devuelve 404 sin filtrar archivos', async () => {
  const dashboard = createDashboardServer({ repoRoot: REPO_ROOT });
  const address = await dashboard.start();
  try {
    const res = await new Promise<{ status: number; body: string }>((resolvePromise, rejectPromise) => {
      const req = httpGet({ host: '127.0.0.1', port: address.port, path: '/%2e%2e/%2e%2e/package.json' }, (response) => {
        let body = '';
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => resolvePromise({ status: response.statusCode ?? 0, body }));
      });
      req.once('error', rejectPromise);
    });
    expect(res.status).toBe(404);
    expect(res.body).not.toContain('agente-qaa-automation');
  } finally {
    await dashboard.stop();
  }
});
