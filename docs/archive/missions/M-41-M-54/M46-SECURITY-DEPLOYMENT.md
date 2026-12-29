# M-46 — Seguridad en Despliegue (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Controles de seguridad para despliegue empresarial. Reutiliza M-34 (RBAC/sesiones), M-37 (auditoría), M-43 (claves/rotación/TLS/backup), M-45.7.x (sandbox/envelope/identidad/conectores/transporte).
**No es Release Candidate ni Production Ready.**

---

## 1. Alcance y principio

Controles de seguridad verificados localmente y controles que requieren infraestructura externa real (`NOT VERIFIED`). No se desactivan controles de seguridad para hacer pasar pruebas. No se presentan pruebas locales como validaciones externas.

---

## 2. Transporte y TLS (M-43 + M-45.7.5 + M-46)

### 2.1 Politica por perfil (`assertTransportConfig`, `automation/api/transport-security.ts`)

| Perfil | TLS propio | `tls_terminated_by_proxy` | CORS wildcard | Bind no-loopback sin TLS |
|---|---|---|---|---|
| `development` | Opcional | Opcional | Permitido (loopback) | Sesgo documentado |
| `testing` | Opcional | Opcional | Permitido (loopback) | Sesgo documentado |
| `staging` | **Obligatorio** | Opcional (si está detrás de proxy) | **Prohibido** | Rechazado |
| `production` | **Obligatorio** | Opcional (si está detrás de proxy) | **Prohibido** | Rechazado |

- Sin `tls` ni `tls_terminated_by_proxy: true` en `staging`/`production`, el servidor **no arranca** (fail-closed).
- TLS incompleto (`cert_path`/`key_path` vacíos) rechazado.
- CORS `*` prohibido en `staging`/`production`; orígenes `http://` no-loopback prohibidos.
- **No se deshabilita la validación TLS para solucionar problemas de certificados.**

### 2.2 Certificados y CA

- La API sirve TLS con `cert_path` y `key_path`; opcionalmente `ca_path` para verificación de cliente.
- `docs/M43-REVERSE-PROXY.example.conf`: ejemplo de proxy nginx (TLS `443`, redirección `80→443`, HSTS en el borde, `ssl_protocols TLSv1.2 TLSv1.3`). **No es una configuración desplegada.**
- Certificados usados en pruebas locales: autofirmados generados por test, nunca versionados (`automation/tests/m4575-transport.spec.ts`).
- **Certificado de CA real y proxy desplegado: `NOT VERIFIED`** (sin infraestructura real).

### 2.3 Validación de hostname y cadena

- Verificada contra CA propia en pruebas locales: certificado válido OK; certificado expirado rechazado por el cliente; CA desconocida rechazada; hostname incorrecto rechazado (m4575-transport.spec.ts test 2).
- HSTS (`strict-transport-security: max-age=31536000; includeSubDomains`) solo se emite sobre conexión TLS efectiva.

### 2.4 Headers de seguridad (API, cada respuesta)

