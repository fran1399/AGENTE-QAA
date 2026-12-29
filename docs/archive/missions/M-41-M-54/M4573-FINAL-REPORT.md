# M-45.7.3 — Identidad empresarial: OIDC, SSO y MFA · Informe final

- **Estado final: `PARTIAL`**
  (integración OIDC completa y verificada contra IdP local firmado; **SSO/MFA contra un
  IdP real: `NOT VERIFIED`** por falta de proveedor/credenciales en el entorno)
- Fecha: 2026-12-15

## Resumen

Se integró la autenticación empresarial **sin una segunda arquitectura de identidad**:
el IdP autentica (Authorization Code + PKCE, discovery, JWKS con rotación, validación
criptográfica completa y MFA por evidencia `amr`/`acr`) y **M-34 autoriza** (roles/scopes
locales por intersección con el mapeo explícito). El resultado es una sesión M-34
ordinaria (opaca, hasheada en reposo, revocable, auditada) usable por API y Dashboard
igual que el login local, que queda intacto y compatible.

## Flujos implementados

- `GET /auth/oidc/status` (público, sin secretos), `GET /auth/oidc/login-url` (PKCE+state+nonce),
  `POST /auth/oidc/callback` (`{code,state}` → sesión). Sin OIDC configurado: 503 cerrado.
- Discovery con chequeo de `issuer`; JWKS cacheado con TTL y refresco único ante `kid` nuevo.
- MFA delegado al IdP: con `require_mfa`, sin evidencia multifactor en el token → 403.
- JIT acotado opcional (deshabilitado por defecto): rol por defecto nunca `admin`;
  el mapeo del IdP tampoco puede concederlo en JIT.
- Logout/revocación/sesiones concurrentes: los mecanismos M-34 existentes.

## Pruebas

| Validación | Resultado |
|---|---|
| Nuevas `m4573-oidc-identity` (6 tests: login+replay+logout, 7 negativos, rotación JWKS, MFA, sin-OIDC 503, JIT/escalamiento) | **6/6 PASS** |
| Dirigidas seguridad/identidad (m34, m34-dashboard, m39, m43-enterprise) | **51/51 PASS** |
| Typecheck + build API | **PASS** |
| Serial completa (638) | **638/638 PASS** (11.6m) |
| Paralela completa | **638/638 PASS** (6.2m) |

Detalle en `docs/archive/missions/M-41-M-54/M4573-IDENTITY-VALIDATION.md`. El IdP de las pruebas es un **arnés local
firmado**, no un proveedor real: no se presenta como SSO verificado.

## Archivos

Creados: `automation/security/identity-service.ts`,
`automation/tests/m4573-oidc-identity.spec.ts`, `docs/archive/missions/M-41-M-54/M4573-IDENTITY-ARCHITECTURE.md`,
`docs/archive/missions/M-41-M-54/M4573-IDENTITY-VALIDATION.md`, este informe.
Modificados: `automation/security/security-service.ts` (`createOidcSession` + código `NOT_AVAILABLE`),
`automation/api/api-server.ts` (rutas OIDC + cableado `identity`/`identityConfig` + mapeo de errores),
`ESTADO-REAL-PROYECTO.md`, `ROADMAP-MAESTRO.md`.
**Sin commits/push en esta tarea** (working tree sobre `df6b65a`).

## Limitaciones y pendientes (para la siguiente etapa)

1. **IdP real:** registrar la app en el proveedor elegido (redirect_uri, client_id/secret
   por env), mapear grupos reales y verificar login+MFA de punta a punta; recién entonces
   SSO/MFA dejan de ser `NOT VERIFIED`.
2. **Refresh tokens:** no cableados (la sesión M-34 se renueva con re-login OIDC).
3. **Dashboard:** el botón de login OIDC en la UI queda para cuando exista IdP desplegado
   (las rutas API ya están listas y probadas); hoy el Dashboard usa API key/sesión local.

**M-45.7.4 no iniciado.** Sin commits, push, tags ni releases en esta tarea.
