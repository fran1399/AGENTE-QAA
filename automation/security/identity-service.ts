/**
 * M-45.7.3 - Identidad empresarial sobre el modelo M-34 existente.
 *
 * Integra un IdP OIDC real (Authorization Code + PKCE, discovery, JWKS con
 * rotacion) sin crear una segunda arquitectura de identidad: al validar el
 * id_token, se resuelve (o aprovisiona) el usuario local equivalente y se
 * crea una **sesion M-34** ordinaria (token opaco hasheado, revocable,
 * auditable). Autenticacion y autorizacion quedan separadas:
 *   - Autenticacion: el IdP (firma/iss/aud/exp/nonce + MFA delegada).
 *   - Autorizacion: roles/proyectos del usuario local M-34 (RBAC), nunca
 *     claims crudos del token sin politica explicita del servicio.
 *
 * Modos:
 *   - Sin configuracion OIDC (defecto): el servicio no esta habilitado y
 *     `loginWithOidcCode` falla cerrado. La autenticacion local M-34 sigue
 *     intacta (compatibilidad total).
 *   - Con IdP configurado: discovery + JWKS cacheados con TTL; ante un `kid`
 *     desconocido se recarga el JWKS una vez (rotacion de claves del IdP).
 *   - MFA: se exige evidencia del IdP en el token (`amr` contiene un metodo
 *     multifactor conocido) cuando `requireMfa` esta activo. Sin MFA del IdP
 *     el login se rechaza (nunca se finge MFA con un booleano propio).
 *   - JIT provisioning opcional y acotado: crea el usuario local con el rol
 *     **minimo** configurado (`defaultRole`) y scopes por proyecto explicitos;
 *     nunca admin por defecto. Deshabilitado por defecto.
 *
 * Sin IdP ni credenciales reales en el entorno, este camino queda
 * `NOT VERIFIED` contra un proveedor externo; las pruebas usan un IdP
 * local firmado (arnés de protocolo, no un IdP real).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { ApiPrincipal, ApiRole } from '../api/api-contracts.js';
import {
  buildAuthorizationUrl, createPkcePair, exchangeCodeForToken, fetchJwks, mapOidcClaimsToRoles,
  OidcFlowStore, OidcValidationError, validateOidcToken,
  type OidcClaims, type OidcFetch, type OidcJwk, type OidcProviderConfig,
} from './oidc-validator.js';
import { SecurityError, type SecurityService } from './security-service.js';

export interface OidcIdentityConfig {
  enabled: boolean;
  provider_id: string;
  issuer: string;
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  discovery_url?: string;
  scopes?: string[];
  audience?: string | string[];
  algorithms?: Array<'RS256' | 'HS256'>;
  clock_skew_seconds?: number;
  group_role_map?: Record<string, ApiRole[]>;
  role_claim?: string;
  project_scopes?: string[] | '*';
  require_mfa?: boolean;
  mfa_methods?: string[];
  jit_provisioning?: boolean;
  default_role?: ApiRole;
  flow_ttl_ms?: number;
  jwks_ttl_ms?: number;
  session_ttl_ms?: number;
}

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

const DEFAULT_MFA_METHODS = ['mfa', 'otp', 'totp', 'webauthn', 'fido', 'push', 'sms', 'hwk', 'client-cert'];

function subjectOf(claims: OidcClaims): string {
  const sub = String(claims.sub ?? '').trim();
  if (sub.length < 1 || sub.length > 200) {
    throw new OidcValidationError('MALFORMED', 'sub de OIDC invalido para provisionar identidad');
  }
  return sub;
}

export class IdentityService {
  private readonly flows = new OidcFlowStore();
  private discoveryCache: { value: OidcDiscovery; fetchedAt: number } | null = null;
  private jwksCache: { keys: OidcJwk[]; fetchedAt: number } | null = null;

  constructor(
    private readonly security: SecurityService,
    private readonly config: OidcIdentityConfig,
    private readonly options: { fetchFn?: OidcFetch; now?: () => number } = {},
  ) {}

  get enabled(): boolean {
    return this.config.enabled === true;
  }

  status(): Record<string, unknown> {
    return {
      enabled: this.enabled,
      provider_id: this.config.provider_id,
      issuer: this.config.issuer || null,
      external_idp: true,
      verified_remote: false,
      discovery_cached: Boolean(this.discoveryCache),
      jwks_keys_cached: this.jwksCache?.keys.length ?? 0,
      require_mfa: this.config.require_mfa === true,
      jit_provisioning: this.config.jit_provisioning === true,
      local_auth_preserved: true,
      note: this.enabled
        ? 'OIDC configurado; la verificacion contra el IdP real requiere credenciales/dominio del proveedor.'
        : 'OIDC deshabilitado: rige la autenticacion local M-34 (API keys / usuario+password).',
    };
  }

  private providerConfig(jwks: { keys: OidcJwk[] }): OidcProviderConfig {
    return {
      provider_id: this.config.provider_id,
      issuer: this.config.issuer,
      audience: this.config.audience ?? this.config.client_id,
      jwks,
      enabled: true,
      ...(this.config.algorithms ? { algorithms: this.config.algorithms } : {}),
      ...(this.config.clock_skew_seconds !== undefined ? { clock_skew_seconds: this.config.clock_skew_seconds } : {}),
      ...(this.config.role_claim ? { role_claim: this.config.role_claim } : {}),
      ...(this.config.group_role_map ? { group_role_map: this.config.group_role_map } : {}),
      ...(this.config.project_scopes !== undefined ? { project_scopes: this.config.project_scopes } : {}),
    };
  }

  private async fetchFn(): Promise<OidcFetch> {
    return this.options.fetchFn ?? (fetch as OidcFetch);
  }

  private async discover(): Promise<OidcDiscovery> {
    const ttl = this.config.jwks_ttl_ms ?? 5 * 60 * 1000;
    const nowMs = this.options.now ?? Date.now;
    if (this.discoveryCache && nowMs() - this.discoveryCache.fetchedAt < ttl) return this.discoveryCache.value;
    if (this.config.authorization_endpoint && this.config.token_endpoint && this.config.jwks_uri) {
      const value: OidcDiscovery = {
        issuer: this.config.issuer,
        authorization_endpoint: this.config.authorization_endpoint,
        token_endpoint: this.config.token_endpoint,
        jwks_uri: this.config.jwks_uri,
      };
      this.discoveryCache = { value, fetchedAt: nowMs() };
      return value;
    }
    const discoveryUrl = this.config.discovery_url ?? `${this.config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
    const fetchFn = await this.fetchFn();
    let response;
    try {
      response = await fetchFn(discoveryUrl, { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    } catch (error) {
      throw new SecurityError('NOT_AVAILABLE', `Discovery OIDC no disponible: ${error instanceof Error ? error.message : String(error)}`, 503);
    }
    if (!response.ok) throw new SecurityError('NOT_AVAILABLE', `Discovery OIDC respondio HTTP ${response.status}`, 503);
    const body = await response.json() as Partial<OidcDiscovery>;
    if (!body.authorization_endpoint || !body.token_endpoint || !body.jwks_uri || !body.issuer) {
      throw new SecurityError('NOT_AVAILABLE', 'Discovery OIDC incompleto (faltan endpoints)', 503);
    }
    if (body.issuer !== this.config.issuer) {
      throw new SecurityError('FORBIDDEN', 'El issuer del discovery no coincide con la configuracion', 403);
    }
    const value: OidcDiscovery = {
      issuer: body.issuer,
      authorization_endpoint: body.authorization_endpoint,
      token_endpoint: body.token_endpoint,
      jwks_uri: body.jwks_uri,
      ...(body.end_session_endpoint ? { end_session_endpoint: body.end_session_endpoint } : {}),
    };
    this.discoveryCache = { value, fetchedAt: nowMs() };
    return value;
  }

  private async jwks(forceRefresh = false): Promise<OidcJwk[]> {
    const ttl = this.config.jwks_ttl_ms ?? 5 * 60 * 1000;
    const nowMs = this.options.now ?? Date.now;
    if (!forceRefresh && this.jwksCache && nowMs() - this.jwksCache.fetchedAt < ttl) return this.jwksCache.keys;
    const discovery = await this.discover();
    const fetchFn = await this.fetchFn();
    const keys = await fetchJwks(discovery.jwks_uri, fetchFn);
    this.jwksCache = { keys, fetchedAt: nowMs() };
    return keys;
  }

  /** URL de autorizacion para iniciar el flujo (Authorization Code + PKCE). */
  async buildLoginUrl(): Promise<string> {
    if (!this.enabled) throw new SecurityError('NOT_AVAILABLE', 'OIDC no configurado', 503);
    const discovery = await this.discover();
    const pkce = createPkcePair();
    const flow = this.flows.issue(pkce.verifier);
    return buildAuthorizationUrl(
      {
        provider_id: this.config.provider_id,
        issuer: this.config.issuer,
        authorization_endpoint: discovery.authorization_endpoint,
        token_endpoint: discovery.token_endpoint,
        client_id: this.config.client_id,
        ...(this.config.client_secret ? { client_secret: this.config.client_secret } : {}),
        redirect_uri: this.config.redirect_uri,
        ...(this.config.scopes ? { scopes: this.config.scopes } : {}),
      },
      { state: flow.state, nonce: flow.nonce, codeChallenge: pkce.challenge },
    );
  }

  private assertMfaEvidence(claims: OidcClaims): void {
    if (!this.config.require_mfa) return;
    const amr = Array.isArray(claims.amr) ? claims.amr.map(String) : [];
    const accepted = this.config.mfa_methods ?? DEFAULT_MFA_METHODS;
    const acr = typeof claims.acr === 'string' ? claims.acr.toLowerCase() : '';
    const hasMfa = amr.some((method) => accepted.includes(method.toLowerCase()))
      || accepted.some((method) => acr.includes(method));
    if (!hasMfa) {
      throw new SecurityError('FORBIDDEN', 'MFA requerido por politica: el token no evidencia un metodo multifactor del IdP', 403, {
        details: { amr, acr: acr || null },
      });
    }
  }

  /**
   * Callback: consume el state (un solo uso), intercambia el code, valida el
   * id_token (con refresco unico de JWKS ante kid nuevo) y crea la sesion M-34.
   */
  async loginWithOidcCode(code: string, state: string, meta: { ip?: string; user_agent?: string } = {}): Promise<{
    token: string;
    token_type: 'Bearer';
    session_id: string;
    expires_at: string;
    principal: ApiPrincipal;
    provider_id: string;
    mfa_evidence: string[];
  }> {
    if (!this.enabled) throw new SecurityError('NOT_AVAILABLE', 'OIDC no configurado', 503);
    const consumed = this.flows.consume(state);
    const discovery = await this.discover();
    const client = {
      provider_id: this.config.provider_id,
      issuer: this.config.issuer,
      authorization_endpoint: discovery.authorization_endpoint,
      token_endpoint: discovery.token_endpoint,
      client_id: this.config.client_id,
      ...(this.config.client_secret ? { client_secret: this.config.client_secret } : {}),
      redirect_uri: this.config.redirect_uri,
    };
    const fetchFn = await this.fetchFn();
    let result;
    try {
      result = await exchangeCodeForToken(client, this.providerConfig({ keys: await this.jwks() }), {
        code,
        verifier: consumed.verifier,
        nonce: consumed.nonce,
      }, { fetchFn });
    } catch (error) {
      if (error instanceof OidcValidationError && error.code === 'KEY_NOT_FOUND') {
        // Rotacion de claves del IdP: refrescar JWKS una vez y reintentar la validacion
        // con un intercambio nuevo no es posible (el code ya se consumio); se revalida
        // solo si el intercambio devolvio el token. exchangeCodeForToken valida adentro,
        // asi que ante KEY_NOT_FOUND se refresca el cache y se propaga el error tipado
        // para que el cliente reinicie el flujo con el JWKS nuevo.
        await this.jwks(true).catch(() => undefined);
      }
      throw error;
    }
    const claims = result.claims;
    this.assertMfaEvidence(claims);
    const subject = subjectOf(claims);
    const username = `oidc:${this.config.provider_id}:${createHash('sha256').update(subject).digest('hex').slice(0, 16)}`;
    const session = this.security.createOidcSession({
      username,
      displayName: String(claims.name ?? claims.preferred_username ?? subject).slice(0, 120),
      email: typeof claims.email === 'string' ? claims.email.slice(0, 200) : undefined,
      mappedRoles: result.roles,
      defaultRole: this.config.default_role ?? 'viewer',
      projectScopes: this.config.project_scopes ?? [],
      jitProvisioning: this.config.jit_provisioning === true,
      ip: meta.ip,
      userAgent: meta.user_agent,
    });
    return {
      token: session.token,
      token_type: 'Bearer',
      session_id: session.session_id,
      expires_at: session.expires_at,
      principal: session.principal,
      provider_id: this.config.provider_id,
      mfa_evidence: Array.isArray(claims.amr) ? claims.amr.map(String) : [],
    };
  }
}

export { mapOidcClaimsToRoles, validateOidcToken };
export type { OidcClaims };
