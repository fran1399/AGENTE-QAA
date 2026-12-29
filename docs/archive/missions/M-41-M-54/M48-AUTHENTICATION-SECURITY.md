# M-48 — Autenticación y Seguridad de Integraciones (QANTERA / AGENTE-QAA)

**Fecha:** 2026-12-17
**Estado:** Controles de autenticación y seguridad para integraciones empresariales.
**Producto real:** QANTERA (AGENTE-QAA), rama `main`, cambios en working tree (sin commits/push/tags/releases).
**No es Release Candidate ni Production Ready.**

---

## 1. Principio

Reutilizar M-34, M-39, M-43 y M-45.7.x sin duplicar autenticación, RBAC, secretos ni auditoría. Toda autenticación se deriva de la identidad/sesión validadas en servidor; nunca se confía en credenciales enviadas por el cliente. No se registran credenciales en logs. No se permite que una integración acceda a proyectos u organizaciones ajenos.

---

## 2. Autenticación por proveedor

| Proveedor | Mecanismo | Secreto en vault | Header de autenticación |
|---|---|---|---|
| Jira / Xray | Bearer token | `JIRA_API_TOKEN` | `Authorization: Bearer <token>` |
| GitLab | PRIVATE-TOKEN | `GITLAB_API_TOKEN` | `PRIVATE-TOKEN: <token>` |
| Figma | x-figma-token | `FIGMA_API_TOKEN` | `X-Figma-Token: <token>` |
| GitHub | Bearer token | `GITHUB_TOKEN` | `Authorization: Bearer <token>` |
| CloudWatch | SigV4 | `CLOUDWATCH_ACCESS_KEY`, `CLOUDWATCH_SECRET_KEY` | Firma AWS SigV4 (M-45.8.3 F-01) |
| Base de datos | Credenciales de conexión | `DATABASE_URL` | Cadena de conexión en vault |

Los secretos se resuelven desde el vault envelope (M-43/M-45.7.2) mediante `resolveSecret`, nunca desde la configuración ni desde variables de entorno expuestas.

---

## 3. Gestión de secretos (vault)

El `CredentialVault` (M-43) proporciona:

- **Cifrado:** Envelope AES-256-GCM con DEK por secreto envuelta por KEK versionada (M-45.7.2).
- **Almacenamiento:** `automation/.security/secrets.json`, nunca en claro.
- **Resolución:** `vault.resolve(connectorId, name)` devuelve el secreto descifrado solo para uso interno del probe.
- **Rotación:** `rotateIntegrationKeys` re-cifra todos los secretos con la nueva KEK.
- **Revocación:** `revokeKeyVersion` revoca una versión de clave si no cifra secretos referenciados.
- **Eliminación:** `deleteAll` elimina todos los secretos de un conector al revocarlo.

**Nunca se almacenan secretos en logs, ni en configuración, ni en el repositorio.**

---

## 4. Rotación y revocación

| Operación | Descripción | Endpoint M-31 |
|---|---|---|
| Rotar claves | `rotateIntegrationKeys` rota la KEK y re-cifra todos los secretos | `POST /api/v1/projects/:projectId/enterprise-integrations/keys/rotate` |
| Revocar versión | `revokeKeyVersion` revoca una versión de clave (falla si cifra secretos) | `POST /api/v1/projects/:projectId/enterprise-integrations/keys/revoke` |
| Revocar conector | `revoke` elimina secretos y marca conexión como REVOKED | `POST /api/v1/projects/:projectId/enterprise-integrations/connections/:connectorId/revoke` |
| Deshabilitar | `disable` marca conexión como DISCONNECTED | `POST /api/v1/projects/:projectId/enterprise-integrations/connections/:connectorId/disable` |

---

## 5. Aislamiento por tenant y proyecto

- Cada conexión está asociada a un `project_id` y opcionalmente a `organization_id` y `team_id` (M-47).
- `getUnifiedStatus` verifica que el conector sea visible para el tenant del usuario.
- `executeOperation` verifica aislamiento por tenant antes de ejecutar.
- Un conector de la Organización A no es visible para un usuario de la Organización B.
- Las secretos de un conector no son accesibles desde otro conector ni otro proyecto.

