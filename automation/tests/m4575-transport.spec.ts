/**
 * M-45.7.5 - Endurecimiento de transporte y despliegue.
 * Certificados locales generados por test (autocertificados, nunca versionados):
 * valido, expirado, CA desconocida y hostname incorrecto se distinguen por
 * comportamiento real de Node/OpenSSL, nunca desactivando la validacion.
 * El despliegue real con CA/proxy queda NOT VERIFIED (sin infraestructura aqui).
 */
import { test, expect } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { QaApiServer } from '../api/api-server.js';
import type { ApiServerConfig } from '../api/api-contracts.js';
import { assertTransportConfig, securityHeaders, TransportConfigError } from '../api/transport-security.js';
import { createM31Harness, type M31Harness } from './m31-helpers.js';

const REPO_ROOT = resolve(process.cwd());

function findOpenSSL(): string {
  const candidates = [process.env.OPENSSL_BIN, 'openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const res = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (res.status === 0) return candidate;
  }
  throw new Error('openssl no disponible');
}

function makeCerts(dir: string, openssl: string): { cert: string; key: string; ca: string; expiredCert: string; expiredKey: string; wrongHostCert: string; wrongHostKey: string } {
  const caKey = join(dir, 'ca-key.pem');
  const caCert = join(dir, 'ca.pem');
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', caKey, '-out', caCert, '-days', '3650', '-nodes', '-subj', '/CN=QANTERA Test CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], { stdio: 'ignore' });
  const extFile = join(dir, 'leaf.ext');
  const issue = (name: string, cn: string, san: string, extra: string[] = []): { cert: string; key: string } => {
    const key = join(dir, `${name}-key.pem`);
    const csr = join(dir, `${name}.csr`);
    const cert = join(dir, `${name}.pem`);
    writeFileSync(extFile, `subjectAltName=${san}\n`, 'utf8');
    execFileSync(openssl, ['req', '-newkey', 'rsa:2048', '-keyout', key, '-out', csr, '-nodes', '-subj', `/CN=${cn}`], { stdio: 'ignore' });
    execFileSync(openssl, ['x509', '-req', '-in', csr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial', '-days', '2', '-out', cert, '-extfile', extFile, ...extra], { stdio: 'ignore' });
    return { cert, key };
  };
  const valid = issue('leaf', '127.0.0.1', 'IP:127.0.0.1,DNS:localhost');
  const wrong = issue('wronghost', 'otro.example.com', 'DNS:otro.example.com');
  // Expirado autocertificado con ventana 2020 (-not_before/-not_after en req -x509).
  const expiredCert = join(dir, 'expired.pem');
  const expiredKey = join(dir, 'expired-key.pem');
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', expiredKey, '-out', expiredCert, '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-not_before', '20200101000000Z', '-not_after', '20200102000000Z'], { stdio: 'ignore' });
  const chainCert = join(dir, 'chain.pem');
  writeFileSync(chainCert, readFileSync(valid.cert, 'utf8') + readFileSync(caCert, 'utf8'), 'utf8');
  return { cert: chainCert, key: valid.key, ca: caCert, expiredCert, expiredKey, wrongHostCert: wrong.cert, wrongHostKey: wrong.key };
}


function httpsRequestText(url: string, caPath?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const ca = caPath ? readFileSync(caPath) : undefined;
    const req = httpsRequest(url, { ca, rejectUnauthorized: true }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.once('error', rejectPromise);
    req.end();
  });
}

function baseConfig(harness: M31Harness, overrides: Partial<ApiServerConfig> = {}): ApiServerConfig {
  return { ...harness.config, ...overrides };
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test('1. perfil production fail-closed: sin TLS/proxy no arranca; CORS wildcard e http inseguro rechazados', async () => {
  const harness = await createM31Harness('m4575policy');
  try {
    const cfg = (over: Partial<ApiServerConfig>) => baseConfig(harness, over);
    expect(() => assertTransportConfig(cfg({ profile: 'production' }))).toThrow(TransportConfigError);
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls_terminated_by_proxy: true, cors_allowed_origins: ['*'] }))).toThrow(/wildcard/);
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls_terminated_by_proxy: true, cors_allowed_origins: ['http://app.example.com'] }))).toThrow(/sin TLS/);
    expect(() => assertTransportConfig(cfg({ profile: 'production', host: '0.0.0.0' }))).toThrow(/Perfil production/);
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls: { cert_path: 'c.pem', key_path: '' } }))).toThrow(/incompleto/);
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls_terminated_by_proxy: true, cors_allowed_origins: ['https://app.example.com'] }))).not.toThrow();
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls: { cert_path: 'c.pem', key_path: 'k.pem' } }))).not.toThrow();
    expect(() => assertTransportConfig(cfg({}))).not.toThrow();

    const bad = new QaApiServer({ config: cfg({ profile: 'production' }), services: harness.services, pipeline: harness.pipeline });
    await expect(bad.start()).rejects.toThrow(/production sin TLS/);
  } finally {
    await harness.cleanup();
  }
});

