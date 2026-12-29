/**
 * M-46 - Pruebas dirigidas de despliegue empresarial.
 *
 * Valida los perfiles de configuracion (development/testing/staging/production)
 * y el endpoint global de readiness. No duplica m4575-transport.spec.ts
 * (production/TLS/shutdown/Docker-estatica).
 */
import { test, expect } from '@playwright/test';
import { createM31Harness } from './m31-helpers.js';
import { assertTransportConfig, TransportConfigError } from '../api/transport-security.js';
import type { ApiServerConfig } from '../api/api-contracts.js';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const baseOver = (harness: { config: ApiServerConfig }, over: Partial<ApiServerConfig>): ApiServerConfig => ({
  ...harness.config,
  ...over,
});

test('1. readiness endpoint: responde 200 con estado de configuracion y dependencias', async () => {
  const harness = await createM31Harness('m46ready');
  try {
    const res = await fetch(`${harness.baseUrl}/api/v1/ready`);
    expect(res.status).toBe(200);
    const body = await res.json();
    const data = body.data;
    expect(data.status).toBe('ready');
    expect(body.api_version).toBe('v1');
    expect(data.profile).toBe('development');
    expect(typeof data.pipeline_configured).toBe('boolean');
    expect(typeof data.security_configured).toBe('boolean');
    expect(typeof data.tls_configured).toBe('boolean');
    expect(typeof data.tls_terminated_by_proxy).toBe('boolean');
  } finally {
    await harness.cleanup();
  }
});

test('2. perfil testing es permisivo (loopback sin TLS, no fail-closed)', async () => {
  const harness = await createM31Harness('m46testing');
  try {
    const cfg = (over: Partial<ApiServerConfig>) => baseOver(harness, over);
    // testing sin TLS y en loopback: no lanza.
    expect(() => assertTransportConfig(cfg({ profile: 'testing' }))).not.toThrow();
    // testing en loopback con TLS declarado: valido.
    expect(() => assertTransportConfig(cfg({ profile: 'testing', tls: { cert_path: 'c.pem', key_path: 'k.pem' } }))).not.toThrow();
    // testing en 0.0.0.0 sin TLS/proxy: sesgo documentado, no falla duro (como development).
    expect(() => assertTransportConfig(cfg({ profile: 'testing', host: '0.0.0.0' }))).not.toThrow();
  } finally {
    await harness.cleanup();
  }
});

test('3. perfil staging es fail-closed como production', async () => {
  const harness = await createM31Harness('m46staging');
  try {
    const cfg = (over: Partial<ApiServerConfig>) => baseOver(harness, over);
    // staging sin TLS ni proxy: rechaza.
    expect(() => assertTransportConfig(cfg({ profile: 'staging' }))).toThrow(TransportConfigError);
    // staging con CORS wildcard: rechaza.
    expect(() => assertTransportConfig(cfg({ profile: 'staging', tls_terminated_by_proxy: true, cors_allowed_origins: ['*'] }))).toThrow(/wildcard/);
    // staging bind no-loopback sin TLS propio: rechaza.
    expect(() => assertTransportConfig(cfg({ profile: 'staging', host: '0.0.0.0' }))).toThrow(/Perfil production/);
    // staging detras de proxy con CORS TLS valido: no lanza.
    expect(() => assertTransportConfig(cfg({ profile: 'staging', tls_terminated_by_proxy: true, cors_allowed_origins: ['https://app.example.com'] }))).not.toThrow();
  } finally {
    await harness.cleanup();
  }
});

test('4. perfil production sigue fail-closed (sin regresion por los nuevos perfiles)', async () => {
  const harness = await createM31Harness('m46production');
  try {
    const cfg = (over: Partial<ApiServerConfig>) => baseOver(harness, over);
    expect(() => assertTransportConfig(cfg({ profile: 'production' }))).toThrow(TransportConfigError);
    expect(() => assertTransportConfig(cfg({ profile: 'production', tls: { cert_path: 'c.pem', key_path: 'k.pem' } }))).not.toThrow();
    expect(() => assertTransportConfig(cfg({}))).not.toThrow(); // defecto development
  } finally {
    await harness.cleanup();
  }
});

test('5. desarrollo sigue siendo desarrollo (default, sin TLS obligatorio)', async () => {
  const harness = await createM31Harness('m46development');
  try {
    const cfg = (over: Partial<ApiServerConfig>) => baseOver(harness, over);
    expect(() => assertTransportConfig(cfg({}))).not.toThrow();
    expect(() => assertTransportConfig(cfg({ profile: 'development', host: '0.0.0.0' }))).not.toThrow();
  } finally {
    await harness.cleanup();
  }
});
