/**
 * M-45.7.3 - Identidad OIDC/SSO/MFA sobre sesiones M-34.
 *
 * El IdP de estas pruebas es un **servidor HTTP local de prueba firmado**
 * (arnés de protocolo con claves propias): demuestra validacion criptografica,
 * flujos y separacion autenticacion/autorizacion. **No** es un IdP real:
 * SSO/MFA contra un proveedor externo quedan NOT VERIFIED.
 */
import { test, expect } from '@playwright/test';
import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';

import { QaApiServer } from '../api/api-server.js';
import { IdentityService, type OidcIdentityConfig } from '../security/identity-service.js';
import { SecurityService } from '../security/security-service.js';
import { api, createM31Harness } from './m31-helpers.js';

const V1 = '/api/v1';
const ISSUER = 'http://127.0.0.1';
const AUDIENCE = 'qantera-local';

interface FakeIdp {
  issuer: string;
  server: Server;
  baseUrl: string;
  rotateKeys: () => void;
  setClaims: (claims: Record<string, unknown>) => void;
  setSignatureTamper: (on: boolean) => void;
  expectedChallenge: string;
  expectedNonce: string;
}

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function startFakeIdp(): Promise<FakeIdp> {
  let keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let kid = 'kid-1';
  let tamper = false;
  let extraClaims: Record<string, unknown> = {};
  const fake: FakeIdp = {
    issuer: ISSUER,
    server: undefined as unknown as Server,
    baseUrl: '',
    expectedChallenge: '',
    expectedNonce: '',
    rotateKeys: () => {
      keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
      kid = 'kid-2';
    },
    setClaims: (claims) => { extraClaims = claims; },
    setSignatureTamper: (on) => { tamper = on; },
  };
  const sign = (claims: Record<string, unknown>): string => {
    const header = b64urlJson({ alg: 'RS256', typ: 'JWT', kid });
    const payload = b64urlJson(claims);
    let signature = cryptoSign('RSA-SHA256', Buffer.from(`${header}.${payload}`), keyPair.privateKey as KeyObject).toString('base64url');
    if (tamper) signature = `${signature.slice(0, -4)}AAAA`;
    return `${header}.${payload}.${signature}`;
  };
  fake.server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        issuer: fake.issuer,
        authorization_endpoint: `${fake.baseUrl}/authorize`,
        token_endpoint: `${fake.baseUrl}/token`,
        jwks_uri: `${fake.baseUrl}/jwks`,
      }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/jwks') {
      const jwk = { ...(keyPair.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid, alg: 'RS256', use: 'sig' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/token') {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const form = new URLSearchParams(raw);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (form.get('grant_type') !== 'authorization_code' || form.get('code') !== 'test-code' || challenge !== fake.expectedChallenge) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        const now = Math.floor(Date.now() / 1000);
        const claims: Record<string, unknown> = {
          iss: fake.issuer,
          aud: AUDIENCE,
          sub: 'user-oidc-1',
          iat: now,
          exp: now + 600,
          nonce: fake.expectedNonce,
          groups: ['qa-team'],
          preferred_username: 'oidc.user',
          email: 'oidc.user@example.com',
          name: 'OIDC User',
          ...extraClaims,
        };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id_token: sign(claims), access_token: 'at-fake', token_type: 'Bearer', expires_in: 600 }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolvePromise) => fake.server.listen(0, '127.0.0.1', resolvePromise));
  const address = fake.server.address();
  if (!address || typeof address === 'string') throw new Error('IdP local sin direccion');
  fake.baseUrl = `http://127.0.0.1:${address.port}`;
  return fake;
}

async function buildStack(patch: Partial<OidcIdentityConfig> = {}): Promise<{
  harness: Awaited<ReturnType<typeof createM31Harness>>;
  idp: FakeIdp;
  identity: IdentityService;
  server: QaApiServer;
  baseUrl: string;
  cleanup: () => Promise<void>;
}> {
  const harness = await createM31Harness('m4573');
  const idp = await startFakeIdp();
  const security = new SecurityService({
    rootDir: join(harness.dir, 'security-oidc'),
    repoRoot: harness.config.repo_root,
    bootstrapKeys: harness.config.auth.keys,
    knownProjects: harness.config.projects.map((p) => p.project_id),
  });
  const identity = new IdentityService(security, {
    enabled: true,
    provider_id: 'local-test-idp',
    discovery_url: `${idp.baseUrl}/.well-known/openid-configuration`,
    issuer: idp.issuer,
    client_id: AUDIENCE,
    redirect_uri: 'http://127.0.0.1:3100/auth/callback',
    group_role_map: { 'qa-team': ['tester'] },
    project_scopes: ['PROJ-API'],
    jit_provisioning: true,
    default_role: 'viewer',
    ...patch,
  });
  const server = new QaApiServer({ config: harness.config, services: harness.services, pipeline: harness.pipeline, security, identity });
  const address = await server.start();
  const cleanup = async () => {
    await server.stop().catch(() => undefined);
    await new Promise<void>((resolvePromise) => idp.server.close(() => resolvePromise()));
    await harness.cleanup();
  };
  return { harness, idp, identity, server, baseUrl: address.base_url, cleanup };
}

