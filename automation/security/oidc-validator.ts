/**
 * M-39 - Validacion OIDC desacoplada del proveedor.
 *
 * Implementa un validador de ID tokens (JWT) contra una configuracion JWKS y un
 * mapeo explicito de grupos a roles internos. No implementa un IdP ni declara
 * MFA: eso depende del proveedor externo.
 */
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from 'node:crypto';

import type { ApiRole } from '../api/api-contracts.js';

export interface OidcJwk {
  kty: 'RSA' | 'oct';
  kid: string;
  alg?: string;
  n?: string;
  e?: string;
  k?: string;
}

export interface OidcProviderConfig {
  provider_id: string;
  issuer: string;
  audience: string | string[];
  jwks: { keys: OidcJwk[] };
  enabled: boolean;
  algorithms?: Array<'RS256' | 'HS256'>;
  clock_skew_seconds?: number;
  role_claim?: string;
  group_role_map?: Record<string, ApiRole[]>;
  project_scopes?: string[] | '*';
}

export interface OidcClaims {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nbf?: number;
  nonce?: string;
  email?: string;
  preferred_username?: string;
  groups?: string[];
  [key: string]: unknown;
}

export class OidcValidationError extends Error {
  constructor(readonly code: 'MALFORMED' | 'ALGORITHM' | 'KEY_NOT_FOUND' | 'SIGNATURE' | 'EXPIRED' | 'NOT_YET_VALID' | 'ISSUER' | 'AUDIENCE' | 'NONCE' | 'PROVIDER_DISABLED', message: string) {
    super(message); this.name = 'OidcValidationError';
  }
}

function decodeJson(segment: string): Record<string, unknown> {
  try { return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>; }
  catch { throw new OidcValidationError('MALFORMED', 'Segmento JWT invalido'); }
}