`x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `cache-control: no-store`, `permissions-policy: camera=(), microphone=(), geolocation=()`, `content-security-policy: default-src 'none'; frame-ancestors 'none'`, `strict-transport-security` solo sobre TLS.

---

## 3. Gestión de secretos

- API keys: hash SHA-256 (`ApiKeyConfig.token_sha256`), nunca el token en claro; se muestra una sola vez al crear.
- Vault enterprise: envelope AES-256-GCM con DEK por secreto envuelta por KEK versionada (M-45.7.2, `automation/security/envelope-crypto.ts`).
- Rotación y revocación de claves guardadas; lectura retrocompatible v1→v2.
- `QAA_INTEGRATION_MASTER_KEY` inyectada por variable de entorno; **no se hornea en imágenes ni en el repositorio** (verificado: escaneo de secretos LIMPIO, 0 secretos reales en M-45.9).
- Los agentes no heredan secretos del entorno del servidor (scrubbing M-43) y trabajan en TMP propio por tarea (M-45.3).
- **KMS/HSM externo real: `NOT VERIFIED`** (backend local/envelope verificado; `KmsCliBackend` fail-closed sin binarios aws/az/gcloud/vault).

---

## 4. Autenticación y autorización (M-34 + M-45.7.3)

### 4.1 Autenticación
- API keys Bearer con hash SHA-256, roles y proyectos autorizados (`automation/api/api-auth.ts`).
- Base local claramente identificada: **NO es un sistema de identidad empresarial**.
- Contraseñas de usuario con scrypt+salt; sesiones con hash SHA-256.
- Denegación por defecto; no se puede escalar privilegios.

### 4.2 RBAC
- Roles: `viewer`, `tester`, `lead`, `admin` con permisos acumulativos (`ROLE_PERMISSIONS`).
- Alcance por proyecto (`project_scopes`; `*` = todos).
- Aprobaciones humanas para acciones sensibles (TTL, resolución única, prohibición de autoaprobación).

### 4.3 OIDC / SSO / MFA
- Flujo Authorization Code + PKCE (`automation/security/identity-service.ts`, rutas `/api/v1/auth/oidc/*`).
- Validación criptográfica y negativos (state, nonce, issuer, audience, firma, expiración, verifier).
- MFA delegado al IdP mediante evidencia `amr`/`acr` del token; sin evidencia → 403.
- **IdP OIDC/SSO/MFA real: `NOT VERIFIED`** (flujo probado contra IdP local firmado, no contra IdP empresarial real).

---

## 5. Aislamiento y RBAC por proyecto

- Aislamiento de stores JSON por proyecto (M-10): una instancia por root, escritura atómica.
- `principalCanAccessProject` rechaza el acceso a proyectos fuera del alcance del principal.
- Secreto del proyecto A no resuelve en el proyecto B (verificado en m4574-connectors.spec.ts).
- **Multi-tenant SaaS: no implementado** (aislamiento de filesystem, no multi-tenant).

---

## 6. Rate limiting

- `RateLimiter` en memoria por clave (IP o `key_id`), ventana configurable (`window_ms`, `max_requests`).
- Responde con `retry_after_ms` y `reset_at`; no persiste entre reinicios.
- Configuración de ejemplo: `rate_limit: { window_ms: 60000, max_requests: 120 }` (`api.config.example.json`).

---

## 7. CORS y CSP

- CORS por allow-list de orígenes explícitos (`cors_allowed_origins`); vacío = solo same-origin.
- Wildcard `*` rechazado en `staging`/`production`.
- CSP del Dashboard estricta (`default-src 'none'; frame-ancestors 'none'`).

---

## 8. Seguridad de contenedores (Docker)

- Usuario no root `qantera` (`Dockerfile`, `docker-compose.example.yml`).
- Imagen base controlada: `node:24-alpine`.
- `tini` como entrypoint (PID 1, señales correctas).
- `HEALTHCHECK` real contra `/api/v1/health`.
- Volúmenes con permisos explícitos (`chown -R qantera:qantera /data /app`).
- Sin `--privileged`; sin secretos horneados.
- Red del sandbox de agentes: `none` por defecto (`DockerSandboxProvider`, M-45.7.1).
- **Aislamiento real en contenedor: `NOT VERIFIED`** (sin daemon Docker; fail-closed sin daemon).

---

## 9. Auditoría

- AuditLog con `request_id`, sujeto, ruta, operación, decisión, duración, código de error (`automation/api/api-audit.ts`).
- SecurityEvent + espejo M-29 por proyecto.
- Paquetes de auditoría, verificación de cadena de hashes, acceso log (M-37, `audit-center`).
- No se almacenan secretos en logs.

---

## 10. SSRF y conectores

- SSRF guard: esquemas/credenciales/hosts privados bloqueados; loopback permitido (`automation/integrations/enterprise/enterprise-service.ts`, m4574).
- 10 conectores enterprise con vault cifrado, probes con timeout/reintentos, estados honestos.
- **Conectores autenticados contra servicios reales: `NOT VERIFIED`** (sin credenciales reales).

---

## 11. Configuración fail-closed

- `staging`/`production` no arrancan sin TLS válido.
- CORS wildcard rechazado en producción.
- OIDC no configurado → rutas `503` con auth local M-34 intacta (no se degrada silenciosamente).
- Conector no autenticado → estado `AUTHENTICATED: false`, nunca `CONNECTED` inventado.

---

## 12. Brechas externas de seguridad (sin resolver en M-46)

| Brecha | Clasificación |
|---|---|
| KMS/HSM real | `NOT VERIFIED` |
| IdP OIDC/SSO/MFA real | `NOT VERIFIED` |
| Conectores autenticados reales | `NOT VERIFIED` |
| TLS con CA/proxy real | `NOT VERIFIED` |
| Docker sandbox real | `NOT VERIFIED` |
| Pentest externo | No ejecutado |

No se declara cumplimiento de marcos externos (ISO/SOC/PCI) sin auditoría externa.

---

## 13. Resumen de estado de seguridad

| Control | Estado |
|---|---|
| TLS fail-closed por perfil | IMPLEMENTADO + VERIFIED (local) |
| Certificados/CA reales | NOT VERIFIED |
| Secretos sin hornear | IMPLEMENTADO + VERIFIED (escaneo limpio) |
| KMS/HSM real | NOT VERIFIED |
| RBAC local | IMPLEMENTADO + VERIFIED |
| IdP/SSO/MFA real | NOT VERIFIED |
| CORS/CSP | IMPLEMENTADO + VERIFIED (local) |
| Rate limiting | IMPLEMENTADO + VERIFIED (memoria) |
| Contenedor no-root | IMPLEMENTADO + NOT VERIFIED (sin daemon) |
| Auditoría | IMPLEMENTADO + VERIFIED (local) |
| SSRF guard | IMPLEMENTADO + VERIFIED (local) |
