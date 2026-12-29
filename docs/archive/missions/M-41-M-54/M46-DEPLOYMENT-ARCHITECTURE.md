# M-46 — Arquitectura de Despliegue Empresarial (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Documentación de la arquitectura de despliegue consolidada en M-46.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, SHA `68bce83` (M-45.9 publicado).
**No es Release Candidate ni Production Ready.** Las brechas externas quedan `NOT VERIFIED` (ver §9).

---

## 1. Objetivo y alcance

Definir una arquitectura de despliegue coherente con el producto existente, contemplando cuatro perfiles:
1. **development** (desarrollo local)
2. **testing** (CI efímero)
3. **staging** (pre-producción, equivalente a producción)
4. **production** (producción controlada)

Cada perfil tiene límites claros y **no hereda accidentalmente configuraciones inseguras**. Ninguna configuración de desarrollo se utiliza silenciosamente en producción.

La arquitectura reutiliza los módulos existentes (M-31 API, M-29 observabilidad, M-30 pipeline, M-34 seguridad, M-43 hardening, M-45.7.5 transporte/Docker). No se crean motores paralelos ni se duplica funcionalidad.

---

## 2. Perfiles de despliegue

| Perfil | Uso previsto | TLS propio | CORS | Bind no-loopback | Fail-closed | Variables obligatorias |
|---|---|---|---|---|---|---|
| `development` | Desarrollo local | Opcional | Permisivo (loopback) | No recomendado | No | Ninguna adicional |
| `testing` | CI efímero (GitHub Actions local) | Opcional | Permisivo (loopback) | No | No | `QAA_PIPELINE_CONFIG` (opcional) |
| `staging` | Pre-producción | **Obligatorio** | Allow-list exacta, sin `*` | Solo detrás de proxy de confianza | **Sí** | `QAA_INTEGRATION_MASTER_KEY`, TLS `cert_path`/`key_path` |
| `production` | Producción controlada | **Obligatorio** | Allow-list exacta, sin `*` | Solo detrás de proxy de confianza | **Sí** | `QAA_INTEGRATION_MASTER_KEY`, TLS `cert_path`/`key_path` |

Reglas de coherencia (aplicadas por `assertTransportConfig` en `automation/api/transport-security.ts`):

- `development` y `testing`: permiten loopback sin TLS (sesgo explícito, documentado). Un bind no-loopback sin TLS ni proxy no es rechazado duro en estos perfiles, pero queda como sesgo documentado.
- `staging` y `production`: **fail-closed**. Sin `tls` ni `tls_terminated_by_proxy: true` el servidor **no arranca** (`TransportConfigError`). CORS wildcard (`*`) prohibido. Orígenes CORS `http://` no-loopback prohibidos. TLS incompleto (`cert_path` o `key_path` vacíos) rechazado.

El perfil se declara en `ApiServerConfig.profile` (`automation/api/api-contracts.ts`). Valor por defecto: `development`. No hay conversión silenciosa de `development` a `production`.

---

## 3. Configuración validada al inicio

La API valida la configuración de transporte en `QaApiServer.start()` (`automation/api/api-server.ts`) antes de escuchar:

- `assertTransportConfig(config)` → rechaza perfiles `staging`/`production` sin TLS o proxy de confianza.
- Rechazo de configuraciones inválidas (CORS wildcard, bind inseguro, TLS incompleto).
- Separación de secretos y configuración ordinaria: las API keys se almacenan como hash SHA-256 (`ApiKeyConfig.token_sha256`, nunca el token en claro); `QAA_INTEGRATION_MASTER_KEY` se inyecta por variable de entorno, nunca se hornea en imágenes ni en el repo.

Variables de entorno (nombres, nunca valores; ver `docs/archive/missions/M-41-M-54/M45-BASELINE.md`):

| Variable | Obligatoria | Uso |
|---|---|---|
| `QAA_INTEGRATION_MASTER_KEY` | Sí (vault/enterprise) | Clave maestra del envelope de cifrado de secretos (M-45.7.2) |
| `QAA_PIPELINE_CONFIG` | No | Ruta a la configuración de proyectos M-30 |
| `QAA_PIPELINE_ALLOW_UNSIGNED_LOCAL` | No (`1` = permitir) | Firmado de eventos locales (solo desarrollo) |
| `OPENCODE_BIN` | No | Ruta al binario OpenCode CLI (modos con agentes) |
| `QAA_LLM_API_KEY` | No (solo job `autonomous` CI) | Proveedor LLM para tests autónomos reales; **no configurado** |

---

## 4. Componentes de despliegue

### 4.1 API central (M-31)
- Única puerta de acceso: autentica, autoriza por permiso y proyecto, valida, audita.
- Puertos: `3000` (API), `3100` (Dashboard).
- Endpoints operativos (sin auth):
  - `GET /api/v1/health` — salud del proceso.
  - `GET /api/v1/ready` (M-46) — readiness: perfil, TLS configurado, pipeline configurado, seguridad configurada.