export function validateOidcToken(
  token: string,
  provider: OidcProviderConfig,
  options: { nowMs?: number; nonce?: string } = {},
): OidcClaims {
  if (!provider.enabled) throw new OidcValidationError('PROVIDER_DISABLED', `Proveedor ${provider.provider_id} deshabilitado`);
  const parts = token.split('.');
  if (parts.length !== 3) throw new OidcValidationError('MALFORMED', 'JWT debe tener 3 segmentos');
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJson(headerB64) as { alg?: string; kid?: string; typ?: string };
  const claims = decodeJson(payloadB64) as OidcClaims;
  const allowed = provider.algorithms ?? ['RS256'];
  if (!header.alg || !allowed.includes(header.alg as 'RS256' | 'HS256') || header.alg === 'none') {
    throw new OidcValidationError('ALGORITHM', `Algoritmo no permitido: ${header.alg ?? 'none'}`);
  }
  const jwk = provider.jwks.keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new OidcValidationError('KEY_NOT_FOUND', `kid no encontrado: ${header.kid}`);
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`);
  const signature = Buffer.from(signatureB64, 'base64url');
  let valid = false;
  if (header.alg === 'HS256') {
    if (jwk.kty !== 'oct' || !jwk.k) throw new OidcValidationError('KEY_NOT_FOUND', 'JWK oct requerido para HS256');
    const expected = createHmac('sha256', Buffer.from(jwk.k, 'base64url')).update(signingInput).digest();
    valid = expected.length === signature.length && timingSafeEqual(expected, signature);
  } else {
    if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new OidcValidationError('KEY_NOT_FOUND', 'JWK RSA requerido para RS256');
    const publicKey = createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
    valid = verifySignature('RSA-SHA256', signingInput, publicKey, signature);
  }
  if (!valid) throw new OidcValidationError('SIGNATURE', 'Firma invalida');
  const now = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const skew = provider.clock_skew_seconds ?? 60;
  if (typeof claims.exp !== 'number' || claims.exp + skew < now) throw new OidcValidationError('EXPIRED', 'Token expirado');
  if (typeof claims.nbf === 'number' && claims.nbf - skew > now) throw new OidcValidationError('NOT_YET_VALID', 'Token aun no valido');
  if (claims.iss !== provider.issuer) throw new OidcValidationError('ISSUER', 'Issuer no coincide');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const expectedAud = Array.isArray(provider.audience) ? provider.audience : [provider.audience];
  if (!audiences.some((aud) => expectedAud.includes(aud))) throw new OidcValidationError('AUDIENCE', 'Audience no coincide');
  if (!claims.sub) throw new OidcValidationError('MALFORMED', 'sub es obligatorio');
  if (options.nonce && claims.nonce !== options.nonce) throw new OidcValidationError('NONCE', 'Nonce no coincide');
  return claims;
}

/** Mapea grupos del IdP a roles internos. Sin mapeo: denegacion por defecto. */
export function mapOidcClaimsToRoles(claims: OidcClaims, provider: OidcProviderConfig): ApiRole[] {
  const claimName = provider.role_claim ?? 'groups';
  const raw = claims[claimName] ?? claims.groups ?? [];
  const groups = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? [raw] : [];
  const roles = new Set<ApiRole>();
  for (const group of groups) {
    for (const role of provider.group_role_map?.[group] ?? []) roles.add(role);
  }
  return [...roles];
}

// ---------------------------------------------------------------------------
// M-43 (Fase D) - Flujo Authorization Code + PKCE contra un IdP OIDC.
// Los utilitarios de abajo implementan el lado cliente (build de URL, PKCE,
// intercambio de codigo, validacion del id_token y mapeo de roles). No hay un
// endpoint HTTP de login cableado todavia: eso exige registrar la app en un
// IdP real autorizado (redirect_uri, client_id/secret) y queda EXTERNAL
// VALIDATION PENDING. Validar un JWT por si solo NO equivale a SSO/MFA.
// ---------------------------------------------------------------------------

export interface OidcClientConfig {
  provider_id: string;
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
  scopes?: string[];
}

export class OidcFlowError extends Error {
  constructor(readonly code: 'STATE_MISMATCH' | 'STATE_REPLAY' | 'STATE_EXPIRED' | 'TOKEN_HTTP' | 'TOKEN_RESPONSE' | 'NETWORK', message: string, readonly details?: unknown) {
    super(message);
    this.name = 'OidcFlowError';
  }
}

function base64Url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

/** Par PKCE (RFC 7636): verifier de 64 caracteres y challenge S256. */
export function createPkcePair(): { verifier: string; challenge: string; method: 'S256' } {
  const verifier = base64Url(randomBytes(48)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  return { verifier, challenge: base64Url(createHash('sha256').update(verifier).digest()), method: 'S256' };
}

export interface OidcIssuedFlow {
  state: string;
  nonce: string;
  verifier: string;
}

/**
 * Store efimero de flujos en curso: el `state` es de un solo uso (anti-replay)
 * y expira por TTL. En un despliegue multi-instancia deberia vivir en el store
 * compartido de sesiones (M-34); en esta instancia es memoria del proceso.
 */
export class OidcFlowStore {
  private readonly pending = new Map<string, { verifier: string; nonce: string; expiresAt: number }>();

  constructor(private readonly options: { ttlMs?: number; now?: () => number } = {}) {}

  issue(verifier?: string): OidcIssuedFlow {
    const nowMs = this.options.now ?? Date.now;
    const ttlMs = this.options.ttlMs ?? 10 * 60 * 1000;
    const state = base64Url(randomBytes(32));
    const nonce = base64Url(randomBytes(24));
    const pkce = verifier ? { verifier } : createPkcePair();
    this.pending.set(state, { verifier: pkce.verifier, nonce, expiresAt: nowMs() + ttlMs });
    return { state, nonce, verifier: pkce.verifier };
  }

  consume(state: string): { verifier: string; nonce: string } {
    const entry = this.pending.get(state);
    if (!entry) throw new OidcFlowError('STATE_MISMATCH', 'state desconocido o ya consumido');
    this.pending.delete(state);
    const nowMs = this.options.now ?? Date.now;
    if (nowMs() > entry.expiresAt) throw new OidcFlowError('STATE_EXPIRED', 'state expirado');
    return { verifier: entry.verifier, nonce: entry.nonce };
  }

  get size(): number {
    return this.pending.size;
  }
}

export function buildAuthorizationUrl(
  config: OidcClientConfig,
  flow: { state: string; nonce: string; codeChallenge: string },
): string {
  const url = new URL(config.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.client_id);
  url.searchParams.set('redirect_uri', config.redirect_uri);
  url.searchParams.set('scope', (config.scopes ?? ['openid', 'profile', 'email']).join(' '));
  url.searchParams.set('state', flow.state);
  url.searchParams.set('nonce', flow.nonce);
  url.searchParams.set('code_challenge', flow.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export type OidcFetch = (url: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export async function fetchJwks(jwksUri: string, fetchFn: OidcFetch = fetch as OidcFetch, timeoutMs = 5000): Promise<OidcJwk[]> {
  let response;
  try {
    response = await fetchFn(jwksUri, { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new OidcFlowError('NETWORK', `JWKS no disponible: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new OidcFlowError('NETWORK', `JWKS respondio HTTP ${response.status}`);
  const body = await response.json() as { keys?: unknown };
  if (!Array.isArray(body.keys)) throw new OidcFlowError('TOKEN_RESPONSE', 'JWKS sin arreglo keys');
  return body.keys as OidcJwk[];
}