async function apiRaw(baseUrl: string, method: string, path: string, body?: unknown, token?: string): Promise<{ status: number; json: any; text: string }> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text };
}

async function loginViaOidc(stack: Awaited<ReturnType<typeof buildStack>>): Promise<{ url: URL; state: string; challenge: string }> {
  const loginUrl = await stack.identity.buildLoginUrl();
  const url = new URL(loginUrl);
  stack.idp.expectedChallenge = url.searchParams.get('code_challenge') ?? '';
  stack.idp.expectedNonce = url.searchParams.get('nonce') ?? '';
  return { url, state: url.searchParams.get('state') ?? '', challenge: stack.idp.expectedChallenge };
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test('1. login OIDC exitoso: sesion M-34 creada, rol mapeado e interseccion local (sin escalamiento)', async () => {
  const stack = await buildStack();
  try {
    const status = await apiRaw(stack.baseUrl, 'GET', `${V1}/auth/oidc/status`);
    expect(status.status).toBe(200);
    expect(status.json.data.enabled).toBe(true);
    expect(status.json.data.verified_remote).toBe(false);

    const { url, state } = await loginViaOidc(stack);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBeTruthy();

    const callback = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state });
    expect(callback.status, callback.text).toBe(200);
    const { token, principal } = callback.json.data;
    expect(token).toMatch(/^qaa_sess_/);
    expect(principal.auth_type).toBe('SESSION');
    expect(principal.user_id).toBeTruthy();
    // JIT: rol por defecto viewer + mapeado tester (nunca admin por defecto).
    expect(principal.roles).toContain('tester');
    expect(principal.roles).not.toContain('admin');
    expect(principal.projects).toEqual(['PROJ-API']);

    // La sesion funciona contra la API y respeta el scope de proyecto.
    const me = await apiRaw(stack.baseUrl, 'GET', `${V1}/projects/PROJ-API/metrics`, undefined, token);
    expect(me.status).toBe(200);
    const other = await apiRaw(stack.baseUrl, 'GET', `${V1}/projects/PROJ-OTHER/metrics`, undefined, token);
    expect(other.status).toBe(403);

    // Reuso del callback (state de un solo uso) → rechazado.
    const replay = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state });
    expect(replay.status).toBe(401);

    // Logout revoca la sesion: el token deja de servir.
    const logout = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/logout`, {}, token);
    expect(logout.status).toBe(200);
    const after = await apiRaw(stack.baseUrl, 'GET', `${V1}/projects/PROJ-API/metrics`, undefined, token);
    expect(after.status).toBe(401);
  } finally {
    await stack.cleanup();
  }
});

test('2. negativos: state/nonce incorrectos, firma invalida, expirado, issuer/audience y verifier incorrecto', async () => {
  const stack = await buildStack();
  try {
    // State inventado.
    const badState = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: 'estado-falso' });
    expect(badState.status).toBe(401);

    // Nonce incorrecto: el IdP firma con otro nonce del esperado por el flujo.
    const flow1 = await loginViaOidc(stack);
    stack.idp.expectedNonce = 'nonce-distinto';
    const badNonce = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow1.state });
    expect(badNonce.status).toBe(401);

    // Firma manipulada.
    const flow2 = await loginViaOidc(stack);
    stack.idp.setSignatureTamper(true);
    const badSig = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow2.state });
    stack.idp.setSignatureTamper(false);
    expect(badSig.status).toBe(401);

    // Issuer incorrecto (claim) y audience incorrecta (claim).
    const flow3 = await loginViaOidc(stack);
    stack.idp.setClaims({ iss: 'https://evil.test' });
    const badIss = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow3.state });
    stack.idp.setClaims({});
    expect(badIss.status).toBe(401);
    const flow4 = await loginViaOidc(stack);
    stack.idp.setClaims({ aud: 'otra-app' });
    const badAud = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow4.state });
    stack.idp.setClaims({});
    expect(badAud.status).toBe(401);

    // Token expirado.
    const flow5 = await loginViaOidc(stack);
    const past = Math.floor(Date.now() / 1000) - 3600;
    stack.idp.setClaims({ iat: past, exp: past + 60 });
    const expired = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow5.state });
    stack.idp.setClaims({});
    expect(expired.status).toBe(401);

    // Verifier incorrecto: el token endpoint local rechaza (invalid_grant → 503 tipado).
    const flow6 = await loginViaOidc(stack);
    stack.idp.expectedChallenge = 'challenge-que-no-coincide';
    const badVerifier = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow6.state });
    expect(badVerifier.status).toBe(503);
  } finally {
    await stack.cleanup();
  }
});

test('3. rotacion JWKS: un kid nuevo refresca el cache y el login siguiente funciona', async () => {
  const stack = await buildStack();
  try {
    const first = await loginViaOidc(stack);
    const ok1 = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: first.state });
    expect(ok1.status, ok1.text).toBe(200);
    stack.idp.rotateKeys();
    const second = await loginViaOidc(stack);
    const during = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: second.state });
    // Con kid-2 no cacheado, el primer intento puede fallar tipado; un flujo nuevo
    // (con JWKS ya refrescado por la recarga ante KEY_NOT_FOUND) debe funcionar.
    if (during.status !== 200) {
      const third = await loginViaOidc(stack);
      const retried = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: third.state });
      expect(retried.status, retried.text).toBe(200);
    } else {
      expect(during.status).toBe(200);
    }
  } finally {
    await stack.cleanup();
  }
});

test('4. MFA: sin evidencia multifactor se rechaza; con amr mfa se acepta (delegado al IdP)', async () => {
  const stack = await buildStack({ require_mfa: true });
  try {
    const noMfa = await loginViaOidc(stack);
    const denied = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: noMfa.state });
    expect(denied.status).toBe(403);
    const withMfa = await loginViaOidc(stack);
    stack.idp.setClaims({ amr: ['pwd', 'mfa'] });
    const allowed = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: withMfa.state });
    stack.idp.setClaims({});
    expect(allowed.status, allowed.text).toBe(200);
    expect(allowed.json.data.mfa_evidence).toContain('mfa');
  } finally {
    await stack.cleanup();
  }
});

test('5. sin OIDC configurado: rutas fallan cerrado (503) y la autenticacion local sigue intacta', async () => {
  const harness = await createM31Harness('m4573off');
  try {
    const status = await apiRaw(harness.baseUrl, 'GET', `${V1}/auth/oidc/status`);
    expect(status.status).toBe(200);
    expect(status.json.data.enabled).toBe(false);
    const url = await apiRaw(harness.baseUrl, 'GET', `${V1}/auth/oidc/login-url`);
    expect(url.status).toBe(503);
    const callback = await apiRaw(harness.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'x', state: 'y' });
    expect(callback.status).toBe(503);
    // Local intacta: la API key del harness sigue funcionando.
    const metrics = await api(harness, 'GET', `${V1}/projects/PROJ-API/metrics`, { token: harness.tokens.admin });
    expect(metrics.status).toBe(200);
  } finally {
    await harness.cleanup();
  }
});

test('6. JIT deshabilitado + sin cuenta local: rechazado; sin escalamiento por claims', async () => {
  const stack = await buildStack({ jit_provisioning: false });
  try {
    const flow = await loginViaOidc(stack);
    const denied = await apiRaw(stack.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow.state });
    expect(denied.status).toBe(403);
  } finally {
    await stack.cleanup();
  }

  const stack2 = await buildStack({ group_role_map: { 'qa-team': ['admin'] } });
  try {
    const flow = await loginViaOidc(stack2);
    const login = await apiRaw(stack2.baseUrl, 'POST', `${V1}/auth/oidc/callback`, { code: 'test-code', state: flow.state });
    expect(login.status, login.text).toBe(200);
    // Aunque el IdP mapeara admin, el JIT nunca lo concede por defecto.
    expect(login.json.data.principal.roles).not.toContain('admin');
  } finally {
    await stack2.cleanup();
  }
});