---

## 6. SSRF protection

La función `assertSafeConnectorUrl` (M-45.7.4) se aplica a todos los conectores HTTP:

- Bloquea esquemas no http(s) (solo http/https permitidos).
- Bloquea credenciales embebidas en URLs (`user:pass@host`).
- Bloquea hosts privados/internal (10.x, 192.168.x, 172.16-31.x, .local, .internal, metadata.google.internal) excepto loopback (127.0.0.1, localhost).
- Permite solo destinos públicos HTTPS.

---

## 7. Validación de endpoints

- Las URLs de conectores se validan antes de cualquier request autenticado.
- Los endpoints internos de la red corporativa están bloqueados por defecto (salvo loopback explícito).
- Los conectores de base de datos usan TCP probe (host:puerto) sin SSRF guard HTTP, pero el destino es configurado por el operador.

---

## 8. Timeouts y límites de consumo

| Parámetro | Valor por defecto | Descripción |
|---|---|---|
| `timeoutMs` | 3000 ms | Tiempo máximo de espera por probe |
| `retries` | 2 | Número de reintentos con backoff |
| `window_ms` | 60000 ms | Ventana de rate limiting |
| `max_requests` | 120 | Máximo de solicitudes por ventana (API M-31) |

---

## 9. Auditoría

Cada operación de conector genera un `IntegrationAuditEvent` (M-38) con:

| Campo | Descripción |
|---|---|
| `event_id` | ID único del evento |
| `at` | Timestamp ISO 8601 |
| `actor` | Usuario que ejecutó la operación |
| `action` | `connection.configured`, `connection.test`, `connection.health_check`, `connection.disabled`, `connection.revoked`, `keys.rotated`, `keys.revoked` |
| `connector_id` | ID del conector |
| `result` | `SUCCESS`, `DENIED`, `ERROR` |
| `reason` | Motivo de la decisión |
| `state_before` / `state_after` | Estado antes y después |
| `evidence` | Evidencia de la operación (hashes, rutas, etc.) |

Los eventos se reflejan en M-29 (observabilidad) y M-37 (paquetes de auditoría). No se almacenan secretos en logs de auditoría.

---

## 9. Protección contra exposición de tokens

- Los tokens de API se almacenan como hash SHA-256 en la configuración M-31.
- Los secretos del vault se almacenan cifrados (AES-256-GCM).
- El secreto de API key se muestra una sola vez al crearlo (CLI o Dashboard).
- Los logs nunca contienen tokens, claves ni credenciales.

---

## 10. Estado de seguridad

| Control | Estado | Evidencia |
|---|---|---|
| Autenticación por proveedor | IMPLEMENTED + VERIFIED (local) | `authHeadersForConnector`, `signCloudWatchRequest` |
| Secretos en vault | IMPLEMENTED + VERIFIED (local) | `CredentialVault`, `EnvelopeCipher`, escaneo 0 secretos |
| Rotación de claves | IMPLEMENTED + VERIFIED (local) | `rotateIntegrationKeys`, `revokeKeyVersion` |
| Revocación de conectores | IMPLEMENTED + VERIFIED (local) | `revoke`, `disable` |
| Aislamiento por tenant | IMPLEMENTED + VERIFIED (local) | `TenantContext`, `requireProjectAccess` (M-47) |
| SSRF guard | IMPLEMENTED + VERIFIED (local) | `assertSafeConnectorUrl` |
| Rate limiting | IMPLEMENTED + VERIFIED (local) | `RateLimiter` (M-31) |
| Auditoría | IMPLEMENTED + VERIFIED (local) | `IntegrationAuditEvent`, `AuditLog` (M-37) |
| No exposición de tokens | IMPLEMENTED + VERIFIED (local) | Hash SHA-256, vault cifrado, mostrar una sola vez |
| KMS/HSM externo | NOT VERIFIED | `KmsCliBackend` fail-closed, sin credenciales |
| Autenticación contra servicios reales | NOT VERIFIED | Sin credenciales de proveedores reales |
