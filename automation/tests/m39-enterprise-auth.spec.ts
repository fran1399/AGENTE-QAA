/**
 * M-39 - KMS abstraction, OIDC validation y CSP del Dashboard.
 * Proveedores externos KMS/IdP no estan disponibles: se prueba con proveedor
 * local y tokens criptograficos generados en el test.
 */
import { test, expect } from '@playwright/test';
import { createHmac, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IntegrationManager } from '../integrations/integration-manager.js';
import { EnterpriseIntegrationService } from '../integrations/enterprise/enterprise-service.js';
import { LocalKeyProvider } from '../security/key-provider.js';
import { mapOidcClaimsToRoles, oidcProviderReadiness, validateOidcToken, type OidcProviderConfig } from '../security/oidc-validator.js';
import { createDashboardServer } from '../dashboard/server.js';

const tempDirs: string[] = [];
function temp(prefix: string): string { const dir = mkdtempSync(join(tmpdir(), prefix)); tempDirs.push(dir); return dir; }
test.afterEach(() => { while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

function b64(value: unknown): string { return Buffer.from(JSON.stringify(value)).toString('base64url'); }

function hsToken(payload: Record<string, unknown>, secret: string, kid = 'h1'): string {
  const header = b64({ alg: 'HS256', typ: 'JWT', kid });
  const body = b64(payload);
  const signature = createHmac('sha256', Buffer.from(secret, 'base64url')).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function rsToken(payload: Record<string, unknown>, privateKey: KeyObject, kid = 'r1'): string {
  const header = b64({ alg: 'RS256', typ: 'JWT', kid });
  const body = b64(payload);
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  return `${header}.${body}.${signer.sign(privateKey, 'base64url')}`;
}

function hsProvider(overrides: Partial<OidcProviderConfig> = {}): OidcProviderConfig {
  const secret = Buffer.from('oidc-test-secret-32-bytes-long!!').toString('base64url');
  return {
    provider_id: 'simulated-idp', issuer: 'https://idp.example.test', audience: 'agente-qaa',
    jwks: { keys: [{ kty: 'oct', kid: 'h1', k: secret }] }, enabled: true, algorithms: ['HS256'],
    role_claim: 'groups', group_role_map: { 'qa-lead-group': ['lead'], 'qa-admin-group': ['admin'] },
    project_scopes: ['PROJ-API'],
    ...overrides,
  };
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return { iss: 'https://idp.example.test', sub: 'user-1', aud: 'agente-qaa', exp: now + 300, iat: now, groups: ['qa-lead-group'], ...overrides };
}

test('1. LocalKeyProvider versiona, rota y conserva claves anteriores', () => {
  const provider = new LocalKeyProvider(temp('m39-keys-'));
  expect(provider.activeVersion()).toBe(1);
  const key1 = provider.getKey(1);
  const rotated = provider.rotate('test');
  expect(rotated).toEqual({ from: 1, to: 2 });
  expect(provider.activeVersion()).toBe(2);
  expect(provider.getKey(2).equals(key1)).toBe(false);
  expect(provider.getKey(1).equals(key1)).toBe(true);
  const versions = provider.listVersions();
  expect(versions.find((v) => v.version === 1)?.status).toBe('RETIRED');
  expect(versions.find((v) => v.version === 2)?.status).toBe('ACTIVE');
  expect(JSON.stringify(provider.health())).not.toContain(key1.toString('base64'));
});

test('2. rotacion Enterprise re-cifra secretos y mantiene descifrado', async () => {
  const root = temp('m39-ent-');
  const keyProvider = new LocalKeyProvider(join(root, 'keys'));
  const integrations = new IntegrationManager({ rootDir: join(root, 'm25') });
  const service = new EnterpriseIntegrationService({
    rootDir: join(root, 'enterprise'), projectId: 'PROJ-API', repoRoot: process.cwd(), integrations, keyProvider,
    probe: async (_connector, _config, context) => ({
      success: context.hasSecret('JIRA_API_TOKEN'),
      verified: context.hasSecret('JIRA_API_TOKEN'),
      observed: 'probe local verificado',
      evidence: ['secret-present'],
    }),
  });
  service.configure('jira-xray', {
    config: { project_key: 'QA', base_url: 'https://jira.invalid' },
    secrets: { JIRA_API_TOKEN: 'secret-value', JIRA_SERVER_URL: 'https://jira.invalid' },
  }, 'test');
  expect((service.keyManagementStatus() as any).encrypted_secret_count).toBe(2);
  const rotated = service.rotateIntegrationKeys('test');
  expect(rotated.from).toBe(1);
  expect(rotated.to).toBe(2);
  expect(rotated.reencrypted).toBe(2);
  const after = await service.testConnection('jira-xray', 'test');
  expect(after.state).toBe('CONNECTED');
  expect((service.keyManagementStatus() as any).versions).toHaveLength(2);
});

test('3. OIDC HS256 valido y mapeo de grupos a roles internos', () => {
  const provider = hsProvider();
  const token = hsToken(claims(), provider.jwks.keys[0].k!);
  const parsed = validateOidcToken(token, provider);
  expect(parsed.sub).toBe('user-1');
  expect(mapOidcClaimsToRoles(parsed, provider)).toEqual(['lead']);
  expect(oidcProviderReadiness(provider).mfa).toContain('NOT_VERIFIED');
});

test('4. OIDC RS256 valido con JWKS publica', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  const provider = hsProvider({
    jwks: { keys: [{ kty: 'RSA', kid: 'r1', n: jwk.n, e: jwk.e }] },
    algorithms: ['RS256'],
  });
  const token = rsToken(claims(), privateKey);
  const parsed = validateOidcToken(token, provider);
  expect(parsed.iss).toBe(provider.issuer);
});

test('5. OIDC rechaza firma invalida, expirado, audience incorrecta y proveedor deshabilitado', () => {
  const provider = hsProvider();
  const valid = hsToken(claims(), provider.jwks.keys[0].k!);
  const [h, p] = valid.split('.');
  expect(() => validateOidcToken(`${h}.${p}.AAAA`, provider)).toThrow(/Firma invalida/);
  const expired = hsToken(claims({ exp: 1 }), provider.jwks.keys[0].k!);
  expect(() => validateOidcToken(expired, provider)).toThrow(/expirado/);
  const wrongAud = hsToken(claims({ aud: 'otro' }), provider.jwks.keys[0].k!);
  expect(() => validateOidcToken(wrongAud, provider)).toThrow(/Audience/);
  const disabled = hsProvider({ enabled: false });
  expect(() => validateOidcToken(valid, disabled)).toThrow(/deshabilitado/);
});

test('6. OIDC sin grupo mapeado deniega por defecto', () => {
  const provider = hsProvider();
  const parsed = validateOidcToken(hsToken(claims({ groups: ['grupo-desconocido'] }), provider.jwks.keys[0].k!), provider);
  expect(mapOidcClaimsToRoles(parsed, provider)).toEqual([]);
});

test('7. probe autenticado pero no verificado produce AUTHENTICATED', async () => {
  const root = temp('m39-authn-');
  const integrations = new IntegrationManager({ rootDir: join(root, 'm25') });
  const service = new EnterpriseIntegrationService({
    rootDir: join(root, 'enterprise'), projectId: 'PROJ-API', repoRoot: process.cwd(), integrations,
    probe: async () => ({ success: true, authenticated: true, verified: false, observed: 'auth OK, operacion no verificada', evidence: ['auth-probe'] }),
  });
  service.configure('jira-xray', {
    config: { project_key: 'QA', base_url: 'https://jira.invalid' },
    secrets: { JIRA_API_TOKEN: 'secret-value', JIRA_SERVER_URL: 'https://jira.invalid' },
  }, 'test');
  const result = await service.testConnection('jira-xray', 'test');
  expect(result.state).toBe('AUTHENTICATED');
  expect(result.state).not.toBe('CONNECTED');
});

test('8. Dashboard aplica CSP restrictiva y headers de aislamiento', async () => {
  const dashboard = createDashboardServer({ repoRoot: process.cwd(), port: 0 });
  const address = await dashboard.start();
  try {
    const response = await fetch(`${address.base_url}/`);
    expect(response.status).toBe(200);
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  } finally {
    await dashboard.stop();
  }
});