export interface OidcExchangeResult {
  claims: OidcClaims;
  roles: ApiRole[];
  provider_id: string;
}

/**
 * Intercambia el `code` por tokens en el endpoint del IdP y valida el id_token
 * (firma, issuer, audience, expiracion y nonce). El `client_secret`, si existe,
 * solo viaja en la cabecera Authorization del POST al token endpoint.
 */
export async function exchangeCodeForToken(
  client: OidcClientConfig,
  provider: OidcProviderConfig,
  input: { code: string; verifier: string; nonce?: string },
  options: { fetchFn?: OidcFetch; timeoutMs?: number } = {},
): Promise<OidcExchangeResult> {
  if (!provider.enabled) throw new OidcValidationError('PROVIDER_DISABLED', `Proveedor ${provider.provider_id} deshabilitado`);
  const fetchFn = options.fetchFn ?? (fetch as OidcFetch);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: client.redirect_uri,
    client_id: client.client_id,
    code_verifier: input.verifier,
  });
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
  };
  if (client.client_secret) {
    headers.authorization = `Basic ${Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64')}`;
  }
  let response;
  try {
    response = await fetchFn(client.token_endpoint, {
      method: 'POST',
      headers,
      body: body.toString(),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
    });
  } catch (error) {
    throw new OidcFlowError('NETWORK', `Token endpoint no disponible: ${error instanceof Error ? error.message : String(error)}`);
  }
  const payload = await response.json().catch(() => null) as { id_token?: unknown; error?: unknown } | null;
  if (!response.ok) {
    throw new OidcFlowError('TOKEN_HTTP', `Token endpoint respondio HTTP ${response.status}`, {
      status: response.status,
      error: typeof payload?.error === 'string' ? payload.error : undefined,
    });
  }
  if (!payload || typeof payload.id_token !== 'string' || !payload.id_token) {
    throw new OidcFlowError('TOKEN_RESPONSE', 'Respuesta del token endpoint sin id_token');
  }
  const claims = validateOidcToken(payload.id_token, provider, input.nonce ? { nonce: input.nonce } : {});
  return { claims, roles: mapOidcClaimsToRoles(claims, provider), provider_id: provider.provider_id };
}

export function oidcProviderReadiness(provider: OidcProviderConfig): Record<string, unknown> {
  return {
    provider_id: provider.provider_id,
    enabled: provider.enabled,
    issuer: provider.issuer,
    jwks_keys: provider.jwks.keys.length,
    role_mappings: Object.keys(provider.group_role_map ?? {}).length,
    mfa: 'DELEGATED_TO_IDP_NOT_VERIFIED',
    sso: 'TOKEN_VALIDATION_LIBRARY_ONLY; interactive login requires an external IdP',
  };
}