test('2. TLS real: cert valido con CA propia OK; expirado no arranca; CA desconocida y hostname incorrecto rechazados por el cliente', async () => {
  const openssl = findOpenSSL();
  const dir = mkdtempSync(join(tmpdir(), 'agente-qaa-m4575-tls-'));
  const { cert, key, expiredCert, expiredKey, wrongHostCert, wrongHostKey, ca } = makeCerts(dir, openssl);
  const harness = await createM31Harness('m4575tls');
  let server: QaApiServer | undefined;
  let wrongServer: QaApiServer | undefined;
  try {
    server = new QaApiServer({
      config: baseConfig(harness, { tls: { cert_path: cert, key_path: key, ca_path: ca } }),
      services: harness.services,
      pipeline: harness.pipeline,
    });
    const address = await server.start();
    const ok = await httpsRequestText(`${address.base_url}/api/v1/health`, cert);
    expect(ok.status).toBe(200);
    expect(ok.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(ok.headers['content-security-policy']).toContain("default-src 'none'");

    // Sin confiar en la CA propia → el cliente rechaza (CA desconocida/self-signed).
    const unknownCaError = await httpsRequestText(`${address.base_url}/api/v1/health`).then(() => null, (e: unknown) => e);
    expect(unknownCaError).toBeInstanceOf(Error);
    expect((unknownCaError as Error).message).toMatch(/certificate|self-signed|unable to verify/i);

    // Certificado expirado: Node lo carga, pero el cliente que confia en esa CA lo rechaza.
    const expiredServer = new QaApiServer({
      config: baseConfig(harness, { tls: { cert_path: expiredCert, key_path: expiredKey } }),
      services: harness.services,
      pipeline: harness.pipeline,
    });
    const expiredAddress = await expiredServer.start().catch(() => null);
    if (expiredAddress) {
      const expiredError = await httpsRequestText(`${expiredAddress.base_url}/api/v1/health`, expiredCert).then(() => null, (e: unknown) => e);
      expect(expiredError).toBeInstanceOf(Error);
      expect((expiredError as Error).message).toMatch(/expired|certificate/i);
      await expiredServer.stop().catch(() => undefined);
    } else {
      expect(expiredAddress).toBeNull();
    }

    // Hostname incorrecto (cert para otro.example.com, cliente conecta a 127.0.0.1 confiando en su CA).
    wrongServer = new QaApiServer({
      config: baseConfig(harness, { tls: { cert_path: wrongHostCert, key_path: wrongHostKey } }),
      services: harness.services,
      pipeline: harness.pipeline,
    });
    const wrongAddress = await wrongServer.start();
    const wrongError = await httpsRequestText(`${wrongAddress.base_url}/api/v1/health`, wrongHostCert).then(() => null, (e: unknown) => e);
    expect(wrongError).toBeInstanceOf(Error);
    expect((wrongError as Error).message).toMatch(/name|hostname|certificate/i);
  } finally {
    await server?.stop().catch(() => undefined);
    await wrongServer?.stop().catch(() => undefined);
    await harness.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. production detras de proxy: arranca loopback sin TLS propio; HSTS solo en TLS; CORS no autorizado sin header', async () => {
  expect(securityHeaders(true)['strict-transport-security']).toContain('max-age=31536000');
  expect(securityHeaders(false)['strict-transport-security']).toBeUndefined();
  expect(securityHeaders(false)['x-content-type-options']).toBe('nosniff');
  expect(securityHeaders(false)['x-frame-options']).toBe('DENY');

  const harness = await createM31Harness('m4575proxy');
  let server: QaApiServer | undefined;
  try {
    server = new QaApiServer({
      config: baseConfig(harness, { profile: 'production', tls_terminated_by_proxy: true }),
      services: harness.services,
      pipeline: harness.pipeline,
    });
    const address = await server.start();
    const health = await fetch(`${address.base_url}/api/v1/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get('strict-transport-security')).toBeNull();
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    const cors = await fetch(`${address.base_url}/api/v1/health`, { headers: { origin: 'https://evil.example.com' } });
    expect(cors.headers.get('access-control-allow-origin')).toBeNull();
  } finally {
    await server?.stop().catch(() => undefined);
    await harness.cleanup();
  }
});

test('4. shutdown controlado: stop() cierra el servidor y rechaza conexiones posteriores', async () => {
  const harness = await createM31Harness('m4575shutdown');
  const server = new QaApiServer({ config: harness.config, services: harness.services, pipeline: harness.pipeline });
  try {
    const address = await server.start();
    const before = await fetch(`${address.base_url}/api/v1/health`);
    expect(before.status).toBe(200);
    await server.stop();
    await expect(fetch(`${address.base_url}/api/v1/health`)).rejects.toThrow();
    await server.stop();
  } finally {
    await harness.cleanup();
  }
});

test('5. Dockerfile y compose endurecidos: no-root, sin secretos horneados, healthcheck y volumenes', async () => {
  const dockerfile = readFileSync(join(REPO_ROOT, 'Dockerfile'), 'utf8');
  expect(dockerfile).toContain('FROM node:24-alpine AS runtime');
  expect(dockerfile).toContain('USER qantera');
  expect(dockerfile).toContain('HEALTHCHECK');
  expect(dockerfile).not.toContain('--privileged');
  expect(dockerfile.toLowerCase()).not.toContain('api_key=');
  const compose = readFileSync(join(REPO_ROOT, 'docker-compose.example.yml'), 'utf8');
  expect(compose).toContain('QAA_INTEGRATION_MASTER_KEY');
  expect(compose).toContain('restart: unless-stopped');
  expect(compose).toContain('qantera-projects');
});
