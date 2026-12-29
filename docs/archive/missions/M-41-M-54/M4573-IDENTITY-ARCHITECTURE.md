# M-45.7.3 — Arquitectura de identidad empresarial (OIDC/SSO/MFA)

**Fecha:** 2026-12-15 · **Estado: PARTIAL** (integración completa y verificada contra un
IdP local de prueba firmado; **SSO/MFA contra un IdP real: `NOT VERIFIED`**)

## Auditoría (Fase A) — estado previo

| Pieza | Estado previo |
|---|---|
| Autenticación API | API keys (SHA-256) + sesiones M-34 (usuario/password scrypt, token opaco `qaa_sess_…` hasheado en reposo, TTL/revocación, lockout por intentos) |
| Sesiones | `SessionRecord` con estado ACTIVE/REVOKED/EXPIRED; auditoría `auth.login.*`; logout = revocación |
| JWT/OIDC | Solo librería: `validateOidcToken` (RS256/HS256, iss/aud/exp/nbf/nonce) + mapeo grupos→roles (M-39) + flujo PKCE sin cablear (M-43) |
| Autorización | RBAC por permisos (`ROLE_PERMISSIONS`) + scopes por proyecto en el principal; **separada** de la autenticación |
| Cookies/CSRF | Sin cookies de sesión: Bearer en header (Dashboard guarda el token solo en memoria) → CSRF clásico no aplica al canal API |
| Riesgo principal | No existía puente IdP→sesión: agregar SSO creando otra identidad paralela habría duplicado usuarios/sesiones |

## Diseño (Fase B) — una sola identidad: M-34

```
Navegador ─► GET /auth/oidc/login-url ─► IdP (Authorization Code + PKCE)
IdP ─► redirect con code+state ─► POST /auth/oidc/callback
  IdentityService: consume state (1 uso) → discovery/JWKS cacheados →
  intercambia code (valida firma/iss/aud/exp/nonce, MFA por amr/acr) →
  SecurityService.createOidcSession() → sesion M-34 ordinaria
Dashboard/API: Bearer de sesion (igual que login local) → RBAC M-34
```

- **Autenticación ≠ autorización:** el IdP prueba quién es el usuario (y su MFA);
  los roles/scopes efectivos salen de la **intersección** entre el mapeo IdP→rol
  (política explícita de configuración) y los roles **locales** del usuario M-34.
  Un claim nunca escala privilegios por sí solo; sin intersección → rol mínimo `viewer`.
- **JIT acotado:** sin usuario local y con JIT deshabilitado → 403. Con JIT, se aprovisiona
  con el rol por defecto configurado (**nunca admin**) + scopes explícitos; el mapeo del
  IdP puede sumar roles no-admin, jamás conceder admin por defecto.
- **MFA delegada y verificable:** con `require_mfa`, se exige evidencia en el token
  (`amr` con método multifactor conocido o `acr` equivalente). Sin evidencia → 403.
  No hay MFA ficticio propio: los métodos los provee el IdP real.
- **Compatibilidad:** sin configuración OIDC, las rutas nuevas responden 503 y la
  autenticación local (API keys + usuario/password) queda intacta, probado por test.
- **Discovery/JWKS:** `/.well-known/openid-configuration` con chequeo de `issuer`;
  JWKS cacheado con TTL y refresco único ante `kid` desconocido (rotación de claves).
- **Tokens en el navegador:** se sigue el modelo actual (token de sesión Bearer solo en
  memoria de la pestaña, nunca en storage; el `code`/`state` viajan una sola vez).

## Proveedor (Fase B/C)

Sin dependencia comercial obligatoria ni SDK nuevo: cliente OIDC propio sobre
`fetch` stdlib contra cualquier IdP estándar (discovery/JWKS). Selección del IdP
concreto (Keycloak/Entra/Auth0/…) queda para el entorno que provea credenciales:
hoy **ninguno verificado**. Configuración por entorno en `OidcIdentityConfig`
(issuer, client_id/secret por env, redirect_uri, scopes, group_role_map,
project_scopes, require_mfa, jit_provisioning, default_role, TTLs).

## Rutas nuevas

| Ruta | Auth | Descripción |
|---|---|---|
| `GET /api/v1/auth/oidc/status` | pública | Estado sin secretos (`enabled`, `verified_remote:false`, caches) |
| `GET /api/v1/auth/oidc/login-url` | pública | URL de autorización (PKCE+state+nonce); 503 si OIDC no configurado |
| `POST /api/v1/auth/oidc/callback` | pública | `{code,state}` → valida y crea sesión M-34 (201-equivalente 200 con `{token,…}`) |

Logout/sesiones existentes (`/auth/logout`, `/auth/sessions`) aplican sin cambios a
las sesiones OIDC (son sesiones M-34 ordinarias, revocables y auditadas).