- Cierre graceful: `SIGINT`/`SIGTERM` → `server.stop()` cierra conexiones (`automation/api/cli.ts`).
- Rate limiting en memoria por clave (IP o `key_id`): `automation/api/api-auth.ts` (`RateLimiter`).
- Headers de seguridad: `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `cache-control: no-store`, `permissions-policy` restrictivo, `content-security-policy: default-src 'none'; frame-ancestors 'none'`, `strict-transport-security` solo sobre TLS (`automation/api/transport-security.ts`).
- Correlation ID: `x-request-id` en cada respuesta.

### 4.2 Docker (M-45.7.5 + M-46)
- `Dockerfile`: multi-stage (`build` + `runtime`), `node:24-alpine`, usuario no root `qantera`, `tini` como entrypoint, `HEALTHCHECK` contra `/api/v1/health`, volúmenes `/data/api`, `/data/projects`, `/data/pipeline`, `EXPOSE 3000 3100`. Sin secretos horneados.
- `docker-compose.example.yml`: servicios `proxy` (nginx 1.27-alpine), `api`, `dashboard`; volúmenes nombrados `qantera-api-data`, `qantera-projects`; `restart: unless-stopped`; `QAA_INTEGRATION_MASTER_KEY` por variable de entorno; límites de CPU/memoria en `deploy.resources.limits` (ejemplo: api 1.0 CPU / 1G, dashboard 0.5 CPU / 512M).
- **NOT VERIFIED contra daemon real:** no hay Docker/Podman en el entorno de desarrollo. El Dockerfile y el compose son recetas reproducibles; su construcción y ejecución real quedan pendientes (E-01/E-06).

### 4.3 Persistencia (M-10 + M-43)
- Stores JSON por proyecto bajo `data_root` (una instancia por root; no hay base de datos central).
- Escritura atómica.
- Migraciones: no hay migraciones SQL tradicionales; el esquema de stores JSON evoluciona de forma compatible entre versiones (verificación de esquema en runtime).
- Backup/restore: `automation/scripts/backup-restore.mjs` (backup con manifiesto SHA-256 por archivo, `verify`, `restore` con verificación de hash antes de copiar). Probado sobre datos de prueba en M-46.
- Rollback: estrategia de restauración desde backup verificado (ver `docs/archive/missions/M-41-M-54/M46-BACKUP-RESTORE.md`).

### 4.4 Observabilidad (M-29 + M-35, sin duplicar)
- Eventos estructurados con `correlation_id`, `trace_id`, `mission_id`, `execution_id` (`automation/observability/`).
- Métricas de API, runtime, ejecuciones QA, errores de proveedor, latencias, estado de workers, señales de saturación.
- Alertas operativas (M-35): reglas, dedupe, grupos, owner, historial.
- No se crea un segundo sistema de métricas ni alertas.

---

## 5. Redes y exposición

- API expone solo el puerto `3000`; Dashboard el `3100`.
- En producción se espera un reverse proxy (nginx) terminando TLS en `443` y redirigiendo `80` → `443` (`docs/M43-REVERSE-PROXY.example.conf`).
- El proxy no es parte de la imagen; se despliega por separado con certificados de CA real.
- `tls_terminated_by_proxy: true` solo cuando el bind queda detrás del proxy (loopback).

---

## 6. Directorios persistentes

- `/data/api` — estado de la API (configuración, auditoría).
- `/data/projects` — stores JSON por proyecto (M-10/M-12/M-20/M-21/M-25/M-26/M-29).
- `/data/pipeline` — estado del pipeline M-30.
- Nunca se hornean datos de estado en la imagen; se montan como volúmenes en el despliegue.
- `automation/.api`, `automation/.runs`, `automation/.artifacts`, `.projects/`, `.security/`, `.dist/` son ignorados por `.gitignore` y no se distribuyen.

---

## 7. Límites de recursos y políticas de reinicio

- Contenedores: límites de CPU y memoria declarados en `docker-compose.example.yml` (ajustar por entorno).
- `restart: unless-stopped` en api y dashboard.
- Tini como PID 1 para reaper de procesos hijo y señales correctas.
- Timeouts del runner M-26: 120s por tarea (no se modifican para forzar verdes).

---

## 8. Manejo de errores de infraestructura

- Errores de infraestructura se distinguen de errores del proveedor LLM y de errores reales del producto (Failure Classification: `APP_BUG` / `TEST_DATA` / `TEST_INFRASTRUCTURE` / `BLOCKED` / `INSUFFICIENT_EVIDENCE`).
- Errores de API no filtran información interna (códigos estandarizados: `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `DEPENDENCY_NOT_CONFIGURED`, `INTERNAL_ERROR`).
- Fallo cerrado en transporte: `staging`/`production` no arrancan sin TLS válido.

---

## 9. Brechas externas (conservan su clasificación)

Estas brechas **no se resuelven en M-46** y mantienen su clasificación `NOT VERIFIED` hasta que exista evidencia real de infraestructura de producción:

| Brecha | Clasificación | Motivo |
|---|---|---|
| Docker sandbox real (daemon) | `NOT VERIFIED` | No hay Docker/Podman en el entorno; Dockerfile no construido contra daemon real |
| KMS/HSM real | `NOT VERIFIED` | Sin proveedor ni claves; backend local/envelope verificado, KMS fail-closed |
| IdP OIDC/SSO/MFA real | `NOT VERIFIED` | Sin tenant/credenciales; flujo probado contra arnés local firmado, no contra IdP real |
| Conectores contra servicios reales | `NOT VERIFIED` | Sin tokens/cuentas reales; probes y SSRF/SigV4 probados con servidor local |
| TLS con CA/proxy real | `NOT VERIFIED` | Certificados de prueba locales; sin CA productiva ni proxy real desplegado |
| Job autónomo CI | `NOT VERIFIED` | Falta secreto `QAA_LLM_API_KEY` |

No se presentan pruebas locales como validaciones externas. No se declaran falsos PASS.

---

## 10. Decisión de arquitectura

QANTERA está preparada para **despliegues empresariales controlados** en local y en infraestructura donde se pueda montar el Dockerfile/compose con certificados reales y secretos por entorno. No se declara Production Ready ni Release Candidate mientras las brechas externas de §9 sigan `NOT VERIFIED`.
