/**
 * M-34 - Servicio de identidad, RBAC, sesiones, API keys, politicas y aprobaciones.
 *
 * Este servicio es la autoridad de seguridad administrativa. La API M-31 lo
 * consulta para autenticar y para aplicar politicas antes de operaciones
 * sensibles. No reemplaza las aprobaciones de M-26/M-30: las complementa para
 * operaciones administrativas.
 */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

import {
  API_PERMISSIONS,
  ROLE_PERMISSIONS,
  type ApiKeyConfig,
  type ApiPermission,
  type ApiPrincipal,
  type ApiRole,
} from '../api/api-contracts.js';
import {
  type AdminApproval,
  type PolicyDecision,
  type PolicyRecord,
  type PolicyRules,
  type PublicApiKey,
  type PublicSession,
  type PublicUser,
  type SecurityEvent,
  type SecurityState,
  type SessionRecord,
  type UserRecord,
  type UserStatus,
} from './security-contracts.js';
import { SecurityStore } from './security-store.js';

export class SecurityError extends Error {
  constructor(
    readonly code: 'VALIDATION_ERROR' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'APPROVAL_REQUIRED' | 'RATE_LIMITED' | 'NOT_AVAILABLE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'SecurityError';
  }
}

export interface SecurityServiceOptions {
  rootDir: string;
  repoRoot: string;
  bootstrapKeys: ApiKeyConfig[];
  knownProjects: string[];
  now?: () => string;
  sessionTtlMs?: number;
  maxFailedLogins?: number;
  lockoutMs?: number;
}

export interface LoginResult {
  token: string;
  token_type: 'Bearer';
  session_id: string;
  expires_at: string;
  principal: ApiPrincipal;
}

export interface AuthAttempt {
  principal?: ApiPrincipal;
  error?: 'MISSING' | 'INVALID' | 'EXPIRED' | 'BLOCKED';
}

const DEFAULT_POLICY_ID = 'POLICY-DEFAULT-SECURITY';
const SESSION_PREFIX = 'qaa_sess_';
const API_KEY_PREFIX = 'qaa_key_';

function nowIso(): string { return new Date().toISOString(); }

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a.toLowerCase(), 'hex');
  const bb = Buffer.from(b.toLowerCase(), 'hex');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`).join(',')}}`;
}

function hashPassword(password: string): UserRecord['password'] {
  const salt = randomBytes(16);
  const n = 16384;
  const r = 8;
  const p = 1;
  const keyLength = 64;
  const hash = scryptSync(password, salt, keyLength, { N: n, r, p });
  return {
    algorithm: 'scrypt',
    salt_hex: salt.toString('hex'),
    hash_hex: hash.toString('hex'),
    key_length: keyLength,
    n,
    r,
    p,
  };
}

