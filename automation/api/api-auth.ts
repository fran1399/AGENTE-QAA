/**
 * M-31 - Autenticacion y autorizacion local.
 *
 * Mecanismo implementado: API keys Bearer con hash SHA-256 en configuracion,
 * roles y proyectos autorizados. Es una base local claramente identificada,
 * NO un sistema de identidad empresarial. No hay usuarios inventados ni
 * credenciales en claro.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

import {
  ROLE_PERMISSIONS,
  type ApiKeyConfig,
  type ApiPermission,
  type ApiPrincipal,
  type ApiRole,
} from './api-contracts.js';

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface AuthResult {
  principal?: ApiPrincipal;
  error?: 'MISSING' | 'INVALID' | 'MALFORMED';
}

export function authenticateBearer(
  authorization: string | undefined,
  keys: ApiKeyConfig[],
): AuthResult {
  if (!authorization || authorization.trim().length === 0) return { error: 'MISSING' };
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) return { error: 'MALFORMED' };
  const tokenHash = Buffer.from(hashApiToken(match[1]), 'hex');
  let found: ApiKeyConfig | undefined;
  for (const key of keys) {
    const expected = Buffer.from(key.token_sha256.toLowerCase(), 'hex');
    if (expected.length !== tokenHash.length) continue;
    if (timingSafeEqual(expected, tokenHash) && !found) found = key;
  }
  if (!found) return { error: 'INVALID' };
  return {
    principal: {
      key_id: found.key_id,
      subject: found.subject,
      roles: [...found.roles],
      projects: found.projects ?? [],
      permissions: permissionsForRoles(found.roles),
    },
  };
}

export function permissionsForRoles(roles: ApiRole[]): ApiPermission[] {
  const set = new Set<ApiPermission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role] ?? []) set.add(permission);
  }
  return [...set];
}

export function principalCan(principal: ApiPrincipal | null, permission: ApiPermission): boolean {
  return principal !== null && principal.permissions.includes(permission);
}

export function principalCanAccessProject(
  principal: ApiPrincipal | null,
  projectId: string,
  knownProjects: string[],
): boolean {
  if (!principal) return false;
  if (!knownProjects.includes(projectId)) return false;
  if (principal.projects === '*') return true;
  return principal.projects.includes(projectId);
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retry_after_ms: number;
  reset_at: string;
}

/** Limite de solicitudes en memoria por clave (IP o key_id). No persiste. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
  ) {}

  check(key: string, nowMs = Date.now()): RateLimitDecision {
    const windowStart = nowMs - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > windowStart);
    const allowed = recent.length < this.maxRequests;
    if (allowed) recent.push(nowMs);
    this.hits.set(key, recent);
    const oldest = recent[0] ?? nowMs;
    const reset = oldest + this.windowMs;
    return {
      allowed,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retry_after_ms: allowed ? 0 : Math.max(1, reset - nowMs),
      reset_at: new Date(reset).toISOString(),
    };
  }
}
