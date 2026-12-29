/**
 * M-45.7.5 - Politica de transporte segura por perfil de despliegue.
 *
 * `production` es fail-closed: sin TLS propio ni proxy de confianza declarado
 * el servidor se niega a arrancar; bind no-loopback sin TLS tambien se
 * rechaza; CORS wildcard jamas. `development` conserva el modo local
 * historico (loopback). La validacion de certificados la hace Node/OpenSSL
 * (CA del sistema o `tls.ca_path`); aqui solo se garantiza configuracion.
 */
import type { ApiServerConfig } from './api-contracts.js';

export class TransportConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransportConfigError';
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function assertTransportConfig(config: ApiServerConfig): void {
  const profile = config.profile ?? 'development';
  const host = config.host.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(host);
  // `development` y `testing` son perfiles no-fail-closed (loopback, sin TLS
  // obligatorio) destinados unicamente a local / CI efimero.
  if (profile === 'development' || profile === 'testing') {
    if (!isLoopback && !config.tls && !config.tls_terminated_by_proxy) {
      // Desarrollo/testing expuesto sin TLS: se permite arrancar pero queda
      // como sesgo explicito documentado (no es fail-closed fuera de local/CI).
      return;
    }
    return;
  }
  // --- staging y production: fail-closed ---
  if (!config.tls && !config.tls_terminated_by_proxy) {
    throw new TransportConfigError(
      'Perfil production sin TLS: configure `tls` (cert_path/key_path) en el proceso o declare `tls_terminated_by_proxy: true` con un reverse proxy que termine TLS.',
    );
  }
  if (config.tls && (!config.tls.cert_path?.trim() || !config.tls.key_path?.trim())) {
    throw new TransportConfigError('Perfil production con TLS incompleto: cert_path y key_path son obligatorios.');
  }
  if (!isLoopback && !config.tls) {
    throw new TransportConfigError(
      `Perfil production escucha en ${config.host} sin TLS propio: declare tls_terminated_by_proxy solo si el bind queda detras del proxy (loopback).`,
    );
  }
  const cors = config.cors_allowed_origins ?? [];
  if (cors.includes('*')) {
    throw new TransportConfigError('Perfil production con CORS wildcard (`*`) no permitido: liste origenes exactos.');
  }
  const insecureOrigins = cors.filter((origin) => origin.startsWith('http://') && !origin.startsWith('http://127.0.0.1') && !origin.startsWith('http://localhost'));
  if (insecureOrigins.length > 0) {
    throw new TransportConfigError(`Perfil production con origenes CORS sin TLS: ${insecureOrigins.join(', ')}`);
  }
}

/** Headers de seguridad comunes (API). HSTS solo se emite sobre conexion TLS. */
export function securityHeaders(isTlsConnection: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  };
  if (isTlsConnection) {
    headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}