function verifyPassword(password: string, credential: UserRecord['password']): boolean {
  if (!credential || credential.algorithm !== 'scrypt') return false;
  const salt = Buffer.from(credential.salt_hex, 'hex');
  const expected = Buffer.from(credential.hash_hex, 'hex');
  const actual = scryptSync(password, salt, credential.key_length, {
    N: credential.n,
    r: credential.r,
    p: credential.p,
  });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function publicUser(user: UserRecord): PublicUser {
  return {
    user_id: user.user_id,
    username: user.username,
    display_name: user.display_name,
    email: user.email,
    status: user.status,
    roles: [...user.roles],
    project_scopes: user.project_scopes,
    created_at: user.created_at,
    updated_at: user.updated_at,
    last_login_at: user.last_login_at,
    locked_until: user.locked_until,
    has_password: Boolean(user.password),
  };
}

function publicSession(session: SessionRecord): PublicSession {
  return {
    session_id: session.session_id,
    user_id: session.user_id,
    status: session.status,
    created_at: session.created_at,
    expires_at: session.expires_at,
    last_seen_at: session.last_seen_at,
    revoked_at: session.revoked_at,
    revoke_reason: session.revoke_reason,
  };
}

function publicApiKey(key: SecurityState['api_keys'][number]): PublicApiKey {
  return {
    key_id: key.key_id,
    user_id: key.user_id,
    name: key.name,
    roles: [...key.roles],
    projects: key.projects,
    created_at: key.created_at,
    expires_at: key.expires_at,
    revoked_at: key.revoked_at,
    revoke_reason: key.revoke_reason,
    last_used_at: key.last_used_at,
  };
}

function defaultPolicy(at: string): PolicyRecord {
  return {
    policy_id: DEFAULT_POLICY_ID,
    name: 'Politica de seguridad por defecto',
    scope: 'GLOBAL',
    enabled: true,
    rules: {
      prohibited_actions: [],
      approval_required_for: [],
      approval_ttl_ms: 15 * 60 * 1000,
      prevent_self_approval: true,
      require_content_binding: true,
      evidence_access: 'PROJECT_ONLY',
      integration_write: 'DENY',
      external_publication: 'DENY',
    },
    created_at: at,
    updated_at: at,
    updated_by: 'system',
    reason: 'Bootstrap seguro: denegacion por defecto para escrituras externas.',
  };
}

export class SecurityService {
  readonly store: SecurityStore;
  private readonly now: () => string;
  private readonly sessionTtlMs: number;
  private readonly maxFailedLogins: number;
  private readonly lockoutMs: number;
  private readonly knownProjects: string[];
  private eventSink?: (event: SecurityEvent) => void;

  constructor(private readonly options: SecurityServiceOptions) {
    this.store = new SecurityStore(options.rootDir);
    this.now = options.now ?? nowIso;
    this.sessionTtlMs = options.sessionTtlMs ?? 8 * 60 * 60 * 1000;
    this.maxFailedLogins = options.maxFailedLogins ?? 5;
    this.lockoutMs = options.lockoutMs ?? 15 * 60 * 1000;
    this.knownProjects = [...options.knownProjects];
    this.bootstrap();
  }

  setEventSink(sink: (event: SecurityEvent) => void): void {
    this.eventSink = sink;
  }

  private bootstrap(): void {
    const at = this.now();
    this.store.update((state) => {
      for (const role of Object.keys(ROLE_PERMISSIONS) as ApiRole[]) {
        if (!state.roles.some((r) => r.role === role)) {
          state.roles.push({
            role,
            description: `Rol ${role} (bootstrap M-31)`,
            permissions: [...ROLE_PERMISSIONS[role]],
            updated_at: at,
            updated_by: 'system',
          });
        }
      }
      if (state.policies.length === 0) state.policies.push(defaultPolicy(at));
      for (const key of this.options.bootstrapKeys) {
        let user = state.users.find((u) => u.username === key.subject);
        if (!user) {
          user = {
            user_id: `USR-${sha256(key.subject).slice(0, 12)}`,
            username: key.subject,
            display_name: key.subject,
            status: 'ACTIVE',
            roles: [...key.roles],
            project_scopes: key.projects ?? [],
            created_at: at,
            updated_at: at,
            failed_login_count: 0,
          };
          state.users.push(user);
        }
        if (!state.api_keys.some((k) => k.key_id === key.key_id)) {
          state.api_keys.push({
            key_id: key.key_id,
            user_id: user.user_id,
            name: `bootstrap-${key.key_id}`,
            token_sha256: key.token_sha256,
            roles: [...key.roles],
            projects: key.projects ?? [],
            created_at: at,
            created_by: 'system',
          });
        }
      }
    });
  }

  private pushEvent(
    state: SecurityState,
    input: Omit<SecurityEvent, 'event_id' | 'timestamp'>,
  ): SecurityEvent {
    const event: SecurityEvent = {
      event_id: `SEC-${randomUUID()}`,
      timestamp: this.now(),
      ...input,
    };
    state.events.push(event);
    if (state.events.length > 5000) state.events = state.events.slice(-4000);
    try { this.eventSink?.(event); } catch { /* la observabilidad no debe romper la operacion de seguridad */ }
    return event;
  }

  private permissionsFromState(state: SecurityState, roles: ApiRole[]): ApiPermission[] {
    const set = new Set<ApiPermission>();
    for (const role of roles) {
      const definition = state.roles.find((r) => r.role === role);
      for (const permission of definition?.permissions ?? []) set.add(permission);
    }
    return [...set];
  }

  authenticate(authorization: string | undefined): AuthAttempt {
    if (!authorization || authorization.trim() === '') return { error: 'MISSING' };
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!match) return { error: 'INVALID' };
    const tokenHash = sha256(match[1]);
    const state = this.store.read();
    const at = this.now();

    let matchedKey: SecurityState['api_keys'][number] | undefined;
    for (const key of state.api_keys) {
      if (key.revoked_at) continue;
      if (key.expires_at && key.expires_at <= at) continue;
      if (safeEqualHex(key.token_sha256, tokenHash)) { matchedKey = key; break; }
    }
    if (matchedKey) {
      const user = state.users.find((u) => u.user_id === matchedKey!.user_id);
      if (!user || user.status !== 'ACTIVE') return { error: 'BLOCKED' };
      return {
        principal: {
          key_id: matchedKey.key_id,
          subject: user.username,
          roles: [...matchedKey.roles],
          projects: matchedKey.projects,
          permissions: this.permissionsFromState(state, matchedKey.roles),
          user_id: user.user_id,
          auth_type: 'API_KEY',
        },
      };
    }

    let matchedSession: SessionRecord | undefined;
    for (const session of state.sessions) {
      if (session.revoked_at || session.status !== 'ACTIVE') continue;
      if (safeEqualHex(session.token_sha256, tokenHash)) { matchedSession = session; break; }
    }
    if (!matchedSession) return { error: 'INVALID' };
    if (matchedSession.expires_at <= at) return { error: 'EXPIRED' };
    const user = state.users.find((u) => u.user_id === matchedSession!.user_id);
    if (!user || user.status !== 'ACTIVE') return { error: 'BLOCKED' };
    return {
      principal: {
        key_id: `SESSION:${matchedSession.session_id}`,
        subject: user.username,
        roles: [...user.roles],
        projects: user.project_scopes,
        permissions: this.permissionsFromState(state, user.roles),
        user_id: user.user_id,
        auth_type: 'SESSION',
        session_id: matchedSession.session_id,
      },
    };
  }

  login(input: { username: string; password: string; ip?: string; user_agent?: string }): LoginResult {
    const username = String(input.username ?? '').trim();
    const password = String(input.password ?? '');
    if (!username || password.length < 1) throw new SecurityError('VALIDATION_ERROR', 'username y password son obligatorios', 400);
    const at = this.now();
    const state = this.store.read();
    const user = state.users.find((u) => u.username === username);
    const genericError = new SecurityError('UNAUTHENTICATED', 'Credenciales invalidas', 401);
    if (!user) {
      // Trabajo equivalente para no revelar por timing si el usuario existe.
      scryptSync(password, Buffer.alloc(16), 64, { N: 16384, r: 8, p: 1 });
      throw genericError;
    }
    if (user.status !== 'ACTIVE') throw new SecurityError('FORBIDDEN', `Usuario ${user.status}`, 403);
    if (user.locked_until && user.locked_until > at) {
      throw new SecurityError('RATE_LIMITED', 'Cuenta bloqueada temporalmente por intentos fallidos', 429, { locked_until: user.locked_until });
    }
    if (!verifyPassword(password, user.password)) {
      this.store.update((stateUpdate) => {
        const target = stateUpdate.users.find((u) => u.user_id === user.user_id);
        if (!target) return;
        target.failed_login_count += 1;
        if (target.failed_login_count >= this.maxFailedLogins) {
          target.locked_until = new Date(new Date(at).getTime() + this.lockoutMs).toISOString();
          target.failed_login_count = 0;
        }
        target.updated_at = at;
        this.pushEvent(stateUpdate, {
          actor: username, project_id: null, action: 'auth.login.failed', resource: `user:${user.user_id}`,
          result: 'DENIED', reason: 'Credenciales invalidas',
        });
      });
      throw genericError;
    }

    const token = `${SESSION_PREFIX}${randomBytes(32).toString('base64url')}`;
    const session: SessionRecord = {
      session_id: `SES-${randomUUID().slice(0, 12)}`,
      user_id: user.user_id,
      token_sha256: sha256(token),
      status: 'ACTIVE',
      created_at: at,
      expires_at: new Date(new Date(at).getTime() + this.sessionTtlMs).toISOString(),
      last_seen_at: at,
      ...(input.ip ? { ip: input.ip } : {}),
      ...(input.user_agent ? { user_agent: input.user_agent.slice(0, 300) } : {}),
    };
    this.store.update((stateUpdate) => {
      const target = stateUpdate.users.find((u) => u.user_id === user.user_id);
      if (target) {
        target.failed_login_count = 0;
        target.locked_until = undefined;
        target.last_login_at = at;
        target.updated_at = at;
      }
      stateUpdate.sessions.push(session);
      this.pushEvent(stateUpdate, {
        actor: username, project_id: null, action: 'auth.login.success', resource: `session:${session.session_id}`,
        result: 'SUCCESS', reason: 'Credenciales validas',
      });
    });
    const principal: ApiPrincipal = {
      key_id: `SESSION:${session.session_id}`,
      subject: user.username,
      roles: [...user.roles],
      projects: user.project_scopes,
      permissions: this.permissionsFromState(state, user.roles),
      user_id: user.user_id,
      auth_type: 'SESSION',
      session_id: session.session_id,
    };
    return { token, token_type: 'Bearer', session_id: session.session_id, expires_at: session.expires_at, principal };
  }


  /**
   * M-45.7.3: crea una sesion M-34 para una identidad ya autenticada por un
   * IdP externo (OIDC). La autorizacion sigue siendo RBAC local: los roles
   * efectivos son la interseccion de los mapeados por el IdP con la policy
   * explicita del servicio; un usuario existente conserva SUS roles/scopes
   * locales (el token nunca escala privilegios por si solo). Sin usuario
   * local y con JIT deshabilitado, se rechaza. Con JIT, se aprovisiona con
   * el rol minimo configurado (nunca admin).
   */
  createOidcSession(input: {
    username: string;
    displayName: string;
    email?: string;
    mappedRoles: ApiRole[];
    defaultRole: ApiRole;
    projectScopes: string[] | '*';
    jitProvisioning: boolean;
    ip?: string;
    userAgent?: string;
  }): { token: string; session_id: string; expires_at: string; principal: ApiPrincipal } {
    const at = this.now();
    const state = this.store.read();
    let user = state.users.find((u) => u.username === input.username);
    const provisioned = !user;
    if (!user) {
      if (!input.jitProvisioning) {
        throw new SecurityError('FORBIDDEN', 'Usuario OIDC sin cuenta local y JIT deshabilitado', 403);
      }
      if (input.defaultRole === 'admin') {
        throw new SecurityError('VALIDATION_ERROR', 'El rol por defecto JIT no puede ser admin', 400);
      }
      user = {
        user_id: `USR-${randomUUID().slice(0, 12)}`,
        username: input.username,
        display_name: input.displayName,
        ...(input.email ? { email: input.email } : {}),
        status: 'ACTIVE',
        roles: [input.defaultRole],
        project_scopes: input.projectScopes,
        created_at: at,
        updated_at: at,
        failed_login_count: 0,
      };
    }
    if (user.status !== 'ACTIVE') {
      throw new SecurityError('FORBIDDEN', `Usuario ${user.status}`, 403);
    }
    // Interseccion politica: rol efectivo solo si esta en el mapeo del IdP
    // Y asignado localmente (o es el default de aprovisionamiento JIT).
    const localRoles = user.roles;
    const effectiveRoles = provisioned
      ? [...new Set([input.defaultRole, ...input.mappedRoles.filter((r) => r !== 'admin')])]
      : localRoles.filter((r) => input.mappedRoles.includes(r));
    const token = `${SESSION_PREFIX}${randomBytes(32).toString('base64url')}`;
    const session: SessionRecord = {
      session_id: `SES-${randomUUID().slice(0, 12)}`,
      user_id: user.user_id,
      token_sha256: sha256(token),
      status: 'ACTIVE',
      created_at: at,
      expires_at: new Date(new Date(at).getTime() + this.sessionTtlMs).toISOString(),
      last_seen_at: at,
      ...(input.ip ? { ip: input.ip } : {}),
      ...(input.userAgent ? { user_agent: input.userAgent.slice(0, 300) } : {}),
    };
    this.store.update((stateUpdate) => {
      if (provisioned) stateUpdate.users.push(user);
      const target = stateUpdate.users.find((u) => u.user_id === user.user_id);
      if (target) {
        target.failed_login_count = 0;
        target.locked_until = undefined;
        target.last_login_at = at;
        target.updated_at = at;
      }
      stateUpdate.sessions.push(session);
      this.pushEvent(stateUpdate, {
        actor: input.username, project_id: null, action: 'auth.oidc.login.success',
        resource: `session:${session.session_id}`, result: 'SUCCESS',
        reason: provisioned ? 'OIDC JIT provisioned' : 'OIDC authenticated',
      });
    });
    const principal: ApiPrincipal = {
      key_id: `SESSION:${session.session_id}`,
      subject: user.username,
      roles: effectiveRoles.length ? effectiveRoles : ['viewer' as ApiRole],
      projects: user.project_scopes,
      permissions: this.permissionsFromState(state, effectiveRoles.length ? effectiveRoles : ['viewer' as ApiRole]),
      user_id: user.user_id,
      auth_type: 'SESSION',
      session_id: session.session_id,
    };
    return { token, session_id: session.session_id, expires_at: session.expires_at, principal };
  }
  logout(principal: ApiPrincipal, reason = 'logout'): void {
    if (!principal.session_id) return;
    this.revokeSession(principal.session_id, principal, reason);
  }

  private sessionView(session: SessionRecord): PublicSession {
    const view = publicSession(session);
    if (view.status === 'ACTIVE' && view.expires_at <= this.now()) view.status = 'EXPIRED';
    return view;
  }

  listSessions(input: { user_id?: string; actor: ApiPrincipal; status?: string }): PublicSession[] {
    const state = this.store.read();
    const canSeeAll = input.actor.permissions.includes('sessions:read') || input.actor.permissions.includes('sessions:revoke');
    const targetUserId = canSeeAll ? input.user_id : input.actor.user_id;
    return state.sessions
      .filter((s) => (!targetUserId || s.user_id === targetUserId) && (!input.status || s.status === input.status))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((session) => this.sessionView(session));
  }

  revokeSession(sessionId: string, actor: ApiPrincipal, reason: string): PublicSession {
    const at = this.now();
    const result = this.store.update((state) => {
      const session = state.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw new SecurityError('NOT_FOUND', `Sesion no encontrada: ${sessionId}`, 404);
      const self = actor.session_id === session.session_id;
      if (!self && !actor.permissions.includes('sessions:revoke')) {
        throw new SecurityError('FORBIDDEN', 'No puede revocar sesiones de otros usuarios', 403);
      }
      if (session.status !== 'ACTIVE') return this.sessionView(session);
      session.status = 'REVOKED';
      session.revoked_at = at;
      session.revoked_by = actor.subject;
      session.revoke_reason = reason;
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'auth.session.revoked', resource: `session:${sessionId}`,
        result: 'SUCCESS', reason,
      });
      return this.sessionView(session);
    });
    return result;
  }

  listUsers(): PublicUser[] {
    return this.store.read().users.map(publicUser);
  }

  getUser(userId: string): PublicUser {
    const user = this.store.read().users.find((u) => u.user_id === userId);
    if (!user) throw new SecurityError('NOT_FOUND', `Usuario no encontrado: ${userId}`, 404);
    return publicUser(user);
  }

  createUser(input: {
    username: string;
    display_name: string;
    password: string;
    roles: ApiRole[];
    project_scopes: string[] | '*';
    email?: string;
  }, actor: ApiPrincipal): PublicUser {
    const username = String(input.username ?? '').trim();
    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) throw new SecurityError('VALIDATION_ERROR', 'username invalido', 400);
    if (String(input.password ?? '').length < 10) throw new SecurityError('VALIDATION_ERROR', 'password debe tener al menos 10 caracteres', 400);
    const roles = this.validateRoles(input.roles ?? []);
    this.assertScopeAllowed(input.project_scopes ?? [], actor);
    this.assertCanGrantRoles(roles, actor);
    const at = this.now();
    const password = hashPassword(input.password);
    return this.store.update((state) => {
      if (state.users.some((u) => u.username === username)) {
        throw new SecurityError('CONFLICT', `Usuario ya existe: ${username}`, 409);
      }
      const user: UserRecord = {
        user_id: `USR-${randomUUID().slice(0, 12)}`,
        username,
        display_name: String(input.display_name ?? username).slice(0, 120),
        email: input.email ? String(input.email).slice(0, 200) : undefined,
        status: 'ACTIVE',
        roles,
        project_scopes: input.project_scopes,
        password,
        created_at: at,
        updated_at: at,
        failed_login_count: 0,
      };
      state.users.push(user);
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.user.created', resource: `user:${user.user_id}`,
        result: 'SUCCESS', reason: 'Alta de usuario', metadata: { roles, project_scopes: input.project_scopes },
      });
      return publicUser(user);
    });
  }

  updateUserRoles(userId: string, changes: { add?: ApiRole[]; remove?: ApiRole[] }, actor: ApiPrincipal): PublicUser {
    const add = this.validateRoles(changes.add ?? []);
    const remove = this.validateRoles(changes.remove ?? []);
    return this.store.update((state) => {
      this.assertCanGrantRoles(add, actor, state);
      const user = state.users.find((u) => u.user_id === userId);
      if (!user) throw new SecurityError('NOT_FOUND', `Usuario no encontrado: ${userId}`, 404);
      const next = new Set([...user.roles.filter((r) => !remove.includes(r)), ...add]);
      if (next.size === 0) throw new SecurityError('VALIDATION_ERROR', 'El usuario debe conservar al menos un rol', 400);
      if (user.roles.includes('admin') && !next.has('admin')) {
        const admins = state.users.filter((u) => u.status === 'ACTIVE' && u.roles.includes('admin'));
        if (admins.length <= 1) throw new SecurityError('CONFLICT', 'No se puede quitar ADMIN al ultimo administrador activo', 409);
      }
      user.roles = [...next] as ApiRole[];
      user.updated_at = this.now();
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.user.roles_changed', resource: `user:${userId}`,
        result: 'SUCCESS', reason: 'Cambio de roles', metadata: { add, remove, final: user.roles },
      });
      return publicUser(user);
    });
  }

  updateUserStatus(userId: string, status: UserStatus, actor: ApiPrincipal, reason: string): PublicUser {
    if (!['ACTIVE', 'INACTIVE', 'BLOCKED'].includes(status)) throw new SecurityError('VALIDATION_ERROR', 'status invalido', 400);
    if (userId === actor.user_id && status !== 'ACTIVE') throw new SecurityError('CONFLICT', 'No puede desactivar su propio usuario', 409);
    return this.store.update((state) => {
      const user = state.users.find((u) => u.user_id === userId);
      if (!user) throw new SecurityError('NOT_FOUND', `Usuario no encontrado: ${userId}`, 404);
      if (user.roles.includes('admin') && status !== 'ACTIVE') {
        const admins = state.users.filter((u) => u.status === 'ACTIVE' && u.roles.includes('admin'));
        if (admins.length <= 1) throw new SecurityError('CONFLICT', 'No se puede desactivar al ultimo administrador activo', 409);
      }
      user.status = status;
      user.updated_at = this.now();
      if (status !== 'ACTIVE') {
        for (const session of state.sessions) {
          if (session.user_id === userId && session.status === 'ACTIVE') {
            session.status = 'REVOKED';
            session.revoked_at = this.now();
            session.revoked_by = actor.subject;
            session.revoke_reason = `Usuario ${status}`;
          }
        }
      }
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.user.status_changed', resource: `user:${userId}`,
        result: 'SUCCESS', reason, metadata: { status },
      });
      return publicUser(user);
    });
  }

  resetPassword(userId: string, newPassword: string, actor: ApiPrincipal): void {
    if (newPassword.length < 10) throw new SecurityError('VALIDATION_ERROR', 'password debe tener al menos 10 caracteres', 400);
    const password = hashPassword(newPassword);
    this.store.update((state) => {
      const user = state.users.find((u) => u.user_id === userId);
      if (!user) throw new SecurityError('NOT_FOUND', `Usuario no encontrado: ${userId}`, 404);
      user.password = password;
      user.updated_at = this.now();
      user.failed_login_count = 0;
      user.locked_until = undefined;
      for (const session of state.sessions) {
        if (session.user_id === userId && session.status === 'ACTIVE') {
          session.status = 'REVOKED';
          session.revoked_at = this.now();
          session.revoked_by = actor.subject;
          session.revoke_reason = 'Password reset';
        }
      }
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.user.password_reset', resource: `user:${userId}`,
        result: 'SUCCESS', reason: 'Reset de password; sesiones revocadas',
      });
    });
  }

  createApiKey(input: {
    user_id: string;
    name: string;
    roles?: ApiRole[];
    projects?: string[] | '*';
    expires_at?: string;
  }, actor: ApiPrincipal): { key: PublicApiKey; secret: string } {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 120) throw new SecurityError('VALIDATION_ERROR', 'name de API key invalido', 400);
    const at = this.now();
    const secret = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const tokenHash = sha256(secret);
    const result = this.store.update((state) => {
      const user = state.users.find((u) => u.user_id === input.user_id);
      if (!user) throw new SecurityError('NOT_FOUND', `Usuario no encontrado: ${input.user_id}`, 404);
      const roles = this.validateRoles(input.roles ?? user.roles);
      if (!roles.every((r) => user.roles.includes(r))) {
        throw new SecurityError('FORBIDDEN', 'La API key no puede tener roles que el usuario no posee', 403);
      }
      this.assertCanGrantRoles(roles, actor, state);
      const projects = input.projects ?? user.project_scopes;
      this.assertScopeAllowed(projects, actor);
      if (user.project_scopes !== '*' && projects !== '*') {
        const outside = projects.filter((p) => !user.project_scopes.includes(p));
        if (outside.length > 0) throw new SecurityError('FORBIDDEN', 'La API key excede el alcance del usuario', 403, { outside });
      }
      const key = {
        key_id: `KEY-${randomUUID().slice(0, 12)}`,
        user_id: user.user_id,
        name,
        token_sha256: tokenHash,
        roles,
        projects,
        created_at: at,
        created_by: actor.subject,
        ...(input.expires_at ? { expires_at: input.expires_at } : {}),
      };
      state.api_keys.push(key);
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.api_key.created', resource: `api_key:${key.key_id}`,
        result: 'SUCCESS', reason: 'Alta de API key', metadata: { user_id: user.user_id, roles, projects },
      });
      return { key: publicApiKey(key), secret };
    });
    return result;
  }

  listApiKeys(userId?: string): PublicApiKey[] {
    return this.store.read().api_keys
      .filter((k) => !userId || k.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(publicApiKey);
  }

  revokeApiKey(keyId: string, actor: ApiPrincipal, reason: string): PublicApiKey {
    return this.store.update((state) => {
      const key = state.api_keys.find((k) => k.key_id === keyId);
      if (!key) throw new SecurityError('NOT_FOUND', `API key no encontrada: ${keyId}`, 404);
      if (key.revoked_at) return publicApiKey(key);
      key.revoked_at = this.now();
      key.revoked_by = actor.subject;
      key.revoke_reason = reason;
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.api_key.revoked', resource: `api_key:${keyId}`,
        result: 'SUCCESS', reason,
      });
      return publicApiKey(key);
    });
  }

  listRoles(): SecurityState['roles'] {
    return this.store.read().roles;
  }

  updateRolePermissions(role: ApiRole, permissions: ApiPermission[], actor: ApiPrincipal): SecurityState['roles'][number] {
    const unknown = permissions.filter((p) => !(API_PERMISSIONS as readonly string[]).includes(p));
    if (unknown.length > 0) throw new SecurityError('VALIDATION_ERROR', `Permisos desconocidos: ${unknown.join(', ')}`, 400);
    if (role === 'admin') {
      const required: ApiPermission[] = ['users:manage', 'roles:manage', 'security:manage'];
      const missing = required.filter((p) => !permissions.includes(p));
      if (missing.length > 0) throw new SecurityError('CONFLICT', `ADMIN debe conservar: ${missing.join(', ')}`, 409);
    }
    const escalations = permissions.filter((p) => !actor.permissions.includes(p));
    if (escalations.length > 0) throw new SecurityError('FORBIDDEN', `No puede otorgar permisos que no posee: ${escalations.join(', ')}`, 403);
    return this.store.update((state) => {
      const definition = state.roles.find((r) => r.role === role);
      if (!definition) throw new SecurityError('NOT_FOUND', `Rol no encontrado: ${role}`, 404);
      definition.permissions = [...new Set(permissions)];
      definition.updated_at = this.now();
      definition.updated_by = actor.subject;
      this.pushEvent(state, {
        actor: actor.subject, project_id: null, action: 'admin.role.permissions_changed', resource: `role:${role}`,
        result: 'SUCCESS', reason: 'Cambio de permisos del rol', metadata: { permissions: definition.permissions },
      });
      return { ...definition };
    });
  }

  listPolicies(projectId?: string): PolicyRecord[] {
    return this.store.read().policies.filter((p) => !projectId || p.scope === 'GLOBAL' || p.project_id === projectId);
  }

  effectivePolicy(projectId: string, state: SecurityState = this.store.read()): PolicyRecord {
    const project = state.policies
      .filter((p) => p.enabled && p.scope === 'PROJECT' && p.project_id === projectId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    if (project) return project;
    const global = state.policies
      .filter((p) => p.enabled && p.scope === 'GLOBAL')
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    return global ?? defaultPolicy(this.now());
  }

  evaluateOperation(projectId: string, operation: string): PolicyDecision {
    const policy = this.effectivePolicy(projectId);
    const reasons: string[] = [];
    let decision: PolicyDecision['decision'] = 'ALLOW';
    if (policy.rules.prohibited_actions.includes(operation)) {
      decision = 'DENY';
      reasons.push(`Operacion prohibida por politica ${policy.policy_id}`);
    } else if (operation === 'evidence:read' && policy.rules.evidence_access === 'DENY') {
      decision = 'DENY';
      reasons.push(`Acceso a evidencias denegado por politica ${policy.policy_id}`);
    } else if (operation.startsWith('integrations:write') && policy.rules.integration_write !== 'DENY') {
      decision = policy.rules.integration_write === 'APPROVAL' ? 'REQUIRE_APPROVAL' : 'ALLOW';
      reasons.push(`Integraciones: ${policy.rules.integration_write} por politica ${policy.policy_id}`);
    } else if (operation.startsWith('external:publication') && policy.rules.external_publication !== 'DENY') {
      decision = policy.rules.external_publication === 'APPROVAL' ? 'REQUIRE_APPROVAL' : 'ALLOW';
      reasons.push(`Publicacion externa: ${policy.rules.external_publication} por politica ${policy.policy_id}`);
    } else if (policy.rules.approval_required_for.includes(operation)) {
      decision = 'REQUIRE_APPROVAL';
      reasons.push(`Operacion requiere aprobacion por politica ${policy.policy_id}`);
    } else {
      reasons.push(`Permitida por politica ${policy.policy_id}`);
    }
    return { decision, operation, project_id: projectId, policy_id: policy.policy_id, reasons, rules: policy.rules };
  }

  upsertPolicy(input: {
    policy_id?: string;
    name: string;
    scope: 'GLOBAL' | 'PROJECT';
    project_id?: string;
    enabled?: boolean;
    rules: Partial<PolicyRules>;
    reason: string;
  }, actor: ApiPrincipal, approvalId?: string): {
    approval_required: boolean;
    approval?: AdminApproval;
    policy?: PolicyRecord;
  } {
    if (input.scope === 'PROJECT' && (!input.project_id || !this.knownProjects.includes(input.project_id))) {
      throw new SecurityError('VALIDATION_ERROR', 'project_id invalido para politica PROJECT', 400);
    }
    const payload = {
      policy_id: input.policy_id ?? null,
      name: input.name,
      scope: input.scope,
      project_id: input.project_id ?? null,
      enabled: input.enabled ?? true,
      rules: input.rules,
      reason: input.reason,
    };
    const result = this.mutateWithGate('policies:manage', input.project_id ?? 'GLOBAL', payload, actor, approvalId, (state) => {
      const at = this.now();
      const existing = input.policy_id ? state.policies.find((p) => p.policy_id === input.policy_id) : undefined;
      const baseRules = existing?.rules ?? defaultPolicy(at).rules;
      const rules: PolicyRules = {
        ...baseRules,
        ...input.rules,
        prohibited_actions: input.rules.prohibited_actions ?? baseRules.prohibited_actions,
        approval_required_for: input.rules.approval_required_for ?? baseRules.approval_required_for,
      };
      for (const key of ['max_execution_ms', 'max_budget_resource_units', 'max_retries', 'max_concurrency'] as const) {
        const value = rules[key];
        if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
          throw new SecurityError('VALIDATION_ERROR', `${key} debe ser entero >= 0`, 400);
        }
      }
      if (!Number.isInteger(rules.approval_ttl_ms) || rules.approval_ttl_ms < 1000) {
        throw new SecurityError('VALIDATION_ERROR', 'approval_ttl_ms debe ser >= 1000', 400);
      }
      const policy: PolicyRecord = existing ?? {
        policy_id: input.policy_id ?? `POL-${randomUUID().slice(0, 8)}`,
        name: input.name,
        scope: input.scope,
        project_id: input.project_id,
        enabled: input.enabled ?? true,
        rules,
        created_at: at,
        updated_at: at,
        updated_by: actor.subject,
        reason: input.reason,
      };
      policy.name = input.name;
      policy.scope = input.scope;
      policy.project_id = input.project_id;
      policy.enabled = input.enabled ?? true;
      policy.rules = rules;
      policy.updated_at = at;
      policy.updated_by = actor.subject;
      policy.reason = input.reason;
      if (!existing) state.policies.push(policy);
      this.pushEvent(state, {
        actor: actor.subject, project_id: input.project_id ?? null, action: 'admin.policy.updated',
        resource: `policy:${policy.policy_id}`, result: 'SUCCESS', reason: input.reason,
        metadata: { scope: policy.scope, enabled: policy.enabled },
      });
      return { ...policy };
    });
    if (result.approval_required) return { approval_required: true, approval: result.approval };
    return { approval_required: false, policy: result.result as PolicyRecord };
  }

  private mutateWithGate<T>(
    operation: string,
    projectId: string,
    payload: Record<string, unknown>,
    actor: ApiPrincipal,
    approvalId: string | undefined,
    mutate: (state: SecurityState) => T,
  ): { approval_required: boolean; approval?: AdminApproval; result?: T } {
    const at = this.now();
    return this.store.update((state) => {
      const policy = projectId === 'GLOBAL'
        ? (state.policies.filter((p) => p.enabled && p.scope === 'GLOBAL').sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? defaultPolicy(at))
        : this.effectivePolicy(projectId, state);
      const required = policy.rules.approval_required_for.includes(operation);
      if (!required) return { approval_required: false, result: mutate(state) };
      const payloadHash = sha256(stableStringify(payload));
      if (!approvalId) {
        const approval: AdminApproval = {
          approval_id: `APR-${randomUUID().slice(0, 12)}`,
          project_id: projectId,
          operation,
          payload_hash: payloadHash,
          payload_summary: {
            operation,
            project_id: projectId,
            keys: Object.keys(payload),
            reason: typeof payload.reason === 'string' ? payload.reason : null,
          },
          requested_by: actor.subject,
          requested_at: at,
          expires_at: new Date(new Date(at).getTime() + policy.rules.approval_ttl_ms).toISOString(),
          status: 'PENDING',
          policy_id: policy.policy_id,
        };
        state.admin_approvals.push(approval);
        this.pushEvent(state, {
          actor: actor.subject, project_id: projectId === 'GLOBAL' ? null : projectId,
          action: 'admin.approval.requested', resource: `approval:${approval.approval_id}`,
          result: 'SUCCESS', reason: `Aprobacion requerida para ${operation}`,
          metadata: { payload_hash: payloadHash, policy_id: policy.policy_id },
        });
        return { approval_required: true, approval: { ...approval } };
      }
      const approval = state.admin_approvals.find((a) => a.approval_id === approvalId);
      if (!approval) throw new SecurityError('NOT_FOUND', `Aprobacion no encontrada: ${approvalId}`, 404);
      if (approval.status !== 'APPROVED') throw new SecurityError('CONFLICT', `Aprobacion no esta APPROVED: ${approval.status}`, 409);
      if (approval.expires_at <= at) {
        approval.status = 'EXPIRED';
        throw new SecurityError('CONFLICT', 'Aprobacion expirada', 409);
      }
      if (approval.operation !== operation) throw new SecurityError('FORBIDDEN', 'La aprobacion pertenece a otra operacion', 403);
      if (approval.project_id !== projectId) throw new SecurityError('FORBIDDEN', 'La aprobacion pertenece a otro proyecto/alcance', 403);
      if (policy.rules.require_content_binding && approval.payload_hash !== payloadHash) {
        throw new SecurityError('CONFLICT', 'El contenido de la operacion cambio respecto de la aprobacion', 409);
      }
      if (policy.rules.prevent_self_approval && approval.resolved_by === approval.requested_by) {
        throw new SecurityError('FORBIDDEN', 'Autoaprobacion prohibida por politica', 403);
      }
      approval.status = 'CONSUMED';
      approval.consumed_at = at;
      const result = mutate(state);
      this.pushEvent(state, {
        actor: actor.subject, project_id: projectId === 'GLOBAL' ? null : projectId,
        action: 'admin.approval.consumed', resource: `approval:${approval.approval_id}`,
        result: 'SUCCESS', reason: `Operacion ${operation} ejecutada con aprobacion`,
      });
      return { approval_required: false, approval: { ...approval }, result };
    });
  }

  /**
   * Autoriza una operacion administrativa arbitraria reutilizando politicas y
   * aprobaciones M-34. No aplica la operacion: el llamador la ejecuta solo si
   * `approval_required` es false.
   */
  authorizeAdminOperation(
    operation: string,
    projectId: string,
    payload: Record<string, unknown>,
    actor: ApiPrincipal,
    approvalId?: string,
  ): { approval_required: boolean; approval?: AdminApproval } {
    const result = this.mutateWithGate(operation, projectId, payload, actor, approvalId, () => null);
    return { approval_required: result.approval_required, approval: result.approval };
  }

  listAdminApprovals(query: { project_id?: string; status?: string } = {}): AdminApproval[] {
    return this.store.read().admin_approvals
      .filter((a) => (!query.project_id || a.project_id === query.project_id) && (!query.status || a.status === query.status))
      .sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  }

  resolveAdminApproval(approvalId: string, input: { approved: boolean; reason: string; actor: ApiPrincipal }): AdminApproval {
    if (!input.reason || input.reason.trim().length < 3) throw new SecurityError('VALIDATION_ERROR', 'reason es obligatorio', 400);
    const at = this.now();
    const outcome = this.store.update((state) => {
      const approval = state.admin_approvals.find((a) => a.approval_id === approvalId);
      if (!approval) throw new SecurityError('NOT_FOUND', `Aprobacion no encontrada: ${approvalId}`, 404);
      if (approval.status !== 'PENDING') {
        throw new SecurityError('CONFLICT', `Aprobacion ya resuelta: ${approval.status}`, 409);
      }
      if (approval.expires_at <= at) {
        approval.status = 'EXPIRED';
        this.pushEvent(state, {
          actor: input.actor.subject, project_id: approval.project_id === 'GLOBAL' ? null : approval.project_id,
          action: 'admin.approval.expired', resource: `approval:${approvalId}`, result: 'DENIED', reason: 'Aprobacion expirada',
        });
        return { error: 'EXPIRED' as const };
      }
      const policy = state.policies.find((p) => p.policy_id === approval.policy_id) ?? this.effectivePolicy(approval.project_id, state);
      if (policy.rules.prevent_self_approval && approval.requested_by === input.actor.subject) {
        throw new SecurityError('FORBIDDEN', 'Autoaprobacion prohibida por politica', 403);
      }
      approval.status = input.approved ? 'APPROVED' : 'REJECTED';
      approval.resolved_by = input.actor.subject;
      approval.resolved_at = at;
      approval.resolution_reason = input.reason;
      this.pushEvent(state, {
        actor: input.actor.subject, project_id: approval.project_id === 'GLOBAL' ? null : approval.project_id,
        action: 'admin.approval.resolved', resource: `approval:${approvalId}`, result: 'SUCCESS',
        reason: input.reason, metadata: { decision: approval.status },
      });
      return { approval: { ...approval } };
    });
    if (outcome.error === 'EXPIRED') throw new SecurityError('CONFLICT', 'Aprobacion expirada', 409);
    return outcome.approval;
  }

  listEvents(query: { project_id?: string; actor?: string; result?: string; action?: string; limit?: number; offset?: number } = {}): {
    items: SecurityEvent[]; total: number; limit: number; offset: number; has_more: boolean;
  } {
    const all = this.store.read().events
      .filter((e) => (!query.project_id || e.project_id === query.project_id)
        && (!query.actor || e.actor === query.actor)
        && (!query.result || e.result === query.result)
        && (!query.action || e.action === query.action))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const limit = Math.max(1, Math.min(500, query.limit ?? 50));
    const offset = Math.max(0, query.offset ?? 0);
    return { items: all.slice(offset, offset + limit), total: all.length, limit, offset, has_more: offset + limit < all.length };
  }

  securitySummary(projectId?: string): Record<string, unknown> {
    const state = this.store.read();
    const resolvedProjectId = projectId ?? this.knownProjects[0] ?? 'GLOBAL';
    const policy = this.effectivePolicy(resolvedProjectId, state);
    const activeSessions = state.sessions.filter((s) => s.status === 'ACTIVE' && s.expires_at > this.now()).length;
    const activeKeys = state.api_keys.filter((k) => !k.revoked_at).length;
    const pendingApprovals = state.admin_approvals.filter((a) => a.status === 'PENDING').length;
    const denied = state.events.filter((e) => e.result === 'DENIED' && e.project_id === resolvedProjectId).length;
    return {
      project_id: resolvedProjectId,
      users: { total: state.users.length, active: state.users.filter((u) => u.status === 'ACTIVE').length, blocked: state.users.filter((u) => u.status === 'BLOCKED').length },
      sessions: { active: activeSessions },
      api_keys: { active: activeKeys, revoked: state.api_keys.length - activeKeys },
      roles: state.roles.map((r) => ({ role: r.role, permissions: r.permissions.length })),
      policy: { policy_id: policy.policy_id, scope: policy.scope, enabled: policy.enabled, rules: policy.rules, updated_at: policy.updated_at, updated_by: policy.updated_by, reason: policy.reason },
      approvals: { pending: pendingApprovals },
      security_events: { denied },
      authentication: { type: 'local API key + session', sso: false, note: 'OIDC/SSO empresarial no implementado; contrato preparado para M-35+' },
      known_projects: this.knownProjects,
    };
  }

  agentSecurityMatrix(agents: Array<Record<string, unknown>>, projectId?: string): Array<Record<string, unknown>> {
    const policy = this.effectivePolicy(projectId ?? this.knownProjects[0] ?? 'GLOBAL');
    const rules = policy.rules;
    return agents.map((agent) => {
      const permissions = Array.isArray(agent.permissions) ? agent.permissions as Array<Record<string, unknown>> : [];
      const allowed = permissions.filter((p) => p.effect === 'allow').map((p) => `${p.action}:${p.resource}`);
      const denied = permissions.filter((p) => p.effect === 'deny').map((p) => `${p.action}:${p.resource}`);
      const ask = permissions.filter((p) => p.effect === 'ask').map((p) => `${p.action}:${p.resource}`);
      const restrictedByPolicy = [
        ...rules.prohibited_actions.map((op) => `${op} (prohibida)`),
        ...rules.approval_required_for.map((op) => `${op} (requiere aprobacion)`),
      ];
      return {
        agent_id: agent.agent_id,
        allowed_actions: allowed,
        denied_actions: denied,
        ask_actions: ask,
        policy_restrictions: restrictedByPolicy,
        approval_required_for: rules.approval_required_for,
        budget_limit_resource_units: rules.max_budget_resource_units ?? null,
        can_delegate: agent.can_delegate ?? false,
        skills: agent.skills ?? [],
        note: 'Derivado de permisos reales del agente y la politica efectiva; no ejecuta acciones.',
      };
    });
  }

  private validateRoles(roles: ApiRole[]): ApiRole[] {
    const unique = [...new Set(roles)];
    const invalid = unique.filter((r) => !(Object.keys(ROLE_PERMISSIONS) as string[]).includes(r));
    if (invalid.length > 0) throw new SecurityError('VALIDATION_ERROR', `Roles invalidos: ${invalid.join(', ')}`, 400);
    return unique;
  }

  private assertScopeAllowed(scope: string[] | '*', actor: ApiPrincipal): void {
    if (scope === '*') {
      if (actor.projects !== '*') throw new SecurityError('FORBIDDEN', 'Solo un principal global puede otorgar alcance *', 403);
      return;
    }
    const unknown = scope.filter((p) => !this.knownProjects.includes(p));
    if (unknown.length > 0) throw new SecurityError('VALIDATION_ERROR', `Proyectos desconocidos: ${unknown.join(', ')}`, 400);
    if (actor.projects !== '*') {
      const outside = scope.filter((p) => !actor.projects.includes(p));
      if (outside.length > 0) throw new SecurityError('FORBIDDEN', 'No puede otorgar acceso a proyectos fuera de su alcance', 403, { outside });
    }
  }

  private assertCanGrantRoles(roles: ApiRole[], actor: ApiPrincipal, state: SecurityState = this.store.read()): void {
    const granted = new Set<ApiPermission>();
    for (const role of roles) {
      for (const permission of this.permissionsFromState(state, [role])) granted.add(permission);
    }
    const escalation = [...granted].filter((p) => !actor.permissions.includes(p));
    if (escalation.length > 0) {
      throw new SecurityError('FORBIDDEN', 'No puede otorgar roles/permisos que excedan los propios', 403, { escalation });
    }
  }
}
